use url::Url;

#[cfg(any(test, not(all(debug_assertions, feature = "smoke"))))]
pub const CALENDAR: &str = "https://todo.meteor21c.fun";
#[cfg(any(test, not(all(debug_assertions, feature = "smoke"))))]
const PROVIDER: &str = "https://api.meteor21c.fun";
pub fn origin() -> &'static str {
    #[cfg(all(debug_assertions, feature = "smoke"))]
    {
        return "http://127.0.0.1:19319";
    }
    #[cfg(not(all(debug_assertions, feature = "smoke")))]
    CALENDAR
}
fn clean(u: &Url) -> bool {
    u.username().is_empty() && u.password().is_none()
}
pub fn trusted(u: &Url) -> bool {
    clean(u) && u.origin().ascii_serialization() == origin()
}
pub fn issuer() -> &'static str {
    #[cfg(all(debug_assertions, feature = "smoke"))]
    {
        "http://127.0.0.1:19320"
    }
    #[cfg(not(all(debug_assertions, feature = "smoke")))]
    {
        PROVIDER
    }
}
pub fn provider(u: &Url) -> bool {
    clean(u) && u.origin().ascii_serialization() == issuer()
}
pub fn challenge(u: &Url) -> bool {
    clean(u) && u.origin().ascii_serialization() == "https://challenges.cloudflare.com"
}
pub fn local(u: &Url) -> bool {
    clean(u)
        && matches!(
            (u.scheme(), u.host_str(), u.port()),
            ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None)
        )
}
// Never pass a custom scheme, userinfo or an account callback to an OS opener.
pub fn external(u: &Url) -> bool {
    clean(u)
        && matches!(u.scheme(), "https" | "http")
        && u.host_str().is_some()
        && u.as_str().len() <= 4096
        && !matches!(u.host_str(), Some("tauri.localhost"))
        && !u.path().starts_with("/api/meteor/connection/")
        && !u.path().starts_with("/oauth/")
        && !challenge(u)
        && !provider(u)
}
pub fn browse(u: &Url) {
    if external(u) {
        let url = u.clone();
        std::thread::spawn(move || {
            let _ = open_system(&url);
        });
    }
}

// The general opener rejects all OAuth routes. The explicit login action
// accepts just the fixed, fully validated desktop authorization request.
pub fn open_login(u: &Url) -> bool {
    crate::authorization::start_state(u).is_some_and(|s| s.starts_with("dt1_")) && open_system(u)
}

// Hard-coded OS notification settings URI. Never accepts arbitrary caller input.
#[cfg(target_os = "macos")]
const NOTIFICATION_SETTINGS_URI: &str = "x-apple.systempreferences:com.apple.preference.notifications";
#[cfg(target_os = "windows")]
const NOTIFICATION_SETTINGS_URI: &str = "ms-settings:notifications";

pub fn open_notification_settings() -> bool {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        Url::parse(NOTIFICATION_SETTINGS_URI).is_ok_and(|u| {
            std::thread::spawn(move || {
                let _ = open_system(&u);
            });
            true
        })
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

fn open_system(u: &Url) -> bool {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg(u.as_str())
            .status()
            .is_ok_and(|result| result.success())
    }
    #[cfg(target_os = "windows")]
    {
        let arg: Vec<u16> = u.as_str().encode_utf16().chain([0]).collect();
        let result = unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(),
                std::ptr::null(),
                arg.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        (result as isize) > 32
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = u;
        false
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn trusted_routes_are_exact_and_oauth_never_inherits_access() {
        assert!(trusted(&format!("{}/today", origin()).parse().unwrap()));
        for value in [
            "https://todo.meteor21c.fun.evil.example/",
            "https://todo.meteor21c.fun:444/",
            "https://user@todo.meteor21c.fun/",
            "https://todo.meteor21c.fun@other.example/",
            "file:///etc/hosts",
            "http://todo.meteor21c.fun/",
            "javascript:alert(1)",
            "tauri://localhost/",
        ] {
            assert!(!trusted(&Url::parse(value).unwrap()), "{value}");
        }
        assert!(!trusted(
            &format!("{PROVIDER}/oauth/todo/authorize").parse().unwrap()
        ));
        assert!(!external(
            &format!("{CALENDAR}/api/meteor/connection/callback?code=hidden")
                .parse()
                .unwrap()
        ));
        assert!(!external(&"file:///tmp/file".parse().unwrap()));
        assert!(!local(&"https://tauri.localhost.example/".parse().unwrap()));
    }

    #[test]
    fn notification_settings_uri_is_valid_and_not_general_external() {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let uri = Url::parse(NOTIFICATION_SETTINGS_URI).expect("hard-coded OS settings URI");
            assert!(!external(&uri));
            assert!(!trusted(&uri));
        }
    }
}
