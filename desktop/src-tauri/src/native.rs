use crate::reminders::{Batch, Reminder};
use tauri::AppHandle;

#[cfg(target_os = "macos")]
mod os {
    use super::*;
    use std::{
        ffi::{c_char, CStr, CString},
        sync::OnceLock,
    };
    static HANDLE: OnceLock<AppHandle> = OnceLock::new();
    extern "C" {
        fn mt_start(callback: extern "C" fn(*const c_char));
        fn mt_replace(batch: *const c_char, ask: bool);
        fn mt_test();
        fn mt_test_status() -> i32;
        fn mt_permission() -> i32;
        fn mt_refresh();
        fn mt_chime();
        fn mt_window(window: *mut std::ffi::c_void);
        fn mt_armed(key: *const c_char) -> bool;
    }
    extern "C" fn clicked(pointer: *const c_char) {
        if let Some(app) = HANDLE.get() {
            let task = unsafe { CStr::from_ptr(pointer) }
                .to_string_lossy()
                .into_owned();
            crate::open_notification(app, &task);
        }
    }
    pub fn style(window: &tauri::WebviewWindow) {
        // Called once during setup on the AppKit main thread.
        if let Ok(pointer) = window.ns_window() {
            unsafe { mt_window(pointer) }
        }
    }
    pub fn start(app: &AppHandle) {
        // UNUserNotificationCenter needs a real app bundle, also during local QA.
        if cfg!(all(debug_assertions, feature = "smoke"))
            || !std::env::current_exe()
                .is_ok_and(|p| p.to_string_lossy().contains(".app/Contents/MacOS/"))
        {
            return;
        }
        let _ = HANDLE.set(app.clone());
        unsafe {
            mt_start(clicked);
        }
    }
    pub fn replace(batch: &Batch, ask: bool) {
        if HANDLE.get().is_none() {
            return;
        }
        if let Ok(bytes) = CString::new(serde_json::to_vec(batch).unwrap_or_default()) {
            unsafe { mt_replace(bytes.as_ptr(), ask) }
        }
    }
    pub fn permission() -> i32 {
        if HANDLE.get().is_none() {
            return -1;
        }
        unsafe { mt_permission() }
    }
    pub fn refresh() {
        if HANDLE.get().is_some() {
            unsafe { mt_refresh() };
        }
    }
    pub fn test() -> bool {
        if HANDLE.get().is_none() {
            return false;
        }
        unsafe { mt_test() };
        // Ask on the main queue, wait on a blocking worker. Report an
        // accepted request only after the OS callback resolves.
        for _ in 0..300 {
            match unsafe { mt_test_status() } {
                1 => return true,
                -1 => return false,
                _ => std::thread::sleep(std::time::Duration::from_millis(100)),
            }
        }
        false
    }
    pub fn chime() {
        if HANDLE.get().is_some() {
            unsafe { mt_chime() };
        }
    }
    pub fn delivered(_app: &AppHandle, item: &Reminder) -> bool {
        HANDLE.get().is_some()
            && CString::new(format!("calendar.{}.{}", item.id, item.fire_at))
                .is_ok_and(|key| unsafe { mt_armed(key.as_ptr()) })
    }
}

#[cfg(target_os = "windows")]
mod os {
    use super::*;
    use tauri_winrt_notification::Toast;
    const APP: &str = "fun.meteor21c.todo.desktop";
    pub fn style(_: &tauri::WebviewWindow) {}
    pub fn start(_: &AppHandle) {}
    pub fn replace(_: &Batch, _: bool) {}
    pub fn permission() -> i32 {
        use windows::{
            core::HSTRING,
            UI::Notifications::{NotificationSetting, ToastNotificationManager},
        };
        match ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP))
            .and_then(|notifier| notifier.Setting())
        {
            Ok(NotificationSetting::Enabled) => 1,
            Ok(_) => -1,
            Err(_) => 0,
        }
    }
    pub fn refresh() {}
    pub fn test() -> bool {
        if permission() != 1 {
            return false;
        }
        Toast::new(APP)
            .title("流星日程")
            .text1("桌面通知已就绪")
            .show()
            .is_ok()
    }
    pub fn chime() {
        use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ALIAS, SND_ASYNC};
        let name: Vec<u16> = "SystemExclamation".encode_utf16().chain([0]).collect();
        unsafe {
            PlaySoundW(name.as_ptr(), std::ptr::null_mut(), SND_ALIAS | SND_ASYNC);
        }
    }
    pub fn delivered(app: &AppHandle, item: &Reminder) -> bool {
        if permission() != 1 {
            return false;
        }
        let handle = app.clone();
        let id = item.task_id.clone();
        Toast::new(APP)
            .title(item.title.as_deref().unwrap_or("流星日程"))
            .text1(item.due.as_deref().unwrap_or(if item.urgent {
                "紧急提醒"
            } else {
                "日程提醒"
            }))
            .on_activated(move |_| {
                crate::open_notification(&handle, &id);
                Ok(())
            })
            .show()
            .is_ok()
    }
}
pub use os::*;

pub async fn request_test() -> bool {
    tauri::async_runtime::spawn_blocking(os::test)
        .await
        .unwrap_or(false)
}
