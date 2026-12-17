use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

fn matches_release(url: &url::Url, version: &str) -> bool {
    let valid =
        version.split('.').count() == 3 && version.split('.').all(|n| n.parse::<u32>().is_ok());
    let file = if cfg!(windows) {
        "windows-x64-setup.exe"
    } else {
        "mac-universal.app.tar.gz"
    };
    let path = format!("MeteorTodo-{version}-{file}");
    valid && (url.as_str() == format!("https://meteor21c.fun/downloads/todo/{version}/{path}") ||
        url.as_str() == format!("https://github.com/Meteor21c/OpenTodo/releases/download/meteor-{version}/{path}"))
}
pub async fn check(app: &AppHandle) -> Result<Option<Update>, String> {
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "桌面更新配置不可用。".to_owned())?;
    let found = updater
        .check()
        .await
        .map_err(|_| "暂时无法检查桌面版本，请稍后重试。".to_owned())?;
    if let Some(item) = &found {
        if !matches_release(&item.download_url, &item.version) {
            return Err("更新地址未通过校验。".into());
        }
    }
    Ok(found)
}
pub async fn install(app: &AppHandle, expected: &str) -> Result<(), String> {
    let next = check(app)
        .await?
        .filter(|update| update.version == expected)
        .ok_or_else(|| "版本已变更，请重新检查。".to_owned())?;
    // Tauri verifies the payload and its signed version before installation.
    let bytes = next
        .download(|_, _| {}, || {})
        .await
        .map_err(|_| "下载或签名验证失败，原版本已保留。".to_owned())?;
    if !crate::safe_to_restart(app) {
        return Err("还有未同步的修改或草稿，请保存后重试。".into());
    }
    next.install(&bytes)
        .map_err(|_| "未能安装，请从造物工坊下载新版。".to_owned())?;
    app.restart()
}
#[cfg(test)]
mod tests {
    #[test]
    fn release_paths_are_pinned_to_the_downloaded_build() {
        let file = if cfg!(windows) {
            "windows-x64-setup.exe"
        } else {
            "mac-universal.app.tar.gz"
        };
        let url = format!("https://meteor21c.fun/downloads/todo/2.1.0/MeteorTodo-2.1.0-{file}");
        assert!(super::matches_release(&url.parse().unwrap(), "2.1.0"));
        assert!(!super::matches_release(&url.parse().unwrap(), "2.2.0"));
        assert!(!super::matches_release(
            &url.replace(".fun/", ".fun.example/").parse().unwrap(),
            "2.1.0"
        ));
    }
}
