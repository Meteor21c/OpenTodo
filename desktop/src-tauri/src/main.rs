#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod authorization;
mod browser_login;
#[cfg(target_os = "macos")]
mod mac_menu;
mod native;
mod navigation;
mod placement;
mod reminders;
mod settings;
mod update;

use reminders::{now, Batch, Queue};
use serde_json::{json, Value};
use std::{
    sync::{Mutex, MutexGuard},
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    utils::config::BackgroundThrottlingPolicy,
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;

#[derive(Default)]
struct Desktop {
    login: Option<authorization::Pending>,
    browser: Option<browser_login::Pending>,
    calendar: Value,
    queue: Queue,
    preferences: settings::Preferences,
    next: Option<String>,
    clicked: Option<String>,
    painted: bool,
    dirty: bool,
    panel_dirty: bool,
    panel: String,
    updating: bool,
    update_progress: Option<Value>,
    confirmed_exit: bool,
}
type Store = Mutex<Desktop>;
fn state(app: &AppHandle) -> MutexGuard<'_, Desktop> {
    app.state::<Store>()
        .inner()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}
fn panel_event(app: &AppHandle, label: &str, data: Value) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.eval(format!("window.meteorPanel?.({data})"));
    }
}
pub(crate) fn report_update_progress(app: &AppHandle, data: Value) {
    state(app).update_progress = Some(data.clone());
    panel_event(app, "panel", data);
}
fn command(app: &AppHandle, data: &Value) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("主窗口暂不可用。")?;
    let url = w.url().map_err(|_| "请先打开主窗口。")?;
    if !navigation::trusted(&url) {
        return Err("请先返回日程。".into());
    }
    let origin = navigation::origin();
    w.eval(format!("if(location.origin==='{origin}' && window.meteorDesktop)window.dispatchEvent(new CustomEvent('meteor:desktop',{{detail:{data}}}))"))
        .map_err(|_|"日程暂时无法响应。".into())
}
fn show(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}
fn hide(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.hide();
    }
}
fn open_notification(app: &AppHandle, id: &str) {
    show(app, "main");
    let session = state(app).calendar["session"].clone();
    if session.is_string() {
        let _ = command(
            app,
            &json!({"action":"open","session":session,"id":id,"request":"notification"}),
        );
    } else {
        state(app).clicked = Some(id.into());
    }
}
fn version(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}
fn snapshot(app: &AppHandle, label: &str) -> Value {
    if label == "alert" {
        let s = state(app);
        return json!({"kind":"alarm","count":s.queue.ringing.len(),"item":s.queue.ringing.first(),
        "session":s.calendar["session"],"mode":s.calendar["mode"]});
    }
    let autostart = app.autolaunch().is_enabled().unwrap_or(false);
    let permission = native::permission();
    let s = state(app);
    json!({"kind":"show","page":s.panel,"state":s.calendar,"version":version(app),"mac":cfg!(target_os="macos"),
        "shortcut":s.preferences.shortcut,"registered":s.preferences.registered,"sound":s.preferences.sound,
        "autostart":autostart,"permission":permission,"next":s.next,"painted":s.painted,
        "updating":s.updating,"updateProgress":s.update_progress})
}
fn show_panel(app: &AppHandle, page: &str) {
    state(app).panel = page.to_string();
    let first = app
        .get_webview_window("panel")
        .is_some_and(|w| !w.is_visible().unwrap_or(false));
    if first {
        if let Some(w) = app.get_webview_window("panel") {
            placement::fit(
                &w,
                if page == "capture" { 200. } else { 350. },
                true,
                page == "agenda",
            );
        }
    }
    native::refresh();
    panel_event(app, "panel", snapshot(app, "panel"));
    show(app, "panel");
    let session = state(app).calendar["session"].clone();
    if session.is_string() {
        let _ = command(app, &json!({"action":"refresh","session":session}));
    }
}
fn show_alert(app: &AppHandle) {
    let data = snapshot(app, "alert");
    let active = data["item"].is_object();
    panel_event(app, "alert", data);
    if active {
        show(app, "alert");
    } else {
        hide(app, "alert");
    }
}
fn clear_session(app: &AppHandle, session: Option<&str>) {
    let mut s = state(app);
    if session.is_some() && session != s.calendar["session"].as_str() {
        return;
    }
    if let Some(login) = &s.login {
        login.finish("closed");
    }
    s.browser = None;
    s.calendar = Value::Null;
    s.dirty = false;
    s.panel_dirty = false;
    drop(s);
    panel_event(app, "panel", json!({"kind":"clear"}));
    panel_event(app, "alert", json!({"kind":"clear"}));
    hide(app, "alert");
}
fn safe_to_restart(app: &AppHandle) -> bool {
    let s = state(app);
    !s.panel_dirty
        && !s.dirty
        && s.calendar["pending"].as_u64().unwrap_or(0) == 0
        && s.queue.ringing.is_empty()
}
fn request_exit(app: &AppHandle) {
    if state(app).updating {
        show_panel(app, "preferences");
    } else if safe_to_restart(app) {
        app.exit(0);
    } else {
        show_panel(app, "quit");
    }
}
fn publish_schedule(app: &AppHandle, event: Value) -> Result<(), String> {
    let mut batch: Batch = serde_json::from_value(event).map_err(|_| "提醒格式错误。")?;
    let clock = now();
    if !batch.prepare(clock) {
        return Err("提醒数量或时间不正确。".into());
    }
    let mut s = state(app);
    let before = s.queue.ringing.clone();
    if !s.queue.replace(&batch, clock) {
        return Ok(());
    }
    let changed = before != s.queue.ringing;
    drop(s);
    let ask = app
        .get_webview_window("main")
        .is_some_and(|w| w.is_visible().unwrap_or(false));
    native::replace(&batch, ask);
    if changed {
        show_alert(app);
    }
    Ok(())
}

#[tauri::command]
async fn desktop_event(window: WebviewWindow, event: Value) -> Result<Value, String> {
    if window.label() != "main"
        || !navigation::trusted(&window.url().map_err(|_| "未受信任的页面。")?)
        || event.to_string().len() > 1_500_000
    {
        return Err("访问已拒绝。".into());
    }
    let app = window.app_handle();
    match event["kind"].as_str().unwrap_or_default() {
        "painted" => {
            state(app).painted = true;
            if state(app).panel == "offline" {
                hide(app, "panel");
            }
        }
        "browser-prepare" => return browser_login::prepare(app).map(|port| json!(port)),
        "browser-open" | "browser-close" => {
            let port = event["port"]
                .as_u64()
                .and_then(|n| u16::try_from(n).ok())
                .ok_or("无效的登录请求。")?;
            if event["kind"] == "browser-close" {
                browser_login::cancel(app, port);
            } else {
                return browser_login::open(
                    app,
                    port,
                    event["url"].as_str().ok_or("缺少授权地址。")?,
                )
                .await
                .map(|result| json!(result));
            }
        }
        "authorize" => {
            return authorization::open(app, event["url"].as_str().ok_or("缺少授权地址。")?)
                .await
                .map(|result| json!(result))
        }
        "show-authorization" => show(app, authorization::LABEL),
        "navigating" => clear_session(app, None),
        "state" => {
            if !event["session"].as_str().is_some_and(|s| s.len() == 36)
                || !event["rows"].is_array()
            {
                return Err("数据格式错误。".into());
            }
            let mut s = state(app);
            s.calendar = event.clone();
            s.painted = true;
            let clicked = s.clicked.take();
            let alarm = !s.queue.ringing.is_empty();
            drop(s);
            panel_event(app, "panel", event);
            if alarm {
                panel_event(app, "alert", snapshot(app, "alert"));
            }
            if let Some(task) = clicked {
                open_notification(app, &task);
            }
        }
        "draft" => state(app).dirty = event["dirty"] == true,
        "clear" => clear_session(app, event["session"].as_str()),
        "reply" => {
            if event["session"] == state(app).calendar["session"] {
                let label = if event["request"]
                    .as_str()
                    .is_some_and(|k| k.starts_with("alert-"))
                {
                    "alert"
                } else {
                    "panel"
                };
                panel_event(app, label, event);
            }
        }
        "schedule" => publish_schedule(app, event)?,
        "test" => return Ok(json!(native::request_test().await)),
        "preferences" => show_panel(app, "preferences"),
        "notification-settings" => return Ok(json!(navigation::open_notification_settings())),
        "can-reload" => {
            let safe = safe_to_restart(app);
            let s = state(app);
            return Ok(json!(safe && s.login.is_none() && s.browser.is_none()));
        }
        "update-status" => return Ok(json!(state(app).next)),
        _ => return Err("未支持的日程操作。".into()),
    }
    Ok(Value::Null)
}

#[tauri::command]
async fn panel_action(window: WebviewWindow, action: String, data: Value) -> Result<Value, String> {
    let label = window.label();
    let app = window.app_handle();
    if !matches!(label, "panel" | "alert")
        || !navigation::local(&window.url().map_err(|_| "无效窗口。")?)
        || data.to_string().len() > 500_000
    {
        return Err("访问已拒绝。".into());
    }
    match action.as_str() {
        "snapshot" => return Ok(snapshot(app, label)),
        "drag" => {
            let _ = window.start_dragging();
        }
        "main" => {
            hide(app, label);
            show(app, "main");
        }
        "quit" if label == "panel" => request_exit(app),
        "confirm-quit" if label == "panel" => {
            let mut s = state(app);
            if s.updating || s.panel != "quit" {
                return Err("请等待更新完成或重新选择退出。".into());
            }
            s.confirmed_exit = true;
            drop(s);
            app.exit(0)
        }
        "close" => hide(app, label),
        "fit" => {
            let agenda = label == "panel" && data["page"] == "agenda";
            if label == "panel" {
                if let Some(page @ ("capture" | "agenda" | "preferences" | "offline" | "quit")) =
                    data["page"].as_str()
                {
                    state(app).panel = page.to_owned();
                }
            }
            placement::fit(
                &window,
                data["height"].as_f64().unwrap_or(220.),
                data["center"] == true,
                agenda,
            );
        }
        "command" => {
            let cmd = data["action"].as_str().unwrap_or("");
            let valid = if label == "panel" {
                matches!(
                    cmd,
                    "open"
                        | "complete"
                        | "parse"
                        | "save"
                        | "cancel"
                        | "today"
                        | "notifications"
                        | "refresh"
                )
            } else {
                matches!(cmd, "open" | "dismiss" | "snooze")
            };
            let current = state(app).calendar["session"].clone();
            if !valid || current.is_null() || data["session"] != current {
                return Err("请先回到日程登录或解锁。".into());
            }
            command(app, &data)?;
            if matches!(cmd, "open" | "today" | "notifications") {
                // Keep an alert visible until the web engine confirms the
                // item still exists. Otherwise a failed jump loses the alarm.
                if label != "alert" {
                    hide(app, label);
                }
                show(app, "main");
            }
        }
        "silence" if label == "alert" => {
            state(app).queue.sounds_left = 0;
        }
        "release-alert" if label == "alert" => {
            let mut s = state(app);
            s.queue
                .ringing
                .retain(|r| !(data["id"] == r.id && data["fireAt"] == r.fire_at));
            drop(s);
            show_alert(app);
        }
        "draft" if label == "panel" => state(app).panel_dirty = data["dirty"] == true,
        "preferences" if label == "panel" => {
            let old = state(app).preferences.clone();
            let key = data["shortcut"].as_str().ok_or("请重新选择快捷键。")?;
            let next = settings::change(app, &old, key, data["sound"] == true)?;
            state(app).preferences = next;
            return Ok(snapshot(app, label));
        }
        "startup" if label == "panel" => {
            let autostart = app.autolaunch();
            if data["enabled"] == true {
                autostart.enable()
            } else {
                autostart.disable()
            }
            .map_err(|_| "无法修改登录启动项，请检查系统设置。")?;
            return Ok(json!(autostart.is_enabled().unwrap_or(false)));
        }
        "test" if label == "panel" => return Ok(json!(native::request_test().await)),
        "check" if label == "panel" => {
            let found = update::check(app).await?;
            let next = found.map(|u| u.version);
            state(app).next = next.clone();
            return Ok(json!(next));
        }
        "install" if label == "panel" => {
            if !safe_to_restart(app) {
                return Err("请先保存草稿、处理提醒并等待同步。".into());
            }
            let expected = data["version"].as_str().ok_or("无效版本。")?;
            {
                let mut s = state(app);
                if s.login.is_some() || s.browser.is_some() {
                    return Err("请先完成或取消登录。".into());
                }
                if s.updating || s.next.as_deref() != Some(expected) {
                    return Err("请重新检查更新。".into());
                }
                s.updating = true;
            }
            let outcome = update::install(app, expected).await;
            {
                let mut s = state(app);
                s.updating = false;
                s.update_progress = None;
            }
            outcome?;
        }
        "retry" if label == "panel" => {
            let w = app.get_webview_window("main").ok_or("主窗口不可用。")?;
            let _ = w.navigate(navigation::origin().parse().unwrap());
            hide(app, "panel");
            show(app, "main");
            watchdog(app);
        }
        "website" if label == "panel" => {
            navigation::browse(&"https://meteor21c.fun/todo/".parse().unwrap())
        }
        _ => return Err("此窗口不支持该操作。".into()),
    }
    Ok(Value::Null)
}

fn watchdog(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(15));
        if !state(&app).painted
            && app
                .get_webview_window("main")
                .is_some_and(|w| w.is_visible().unwrap_or(false))
        {
            show_panel(&app, "offline");
        }
    });
}
fn clock(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last = now();
        let mut check = last + 10_000;
        loop {
            std::thread::sleep(Duration::from_millis(900));
            let at = now();
            {
                let mut s = state(&app);
                if let Some(login) = &s.login {
                    login.expire();
                }
                if s.browser
                    .as_ref()
                    .is_some_and(browser_login::Pending::expired)
                {
                    s.browser = None;
                }
            }
            if at >= check {
                check = at + 6 * 3_600_000;
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Ok(Some(new)) = update::check(&handle).await {
                        state(&handle).next = Some(new.version.clone());
                        panel_event(
                            &handle,
                            "panel",
                            json!({"kind":"upgrade","version":new.version}),
                        );
                        notify_update(&handle);
                    }
                });
            }
            if at - last > 10_000 || at < last {
                refresh(&app);
                native::refresh();
            }
            last = at;
            let due = state(&app).queue.tick(at);
            let mut changed = false;
            for item in due {
                let sent = native::delivered(&app, &item);
                if item.urgent || !sent {
                    state(&app).queue.show(item, at);
                    changed = true;
                }
            }
            if changed {
                show_alert(&app);
            }
            let mut s = state(&app);
            let ring = s.preferences.sound && s.queue.should_ring(at);
            drop(s);
            if ring {
                native::chime();
            }
        }
    });
}
fn refresh(app: &AppHandle) {
    let session = state(app).calendar["session"].clone();
    if session.is_string() {
        let _ = command(app, &json!({"action":"refresh","session":session}));
    }
}
fn notify_update(app: &AppHandle) {
    if let Some(v) = state(app).next.clone() {
        if let Some(w) = app.get_webview_window("main") {
            let _=w.eval(format!("if(location.origin==='{}') window.dispatchEvent(new CustomEvent('meteor:upgrade',{{detail:{}}}))",navigation::origin(), json!(v)));
        }
    }
}
fn tray(app: &AppHandle) -> tauri::Result<()> {
    let action = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let menu = Menu::with_items(
        app,
        &[
            &action("agenda", "今天的安排")?,
            &action("capture", "一句话安排…")?,
            &action("main", "打开流星日程")?,
            &PredefinedMenuItem::separator(app)?,
            &action("preferences", "桌面偏好设置…")?,
            &action("updates", "检查更新…")?,
            &PredefinedMenuItem::separator(app)?,
            &action("quit", "退出流星日程")?,
        ],
    )?;
    let bar = TrayIconBuilder::with_id("meteor")
        .tooltip("流星日程")
        .menu(&menu)
        .show_menu_on_left_click(false);
    #[cfg(target_os = "macos")]
    let bar = bar.icon_templated(tauri::image::Image::from_bytes(include_bytes!(
        "../icons/tray.png"
    ))?);
    #[cfg(target_os = "windows")]
    let bar = bar.icon(tauri::image::Image::from_bytes(include_bytes!(
        "../icons/32x32.png"
    ))?);
    bar.on_menu_event(|app, e| match e.id().as_ref() {
        "agenda" | "capture" | "preferences" | "updates" => show_panel(app, e.id().as_ref()),
        "main" => show(app, "main"),
        "quit" => request_exit(app),
        _ => {}
    })
    .on_tray_icon_event(|bar, e| {
        if let TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } = e
        {
            let app = bar.app_handle();
            if app
                .get_webview_window("panel")
                .is_some_and(|w| w.is_visible().unwrap_or(false))
                && state(app).panel == "agenda"
            {
                hide(app, "panel");
            } else {
                show_panel(app, "agenda");
            }
        }
    })
    .build(app)?;
    Ok(())
}
fn panel(app: &AppHandle, label: &str) -> tauri::Result<()> {
    let alert = label == "alert";
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(if alert {
            "日程提醒"
        } else {
            "一句话安排"
        })
        .inner_size(
            if alert { 430.0 } else { 590.0 },
            if alert { 236.0 } else { 216.0 },
        )
        .center()
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .visible(false)
        .decorations(false)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .focused(false)
        .initialization_script(format!(
            "Object.defineProperty(window,'meteorSurface',{{value:'{label}'}})"
        ))
        .on_navigation(navigation::local)
        .on_new_window(|_, _| NewWindowResponse::Deny);
    #[cfg(target_os = "macos")]
    let builder = builder
        .accept_first_mouse(true)
        .decorations(true)
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    let panel = builder.build()?;
    native::style(&panel);
    Ok(())
}
fn calendar(app: &AppHandle) -> tauri::Result<()> {
    let url = navigation::origin().parse().unwrap();
    let init = include_str!("bridge.js")
        .replace("__CALENDAR__", navigation::origin())
        .replace("__VERSION__", &version(app));
    let quiet = std::env::args().any(|s| s == "--background");
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
        .title("流星日程")
        .inner_size(1220.0, 800.0)
        .min_inner_size(720.0, 510.0)
        .center()
        .visible(!quiet)
        .focused(!quiet)
        .disable_drag_drop_handler()
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .initialization_script(init)
        .on_navigation(|url| {
            if navigation::trusted(url) {
                return true;
            }
            if !navigation::local(url) {
                navigation::browse(url);
            }
            false
        })
        .on_new_window(|url, _| {
            navigation::browse(&url);
            NewWindowResponse::Deny
        })
        .on_page_load(|w, p| {
            let app = w.app_handle();
            if matches!(p.event(), PageLoadEvent::Started) {
                clear_session(app, None);
                state(app).painted = !navigation::trusted(p.url());
            }
            if matches!(p.event(), PageLoadEvent::Finished) && navigation::trusted(p.url()) {
                notify_update(app);
            }
        });
    builder.build()?;
    if !quiet {
        watchdog(app);
    }
    Ok(())
}
fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle();
    #[cfg(all(debug_assertions,feature="smoke"))]
    handle.add_capability(r#"{"identifier":"smoke-calendar","remote":{"urls":["http://127.0.0.1:19319/*"]},"local":false,"windows":["main"],"permissions":["allow-desktop-event"]}"#)?;
    #[cfg(target_os = "macos")]
    mac_menu::install(handle)?;
    native::start(handle);
    panel(handle, "panel")?;
    panel(handle, "alert")?;
    tray(handle)?;
    calendar(handle)?;
    let mut prefs = settings::read(handle);
    prefs.registered = settings::register(handle, &prefs.shortcut);
    if !prefs.shortcut.is_empty()
        && !prefs.registered
        && prefs.shortcut != "Control+Shift+Space"
        && settings::register(handle, "Control+Shift+Space")
    {
        prefs.shortcut = "Control+Shift+Space".into();
        prefs.registered = true;
    }
    state(handle).preferences = prefs;
    clock(handle);
    Ok(())
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show(app, "main")
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--background")
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Store::default())
        .invoke_handler(tauri::generate_handler![desktop_event, panel_action])
        .setup(setup)
        .on_window_event(|window, event| {
            // The login sheet is disposable. Main and tray views are persistent.
            if window.label() == authorization::LABEL {
                return;
            }
            let app = window.app_handle();
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
                if window.label() == "alert" {
                    let mut s = state(app);
                    s.queue.sounds_left = 0;
                    s.queue.ringing.clear();
                }
            }
            if matches!(event, WindowEvent::Focused(true)) && window.label() == "main" {
                native::refresh();
                refresh(app);
                notify_update(app);
            }
        })
        .build(tauri::generate_context!())
        .expect("无法打开流星日程");
    app.run(|_app, _event| {
        if let tauri::RunEvent::ExitRequested {
            code: None | Some(0),
            ref api,
            ..
        } = _event
        {
            let guarded = {
                let s = state(_app);
                !s.confirmed_exit && !s.updating
            };
            if guarded && !safe_to_restart(_app) {
                api.prevent_exit();
                show_panel(_app, "quit");
            }
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = _event {
            show(_app, "main");
        }
    });
}
