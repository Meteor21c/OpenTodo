use serde_json::{json, Value};
use std::{
    sync::{mpsc, Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{async_runtime, AppHandle};
use tauri_plugin_updater::{Error as UpdaterError, Update, UpdaterExt};

const CHECK_TIMEOUT: Duration = Duration::from_secs(25);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(300);
const HEDGE_DELAY: Duration = Duration::from_secs(10);
const HEDGE_MIN_BYTES_PER_SEC: u64 = 350_000;
const HEDGE_MIN_WINDOW_BYTES: u64 = 150_000;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(120);

fn package_file() -> &'static str {
    if cfg!(windows) {
        "windows-x64-setup.exe"
    } else {
        "mac-universal.app.tar.gz"
    }
}

fn valid_version(version: &str) -> bool {
    version.split('.').count() == 3 && version.split('.').all(|n| n.parse::<u32>().is_ok())
}

fn workshop_url(version: &str) -> Option<url::Url> {
    if !valid_version(version) {
        return None;
    }
    let path = format!("MeteorTodo-{version}-{}", package_file());
    url::Url::parse(&format!(
        "https://meteor21c.fun/downloads/todo/{version}/{path}"
    ))
    .ok()
}

fn github_url(version: &str) -> Option<url::Url> {
    if !valid_version(version) {
        return None;
    }
    let path = format!("MeteorTodo-{version}-{}", package_file());
    url::Url::parse(&format!(
        "https://github.com/Meteor21c/OpenTodo/releases/download/meteor-{version}/{path}"
    ))
    .ok()
}

fn matches_release(url: &url::Url, version: &str) -> bool {
    workshop_url(version).as_ref() == Some(url) || github_url(version).as_ref() == Some(url)
}

fn fallback_url(primary: &url::Url, version: &str) -> Option<url::Url> {
    let workshop = workshop_url(version)?;
    let github = github_url(version)?;
    if primary == &workshop {
        Some(github)
    } else if primary == &github {
        Some(workshop)
    } else {
        None
    }
}

fn should_hedge(
    total_bytes: u64,
    window_bytes: u64,
    total_size: Option<u64>,
    elapsed: Duration,
) -> bool {
    if let Some(total) = total_size {
        if total > 0 && total_bytes.saturating_mul(100) >= total.saturating_mul(70) {
            return false;
        }
    }
    if window_bytes < HEDGE_MIN_WINDOW_BYTES {
        return true;
    }
    let secs = elapsed.as_secs().max(1);
    total_bytes / secs < HEDGE_MIN_BYTES_PER_SEC
}

fn describe_download_error(err: &UpdaterError) -> (bool, String) {
    match err {
        UpdaterError::Minisign(_)
        | UpdaterError::Base64(_)
        | UpdaterError::SignatureUtf8(_)
        | UpdaterError::SignedVersionMismatch { .. }
        | UpdaterError::InvalidUpdaterFormat => (
            true,
            "更新包签名验证未通过，原版本已保留。".to_owned(),
        ),
        UpdaterError::Reqwest(_) | UpdaterError::Network(_) | UpdaterError::Http(_) => (
            false,
            "下载更新超时或网络中断，请稍后重试，或从造物工坊下载新版。".to_owned(),
        ),
        _ => (false, "下载或签名验证失败，原版本已保留。".to_owned()),
    }
}

#[derive(Default)]
struct SourceProgress {
    downloaded: u64,
    total: Option<u64>,
    failed: bool,
}

struct ProgressTracker {
    started: Instant,
    last_emit: Option<Instant>,
    last_primary_window_bytes: u64,
    fallback_active: bool,
    verifying_source: Option<&'static str>,
    primary: SourceProgress,
    backup: SourceProgress,
}

impl ProgressTracker {
    fn new() -> Self {
        Self {
            started: Instant::now(),
            last_emit: None,
            last_primary_window_bytes: 0,
            fallback_active: false,
            verifying_source: None,
            primary: SourceProgress::default(),
            backup: SourceProgress::default(),
        }
    }

    fn record_chunk(
        &mut self,
        source: &'static str,
        len: usize,
        total: Option<u64>,
    ) -> Option<Value> {
        let slot = if source == "backup" {
            &mut self.backup
        } else {
            &mut self.primary
        };
        slot.downloaded = slot.downloaded.saturating_add(len as u64);
        if total.is_some() {
            slot.total = total;
        }
        if self.verifying_source.is_some() {
            return None;
        }
        let now = Instant::now();
        let due = self
            .last_emit
            .map_or(true, |prev| now.duration_since(prev) >= PROGRESS_EMIT_INTERVAL);
        let done = slot.total.is_some_and(|t| t > 0 && slot.downloaded >= t);
        if !due && !done {
            return None;
        }
        self.last_emit = Some(now);
        Some(self.snapshot("downloading"))
    }

    fn mark_verifying(&mut self, source: &'static str) -> Value {
        self.verifying_source = Some(source);
        self.last_emit = Some(Instant::now());
        self.snapshot("verifying")
    }

    fn mark_failed(&mut self, source: &'static str) -> Value {
        if self.verifying_source == Some(source) {
            self.verifying_source = None;
        }
        if source == "backup" {
            self.backup.failed = true;
        } else {
            self.primary.failed = true;
        }
        self.last_emit = Some(Instant::now());
        self.snapshot("downloading")
    }

    fn activate_fallback(&mut self) -> Value {
        self.fallback_active = true;
        self.last_emit = Some(Instant::now());
        self.snapshot("downloading")
    }

    fn hedge_needed(&mut self) -> bool {
        let total_bytes = self.primary.downloaded;
        let window_bytes = total_bytes.saturating_sub(self.last_primary_window_bytes);
        self.last_primary_window_bytes = total_bytes;
        should_hedge(
            total_bytes,
            window_bytes,
            self.primary.total,
            self.started.elapsed(),
        )
    }

    fn snapshot(&self, stage: &'static str) -> Value {
        let use_backup = if let Some(v) = self.verifying_source {
            v == "backup"
        } else {
            self.fallback_active
                && !self.backup.failed
                && (self.primary.failed || self.backup.downloaded > self.primary.downloaded)
        };
        let (source, active) = if use_backup {
            ("backup", &self.backup)
        } else {
            ("primary", &self.primary)
        };
        json!({
            "kind": "update-progress",
            "stage": stage,
            "source": source,
            "fallback": self.fallback_active,
            "downloaded": active.downloaded,
            "total": active.total,
        })
    }
}

enum DownloadEvent {
    Done {
        source: &'static str,
        result: Result<Vec<u8>, (bool, String)>,
    },
    HedgeTick,
}

fn spawn_download(
    app: AppHandle,
    update: Update,
    source: &'static str,
    tracker: Arc<Mutex<ProgressTracker>>,
    tx: async_runtime::Sender<DownloadEvent>,
) -> async_runtime::JoinHandle<()> {
    async_runtime::spawn(async move {
        let progress_app = app.clone();
        let progress_tracker = tracker.clone();
        let finish_app = app.clone();
        let finish_tracker = tracker.clone();
        let result = update
            .download(
                move |len, total| {
                    let payload = {
                        let mut guard = progress_tracker
                            .lock()
                            .unwrap_or_else(|e| e.into_inner());
                        guard.record_chunk(source, len, total)
                    };
                    if let Some(data) = payload {
                        crate::report_update_progress(&progress_app, data);
                    }
                },
                move || {
                    let data = {
                        let mut guard = finish_tracker
                            .lock()
                            .unwrap_or_else(|e| e.into_inner());
                        guard.mark_verifying(source)
                    };
                    crate::report_update_progress(&finish_app, data);
                },
            )
            .await
            .map_err(|err| describe_download_error(&err));
        let _ = tx.send(DownloadEvent::Done { source, result }).await;
    })
}

async fn download_with_fallback(
    app: &AppHandle,
    primary: Update,
    mut backup: Option<Update>,
) -> Result<Vec<u8>, String> {
    let tracker = Arc::new(Mutex::new(ProgressTracker::new()));
    let initial = {
        let guard = tracker.lock().unwrap_or_else(|e| e.into_inner());
        guard.snapshot("downloading")
    };
    crate::report_update_progress(app, initial);

    let (tx, mut rx) = async_runtime::channel::<DownloadEvent>(8);
    let primary_handle = spawn_download(
        app.clone(),
        primary,
        "primary",
        tracker.clone(),
        tx.clone(),
    );
    let mut backup_handle: Option<async_runtime::JoinHandle<()>> = None;

    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    if backup.is_some() {
        let tx_timer = tx.clone();
        std::thread::spawn(move || loop {
            match stop_rx.recv_timeout(HEDGE_DELAY) {
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if tx_timer.blocking_send(DownloadEvent::HedgeTick).is_err() {
                        break;
                    }
                }
                Ok(()) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        });
    }

    let mut primary_done = false;
    let mut backup_done = backup.is_none();
    let mut last_error: Option<(bool, String)> = None;

    let outcome = loop {
        match rx.recv().await {
            Some(DownloadEvent::Done { source, result }) => match result {
                Ok(bytes) => break Ok(bytes),
                Err((sig_err, msg)) => {
                    let payload = {
                        let mut guard = tracker.lock().unwrap_or_else(|e| e.into_inner());
                        guard.mark_failed(source)
                    };
                    let replace_err = match &last_error {
                        None => true,
                        Some((prev_sig, _)) => !prev_sig && sig_err,
                    };
                    if replace_err {
                        last_error = Some((sig_err, msg));
                    }
                    if source == "primary" {
                        primary_done = true;
                        if let Some(alt) = backup.take() {
                            let switched = {
                                let mut guard = tracker.lock().unwrap_or_else(|e| e.into_inner());
                                guard.activate_fallback()
                            };
                            crate::report_update_progress(app, switched);
                            backup_handle = Some(spawn_download(
                                app.clone(),
                                alt,
                                "backup",
                                tracker.clone(),
                                tx.clone(),
                            ));
                            continue;
                        }
                    } else {
                        backup_done = true;
                    }
                    if primary_done && backup_done {
                        break Err(last_error
                            .map(|(_, text)| text)
                            .unwrap_or_else(|| "下载或签名验证失败，原版本已保留。".to_owned()));
                    }
                    crate::report_update_progress(app, payload);
                }
            },
            Some(DownloadEvent::HedgeTick) => {
                if !primary_done && backup_handle.is_none() {
                    let start_backup = {
                        let mut guard = tracker.lock().unwrap_or_else(|e| e.into_inner());
                        if guard.hedge_needed() {
                            Some(guard.activate_fallback())
                        } else {
                            None
                        }
                    };
                    if let (Some(payload), Some(alt)) = (start_backup, backup.take()) {
                        crate::report_update_progress(app, payload);
                        backup_handle = Some(spawn_download(
                            app.clone(),
                            alt,
                            "backup",
                            tracker.clone(),
                            tx.clone(),
                        ));
                    }
                }
            }
            None => {
                break Err(last_error
                    .map(|(_, text)| text)
                    .unwrap_or_else(|| "下载或签名验证失败，原版本已保留。".to_owned()));
            }
        }
    };

    drop(stop_tx);
    primary_handle.abort();
    if let Some(handle) = backup_handle {
        handle.abort();
    }
    outcome
}

pub async fn check(app: &AppHandle) -> Result<Option<Update>, String> {
    let updater = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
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
    crate::report_update_progress(
        app,
        json!({
            "kind": "update-progress",
            "stage": "checking",
            "source": "primary",
            "fallback": false,
            "downloaded": 0,
            "total": Value::Null,
        }),
    );
    let mut next = check(app)
        .await?
        .filter(|update| update.version == expected)
        .ok_or_else(|| "版本已变更，请重新检查。".to_owned())?;
    next.timeout = Some(DOWNLOAD_TIMEOUT);
    let backup = fallback_url(&next.download_url, &next.version).map(|url| {
        let mut alt = next.clone();
        alt.download_url = url;
        alt.timeout = Some(DOWNLOAD_TIMEOUT);
        alt
    });
    // Both primary and fallback downloads verify the payload and signed version via Tauri's Ed25519 pubkey.
    let bytes = download_with_fallback(app, next.clone(), backup).await?;
    if !crate::safe_to_restart(app) {
        return Err("还有未同步的修改或草稿，请保存后重试。".into());
    }
    crate::report_update_progress(
        app,
        json!({
            "kind": "update-progress",
            "stage": "installing",
            "source": "primary",
            "fallback": false,
            "downloaded": bytes.len() as u64,
            "total": bytes.len() as u64,
        }),
    );
    next.install(&bytes)
        .map_err(|_| "未能安装，请从造物工坊下载新版。".to_owned())?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_paths_are_pinned_to_the_downloaded_build() {
        let file = package_file();
        let url = format!("https://meteor21c.fun/downloads/todo/2.1.0/MeteorTodo-2.1.0-{file}");
        let parsed = url.parse().unwrap();
        assert!(matches_release(&parsed, "2.1.0"));
        assert!(!matches_release(&parsed, "2.2.0"));
        assert!(!matches_release(
            &url.replace(".fun/", ".fun.example/").parse().unwrap(),
            "2.1.0"
        ));
    }

    #[test]
    fn fallback_switches_only_between_allowlisted_mirrors() {
        let workshop = workshop_url("2.3.3").unwrap();
        let github = github_url("2.3.3").unwrap();
        assert_eq!(fallback_url(&workshop, "2.3.3"), Some(github.clone()));
        assert_eq!(fallback_url(&github, "2.3.3"), Some(workshop.clone()));
        assert!(matches_release(&github, "2.3.3"));
        let foreign: url::Url = "https://evil.example/MeteorTodo-2.3.3.tar.gz".parse().unwrap();
        assert_eq!(fallback_url(&foreign, "2.3.3"), None);
        assert_eq!(fallback_url(&workshop, "bad"), None);
    }

    #[test]
    fn hedge_policy_activates_for_slow_or_stalled_downloads_and_skips_fast_ones() {
        let size = Some(8_541_155);
        // Slow 65 KB/s after 10s -> hedge
        assert!(should_hedge(650_000, 650_000, size, Duration::from_secs(10)));
        // Slow 182 KB/s after 10s -> hedge
        assert!(should_hedge(1_820_000, 1_820_000, size, Duration::from_secs(10)));
        // Fast 500 KB/s after 10s -> keep primary only
        assert!(!should_hedge(5_000_000, 5_000_000, size, Duration::from_secs(10)));
        // Nearly finished (72% even at modest speed) -> keep primary only
        assert!(!should_hedge(6_200_000, 1_000_000, size, Duration::from_secs(20)));
        // Previously fast, now stalled in latest window -> hedge
        assert!(should_hedge(4_500_000, 0, size, Duration::from_secs(20)));
    }

    #[test]
    fn tracker_prefers_faster_or_surviving_source_without_going_backward() {
        let mut t = ProgressTracker::new();
        let first = t.record_chunk("primary", 1_000_000, Some(8_000_000)).unwrap();
        assert_eq!(first["source"], "primary");
        assert_eq!(first["downloaded"], 1_000_000);
        let switched = t.activate_fallback();
        assert_eq!(switched["source"], "primary");
        assert_eq!(switched["fallback"], true);
        // Backup starts behind primary -> display stays on primary (1 MB)
        t.last_emit = None;
        let behind = t.record_chunk("backup", 400_000, Some(8_000_000)).unwrap();
        assert_eq!(behind["source"], "primary");
        assert_eq!(behind["downloaded"], 1_000_000);
        // Backup overtakes primary -> display seamlessly switches to backup (2.4 MB)
        t.last_emit = None;
        let ahead = t.record_chunk("backup", 2_000_000, Some(8_000_000)).unwrap();
        assert_eq!(ahead["source"], "backup");
        assert_eq!(ahead["downloaded"], 2_400_000);
        // Verifying freezes chunk updates from slower primary
        let verifying = t.mark_verifying("backup");
        assert_eq!(verifying["stage"], "verifying");
        assert!(t.record_chunk("primary", 100_000, Some(8_000_000)).is_none());
    }
}
