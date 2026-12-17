use tauri::{
    menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem as System, Submenu},
    AppHandle,
};

// Keep the standard text editing actions so that native undo, copy and paste
// work in WebKit, including the two lightweight panels.
pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let item =
        |id: &str, title: &str, key: Option<&str>| MenuItem::with_id(app, id, title, true, key);
    let info = AboutMetadata {
        name: Some("流星日程".into()),
        version: Some(super::version(app)),
        ..Default::default()
    };
    let main = Submenu::with_items(
        app,
        "流星日程",
        true,
        &[
            &System::about(app, Some("关于流星日程"), Some(info))?,
            &item("mac-updates", "检查更新…", None)?,
            &System::separator(app)?,
            &item("mac-preferences", "桌面偏好设置…", Some("Command+Comma"))?,
            &System::separator(app)?,
            &System::services(app, Some("服务"))?,
            &System::hide(app, Some("隐藏流星日程"))?,
            &System::hide_others(app, Some("隐藏其他应用"))?,
            &System::separator(app)?,
            &item("mac-quit", "退出流星日程", Some("Command+Q"))?,
        ],
    )?;
    let agenda = Submenu::with_items(
        app,
        "日程",
        true,
        &[
            &item("mac-capture", "一句话安排…", Some("Command+N"))?,
            &item("mac-agenda", "今天的安排", Some("Command+Shift+T"))?,
            &System::separator(app)?,
            &item("mac-main", "打开主窗口", Some("Command+1"))?,
            &System::close_window(app, Some("关闭窗口"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "编辑",
        true,
        &[
            &System::undo(app, Some("撤销"))?,
            &System::redo(app, Some("重做"))?,
            &System::separator(app)?,
            &System::cut(app, Some("剪切"))?,
            &System::copy(app, Some("拷贝"))?,
            &System::paste(app, Some("粘贴"))?,
            &System::select_all(app, Some("全选"))?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "窗口",
        true,
        &[
            &System::minimize(app, Some("最小化"))?,
            &System::maximize(app, Some("缩放"))?,
            &System::fullscreen(app, Some("切换全屏幕"))?,
        ],
    )?;
    app.set_menu(Menu::with_items(app, &[&main, &agenda, &edit, &window])?)?;
    app.on_menu_event(|app, event| {
        if let Some(action) = event.id().as_ref().strip_prefix("mac-") {
            match action {
                "quit" => super::request_exit(app),
                "main" => {
                    super::hide(app, "panel");
                    super::show(app, "main");
                }
                "capture" | "agenda" | "updates" | "preferences" => super::show_panel(app, action),
                _ => {}
            }
        }
    });
    Ok(())
}
