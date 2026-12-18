// The calendar owns the session. A short-lived, unprivileged WebView uses
// the same cookie store but never loads the calendar SPA or its native bridge.
use crate::{navigation, show, state};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};
use tauri::{
    async_runtime::{channel, Sender},
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use url::Url;

pub const LABEL: &str = "meteor-authorization";
const CALLBACK: &str = "/api/meteor/connection/callback";

pub struct Pending {
    until: Instant,
    reply: Sender<&'static str>,
}

impl Pending {
    pub fn finish(&self, result: &'static str) {
        let _ = self.reply.try_send(result);
    }
    pub fn expire(&self) {
        if Instant::now() >= self.until {
            self.finish("invalid");
        }
    }
}

pub(super) fn proof(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}

// Mirror the web allow-list at the native boundary. Reject repeated fields,
// alternate scopes, unregistered callbacks and userinfo even on the right host.
pub(super) fn start_state(url: &Url) -> Option<String> {
    if !navigation::provider(url)
        || url.path() != "/oauth/todo/authorize"
        || url.fragment().is_some()
        || url.as_str().len() > 2048
    {
        return None;
    }
    let mut params: std::collections::HashMap<_, _> = url.query_pairs().collect();
    let redirect = format!("{}{CALLBACK}", navigation::origin());
    if url.query_pairs().count() != 7
        || params.len() != 7
        || params.remove("client_id")? != "meteor-todo"
        || params.remove("scope")? != "todo.chat"
        || params.remove("response_type")? != "code"
        || params.remove("code_challenge_method")? != "S256"
        || params.remove("redirect_uri")? != redirect
        || !proof(&params.remove("code_challenge")?)
    {
        return None;
    }
    let nonce = params.remove("state")?;
    proof(&nonce).then(|| nonce.into_owned())
}

fn callback(url: &Url, nonce: &str) -> bool {
    if !navigation::trusted(url)
        || url.path() != CALLBACK
        || url.fragment().is_some()
        || url.query_pairs().count() != 2
    {
        return false;
    }
    let mut params = url.query_pairs();
    params.any(|(k, v)| k == "state" && v == nonce)
        && url
            .query_pairs()
            .any(|(k, v)| (k == "code" && proof(&v)) || (k == "error" && v == "access_denied"))
}

// Never deliver the callback URL, code, state or arbitrary text to JavaScript.
fn result(url: &Url) -> Option<&'static str> {
    if !navigation::trusted(url) || url.path() != "/settings/ai" || url.fragment().is_some() {
        return None;
    }
    match url.query()? {
        "meteor=connected" => Some("connected"),
        "meteor=cancelled" => Some("cancelled"),
        "meteor=pending" => Some("pending"),
        "meteor=invalid" => Some("invalid"),
        "meteor=unavailable" => Some("unavailable"),
        _ => None,
    }
}

// A result page is meaningful only after this window has navigated to its
// own callback. A direct visit to /settings/ai must not report success.
struct ReturnPath {
    nonce: String,
    seen: AtomicBool,
}

impl ReturnPath {
    fn observe(&self, url: &Url) -> Option<&'static str> {
        if callback(url, &self.nonce) {
            self.seen.store(true, Ordering::Release);
            return None;
        }
        if !navigation::trusted(url) {
            return None;
        }
        Some(if self.seen.load(Ordering::Acquire) {
            result(url).unwrap_or("invalid")
        } else {
            "invalid"
        })
    }
}

fn embedded(url: &Url) -> bool {
    navigation::provider(url)
        || navigation::challenge(url)
        || matches!(url.as_str(), "about:blank" | "about:srcdoc")
}

pub async fn open(app: &AppHandle, raw: &str) -> Result<&'static str, String> {
    let url = Url::parse(raw).map_err(|_| "无效的授权地址。")?;
    let nonce = start_state(&url)
        .filter(|s| !s.starts_with("dt1_"))
        .ok_or("无效的授权地址。")?;
    let (tx, mut rx) = channel(1);
    {
        let mut s = state(app);
        if s.login.is_some() || s.browser.is_some() || s.updating {
            return Err("已有登录或更新正在进行。".into());
        }
        s.login = Some(Pending {
            until: Instant::now() + Duration::from_secs(600),
            reply: tx.clone(),
        });
    }
    let nav = tx.clone();
    let load = tx.clone();
    let path = Arc::new(ReturnPath {
        nonce,
        seen: AtomicBool::new(false),
    });
    let loading = Arc::clone(&path);
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title("登录流星 API · 关闭此窗口可返回日程")
        .inner_size(560.0, 760.0)
        .min_inner_size(390.0, 480.0)
        .center()
        .disable_drag_drop_handler()
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_navigation(move |u| {
            if embedded(u) {
                return true;
            }
            if let Some(status) = path.observe(u) {
                let _ = nav.try_send(status);
                return false;
            }
            navigation::trusted(u)
        })
        .on_page_load(move |_, page| {
            // Some WebViews report server-side redirects only at page load.
            if let Some(status) = loading.observe(page.url()) {
                let _ = load.try_send(status);
            } else if matches!(page.event(), PageLoadEvent::Finished)
                && navigation::trusted(page.url())
                && page.url().path() == CALLBACK
            {
                let _ = load.try_send("invalid");
            }
        })
        .build();
    let login = match window {
        Ok(w) => w,
        Err(_) => {
            state(app).login = None;
            return Err("无法打开授权窗口。".into());
        }
    };
    login.on_window_event(move |event| {
        if matches!(
            event,
            WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed
        ) {
            let _ = tx.try_send("closed");
        }
    });
    let outcome = rx.recv().await.unwrap_or("closed");
    let _ = login.destroy();
    state(app).login = None;
    if app
        .get_webview_window("main")
        .is_some_and(|w| w.is_visible().unwrap_or(false))
    {
        show(app, "main");
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn start() -> Url {
        let mut url =
            Url::parse(&format!("{}/oauth/todo/authorize", navigation::issuer())).unwrap();
        url.query_pairs_mut()
            .append_pair("client_id", "meteor-todo")
            .append_pair("scope", "todo.chat")
            .append_pair("response_type", "code")
            .append_pair("code_challenge_method", "S256")
            .append_pair(
                "redirect_uri",
                &format!("{}{CALLBACK}", navigation::origin()),
            )
            .append_pair("code_challenge", &"q".repeat(43))
            .append_pair("state", &"n".repeat(43));
        url
    }
    #[test]
    fn login_starts_only_at_the_registered_provider() {
        let url = start();
        assert_eq!(start_state(&url), Some("n".repeat(43)));
        assert!(!navigation::trusted(&url));
        assert!(!navigation::external(&url));
        for bad in [
            url.to_string() + "&state=again",
            url.to_string() + "#fragment",
            url.as_str().replace("S256", "plain"),
            url.as_str().replace("todo.chat", "management"),
            url.as_str().replace("/oauth/todo/authorize", "/login"),
            url.as_str().replace("callback", "other"),
            url.as_str().replace("://", "://invalid@"),
            url.as_str().replace(&"q".repeat(43), "q"),
            url.as_str()
                .replace(navigation::issuer(), "https://invalid.example"),
        ] {
            assert!(start_state(&Url::parse(&bad).unwrap()).is_none())
        }
    }
    #[test]
    fn verification_stays_in_the_isolated_webview() {
        for src in [
            "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile",
            "about:blank",
            "about:srcdoc",
        ] {
            let url = Url::parse(src).unwrap();
            assert!(embedded(&url));
            assert!(!navigation::trusted(&url));
            assert!(!navigation::external(&url));
        }
        for src in [
            "https://challenges.cloudflare.com.example.test/",
            "https://user@challenges.cloudflare.com/",
            "http://challenges.cloudflare.com/",
            "https://challenges.cloudflare.com:8888/",
            "tauri://localhost/",
            "file:///tmp/no",
            "javascript:alert(1)",
        ] {
            assert!(!embedded(&Url::parse(src).unwrap()));
        }
    }
    #[test]
    fn callback_and_result_are_strict() {
        let nonce = "n".repeat(43);
        let path = format!("{}{CALLBACK}?state={nonce}", navigation::origin());
        let success = Url::parse(&format!("{path}&code={}", "x".repeat(43))).unwrap();
        assert!(callback(&success, &nonce));
        assert!(!callback(&success, "wrong"));
        assert!(result(&success).is_none());
        assert!(callback(
            &Url::parse(&format!("{path}&error=access_denied")).unwrap(),
            &nonce
        ));
        for bad in [
            "&code=wrong",
            "&error=access_denied&code=other",
            "&error=access_denied#unexpected",
            "&state=duplicate",
        ] {
            assert!(!callback(
                &Url::parse(&format!("{path}{bad}")).unwrap(),
                &nonce
            ))
        }
        let done = format!("{}/settings/ai?meteor=connected", navigation::origin());
        let path = ReturnPath {
            nonce,
            seen: AtomicBool::new(false),
        };
        let target = Url::parse(&done).unwrap();
        assert_eq!(path.observe(&target), Some("invalid"));
        assert_eq!(path.observe(&success), None);
        assert_eq!(path.observe(&target), Some("connected"));
        assert_eq!(result(&Url::parse(&done).unwrap()), Some("connected"));
        assert!(result(&Url::parse(&(done + "&code=private")).unwrap()).is_none());
        assert!(
            result(&Url::parse("https://example.test/settings/ai?meteor=connected").unwrap())
                .is_none()
        );
    }
}
