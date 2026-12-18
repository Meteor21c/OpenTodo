// The default browser never needs a calendar session. Only a one-use receipt
// reaches this loopback socket; the issuer code and verifier stay on the server.
use crate::{authorization, navigation, state};
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::AppHandle;
use url::Url;

const WAIT: Duration = Duration::from_secs(600);
const UNAVAILABLE: &str = "无法在浏览器中登录。";
const INVALID: &str = "这次登录已失效。";

pub struct Pending {
    port: u16,
    listener: Option<TcpListener>,
    until: Instant,
    stopped: Arc<AtomicBool>,
}

impl Pending {
    pub fn expired(&self) -> bool {
        self.until <= Instant::now()
    }
}

impl Drop for Pending {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
    }
}

fn reserve() -> Result<Pending, String> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| UNAVAILABLE)?;
    let port = listener.local_addr().map_err(|_| UNAVAILABLE)?.port();
    if port < 32768 {
        return Err(UNAVAILABLE.into());
    }
    listener.set_nonblocking(true).map_err(|_| UNAVAILABLE)?;
    Ok(Pending {
        port,
        listener: Some(listener),
        until: Instant::now() + WAIT,
        stopped: Arc::new(AtomicBool::new(false)),
    })
}

pub fn prepare(app: &AppHandle) -> Result<u16, String> {
    let mut s = state(app);
    if s.updating || s.login.is_some() || s.browser.is_some() {
        return Err("已有登录或更新正在进行。".into());
    }
    let pending = reserve()?;
    let port = pending.port;
    s.browser = Some(pending);
    Ok(port)
}

pub fn cancel(app: &AppHandle, port: u16) {
    let mut s = state(app);
    if s.browser.as_ref().is_some_and(|p| p.port == port) {
        s.browser = None;
    }
}

pub async fn open(app: &AppHandle, port: u16, raw: &str) -> Result<String, String> {
    let url = Url::parse(raw).map_err(|_| INVALID)?;
    let nonce = authorization::start_state(&url)
        .filter(|v| v.starts_with("dt1_"))
        .ok_or(INVALID)?;
    let (socket, until, stopped) = {
        let mut s = state(app);
        let p = s
            .browser
            .as_mut()
            .filter(|p| p.port == port && !p.expired())
            .ok_or(INVALID)?;
        (
            p.listener.take().ok_or(INVALID)?,
            p.until,
            Arc::clone(&p.stopped),
        )
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        if stopped.load(Ordering::Acquire) {
            return Ok("closed".to_owned());
        }
        if !navigation::open_login(&url) {
            return Err(UNAVAILABLE.to_owned());
        }
        listen(socket, port, &nonce, until, &stopped)
    })
    .await
    .map_err(|_| UNAVAILABLE)??;
    // The original main window and its draft remain mounted. Do not reopen
    // a calendar the user deliberately hid while authorization was pending.
    if authorization::proof(&result) {
        use tauri::Manager;
        if app
            .get_webview_window("main")
            .is_some_and(|w| w.is_visible().unwrap_or(false))
        {
            crate::show(app, "main");
        }
    }
    Ok(result)
}

fn listen(
    socket: TcpListener,
    port: u16,
    nonce: &str,
    until: Instant,
    stopped: &AtomicBool,
) -> Result<String, String> {
    while Instant::now() < until {
        if stopped.load(Ordering::Acquire) {
            return Ok("closed".into());
        }
        match socket.accept() {
            Ok((mut stream, peer)) if peer.ip().is_loopback() => {
                let receipt = receive(&mut stream, port, nonce);
                if stopped.load(Ordering::Acquire) || Instant::now() >= until {
                    break;
                }
                if let Some(receipt) = receipt {
                    reply(&mut stream, true);
                    return Ok(receipt);
                }
                reply(&mut stream, false);
            }
            Ok(_) => {}
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(_) => return Err(UNAVAILABLE.into()),
        }
    }
    Ok("invalid".into())
}

fn receive(stream: &mut TcpStream, port: u16, nonce: &str) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    let mut buf = [0; 16384];
    let mut size = 0;
    let until = Instant::now() + Duration::from_millis(700);
    loop {
        stream
            .set_read_timeout(Some(until.checked_duration_since(Instant::now())?))
            .ok()?;
        let n = stream.read(&mut buf[size..]).ok()?;
        if n == 0 {
            return None;
        }
        size += n;
        if buf[..size].windows(4).any(|w| w == b"\r\n\r\n") {
            let headers = std::str::from_utf8(&buf[..size]).ok()?;
            return parse(headers, port, nonce).map(str::to_owned);
        }
    }
}

fn parse<'a>(headers: &'a str, port: u16, nonce: &str) -> Option<&'a str> {
    let mut lines = headers.strip_suffix("\r\n\r\n")?.split("\r\n");
    let path = lines
        .next()?
        .strip_prefix("GET ")?
        .strip_suffix(" HTTP/1.1")?;
    let receipt = path
        .strip_prefix("/meteor/return?state=")?
        .strip_prefix(nonce)?
        .strip_prefix("&receipt=")?;
    let mut host = None;
    for line in lines {
        let (key, value) = line.split_once(':')?;
        if key.eq_ignore_ascii_case("host") && host.replace(value.trim()).is_some() {
            return None;
        }
    }
    if host? != format!("127.0.0.1:{port}") || !authorization::proof(receipt) {
        return None;
    }
    Some(receipt)
}

fn reply(stream: &mut TcpStream, accepted: bool) {
    let (status, body) = if accepted {
        ("200 OK", include_str!("browser_return.html"))
    } else {
        ("400 Bad Request", "请从流星日程重新发起登录。")
    };
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let _ = write!(stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-/pjm5mjVC8qSf3E2vn/Jvti9PA65a7Nkc8TYEuKfhyQ='; base-uri 'none'; frame-ancestors 'none'; form-action 'none'\r\nConnection: close\r\n\r\n{body}",body.len());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Shutdown;

    fn request(port: u16, nonce: &str, receipt: &str) -> String {
        format!("GET /meteor/return?state={nonce}&receipt={receipt} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: text/html\r\n\r\n")
    }

    #[test]
    fn only_the_exact_loopback_return_is_accepted() {
        let nonce = "n".repeat(43);
        let ticket = "t".repeat(43);
        let valid = request(51234, &nonce, &ticket);
        assert_eq!(parse(&valid, 51234, &nonce), Some(ticket.as_str()));
        for invalid in [
            valid.replace("GET ", "POST "),
            valid.replace("127.0.0.1", "localhost"),
            valid.replace("127.0.0.1", "elsewhere.test"),
            valid.replace("51234", "51235"),
            valid.replace("Accept: text/html", "Host: 127.0.0.1:51234"),
            valid.replace("return?", "return/?"),
            valid.replace(&nonce, &"b".repeat(43)),
            valid.replace(&ticket, &"t".repeat(42)),
            valid.replace(" HTTP/1.1", "&next=anywhere HTTP/1.1"),
            valid.replace("&receipt=", "&code="),
            valid + "trailing",
        ] {
            assert!(parse(&invalid, 51234, &nonce).is_none());
        }
    }

    fn send(port: u16, req: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        stream.write_all(req.as_bytes()).unwrap();
        stream.shutdown(Shutdown::Write).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn listener_ignores_noise_and_never_echoes_the_receipt() {
        let mut pending = reserve().unwrap();
        let port = pending.port;
        let socket = pending.listener.take().unwrap();
        assert_eq!(socket.local_addr().unwrap().ip(), Ipv4Addr::LOCALHOST);
        let nonce = "n".repeat(43);
        let ticket = "t".repeat(43);
        let stop = Arc::clone(&pending.stopped);
        let task = std::thread::spawn(move || {
            listen(
                socket,
                port,
                &"n".repeat(43),
                Instant::now() + Duration::from_secs(4),
                &stop,
            )
        });
        assert!(send(port, &request(port, &"x".repeat(43), &ticket)).starts_with("HTTP/1.1 400"));
        let result = send(port, &request(port, &nonce, &ticket));
        assert!(result.starts_with("HTTP/1.1 200"));
        assert!(result.contains("Cache-Control: no-store"));
        assert!(!result.contains(&nonce) && !result.contains(&ticket));
        assert_eq!(task.join().unwrap().unwrap(), ticket);
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err());
    }

    #[test]
    fn cancellation_and_timeout_close_the_socket() {
        for cancelled in [true, false] {
            let mut pending = reserve().unwrap();
            let socket = pending.listener.take().unwrap();
            let port = pending.port;
            let stop = Arc::clone(&pending.stopped);
            let until = if cancelled {
                pending.until
            } else {
                Instant::now()
            };
            if cancelled {
                drop(pending);
            }
            let result = listen(socket, port, &"n".repeat(43), until, &stop).unwrap();
            assert_eq!(result, if cancelled { "closed" } else { "invalid" });
            assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err());
        }
    }
}
