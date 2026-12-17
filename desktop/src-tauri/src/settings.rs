use serde::{Deserialize, Serialize};
use std::fs;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

#[cfg(target_os = "macos")]
const DEFAULT: &str = "Alt+Space";
#[cfg(not(target_os = "macos"))]
const DEFAULT: &str = "Control+Shift+Space";

#[derive(Clone, Deserialize, Serialize)]
#[serde(default)]
pub struct Preferences {
    pub shortcut: String,
    pub sound: bool,
    #[serde(skip)]
    pub registered: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            shortcut: DEFAULT.into(),
            sound: true,
            registered: false,
        }
    }
}
fn path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|p| p.join("desktop.json"))
        .map_err(|_| "无法访问偏好设置。".into())
}
pub fn read(app: &AppHandle) -> Preferences {
    path(app)
        .ok()
        .and_then(|p| fs::read(p).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}
fn save(app: &AppHandle, prefs: &Preferences) -> Result<(), String> {
    let p = path(app)?;
    let temp = p.with_extension("json.next");
    fs::create_dir_all(p.parent().unwrap())
        .and_then(|_| fs::write(&temp, serde_json::to_vec(prefs).unwrap()))
        .and_then(|_| fs::rename(temp, p))
        .map_err(|_| "无法保存桌面偏好设置。".into())
}
fn valid(key: &str) -> bool {
    let parts: Vec<_> = key.split('+').collect();
    if !(2..=5).contains(&parts.len()) || key.len() > 64 {
        return false;
    }
    let last = parts.last().unwrap();
    let modifier = &parts[..parts.len() - 1];
    modifier
        .iter()
        .enumerate()
        .all(|(i, key)| !modifier[..i].contains(key))
        && modifier
            .iter()
            .all(|m| matches!(*m, "Control" | "Shift" | "Alt" | "Super"))
        && modifier.iter().any(|m| *m != "Shift")
        && (last == &"Space"
            || (last.len() == 1 && last.as_bytes()[0].is_ascii_uppercase() && modifier.len() > 1))
        && key.parse::<Shortcut>().is_ok()
}
pub fn register(app: &AppHandle, key: &str) -> bool {
    valid(key)
        && app
            .global_shortcut()
            .on_shortcut(key, |handle, _, e| {
                if e.state() == ShortcutState::Pressed {
                    crate::show_panel(handle, "capture");
                }
            })
            .is_ok()
}
pub fn change(
    app: &AppHandle,
    old: &Preferences,
    key: &str,
    sound: bool,
) -> Result<Preferences, String> {
    let fresh = !key.is_empty() && (old.shortcut != key || !old.registered);
    if fresh && !register(app, key) {
        return Err("快捷键已被占用或不可用，请换一组。".into());
    }
    let next = Preferences {
        shortcut: key.into(),
        registered: !key.is_empty(),
        sound,
    };
    if let Err(e) = save(app, &next) {
        if fresh {
            let _ = app.global_shortcut().unregister(key);
        }
        return Err(e);
    }
    if old.registered && old.shortcut != key {
        let _ = app.global_shortcut().unregister(old.shortcut.as_str());
    }
    Ok(next)
}
#[cfg(test)]
mod tests {
    #[test]
    fn shortcut_needs_a_modifier_and_never_claims_single_letters() {
        for key in [
            "A",
            "Super+Q",
            "Shift+Space",
            "Alt+Alt+Q",
            "Control+Enter",
            "Alt+F4",
            "Alt+Shift++",
        ] {
            assert!(!super::valid(key), "{key}");
        }
        for key in ["Alt+Space", "Control+Shift+Space", "Super+Shift+J"] {
            assert!(super::valid(key), "{key}");
        }
    }
}
