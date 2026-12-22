# Design: Mobile Native Frame Auto-Disable & Desktop Hedged Updater

## D1. Loop-Safe Auto-Disable of Native Screens in Meteor Builds
- Both official OpenTodo iOS (`FrameController.swift`) and Android (`Frame.kt`) register `channel.on("frame-setting")` during attach and persist `nativeScreens = s.on`, tear down native tab bar / native list / cold-start overlays, and emit a refreshed `frame` event.
- In `ShellChannelHost.tsx`, when `meteorPhoneBuild() || meteorDesktopBuild()` is true:
  - Skip waiting for classic `ot:list-ready` in `useFirstListDrawn()` so `ready` is sent immediately once counts load.
  - Inside `frame()`, keep updating `setFrameState` with the real shell state (never rendering double bottom bars if a future shell ignores the request), and whenever `setting || hosted || sidebar` is true, emit `frame-setting: { on: false }` at most once per active hosted state (`requestedDisable` resets only when all three report false).
- Upstream OpenTodo builds (neither flag set) keep exact existing behavior and tests unchanged.

## D2. Hedged Desktop Updater with Strict Allowlist & Ed25519 Verification
- `check(app)` keeps a `25 s` timeout for the tiny JSON manifest (`https://meteor21c.fun/manifests/todo-desktop.json`), preserving `tauri.conf.json`'s single workshop endpoint requirement.
- `install(app, expected)` overrides `next.timeout = Some(Duration::from_secs(300))` and constructs an optional backup `Update` clone whose `download_url` is strictly computed in Rust by `fallback_url(&next.download_url, &next.version)` — switching only between the two pinned release URLs (`meteor21c.fun/downloads/todo/{v}/...` and `github.com/Meteor21c/OpenTodo/releases/download/meteor-{v}/...`).
- Primary download starts immediately. A cancellation-safe `mpsc::recv_timeout(10s)` timer thread checks `should_hedge`:
  - Never hedges when primary is already `>= 70%` complete.
  - Hedges once if primary is `< 350 KB/s` average or stalled (`< 150 KB` in the latest 10 s window).
  - If primary fails before 10 s, backup starts immediately.
  - Primary is NOT cancelled when backup starts, so users on networks where GitHub is unreachable never lose primary progress.
  - Both streams run through `Update::download`, which verifies Ed25519 signature + signed filename + signed version before returning `Ok(bytes)`. The first verified winner immediately aborts the other task, checks `safe_to_restart(app)`, calls `next.install(&bytes)`, and restarts.

## D3. Live Preferences Progress UI
- `ProgressTracker` tracks primary and backup progress independently, displays the higher-progress surviving source so displayed bytes never jump backward, freezes chunk updates once a source enters `verifying`, and throttles UI events to `120 ms`.
- `main.rs` caches `update_progress: Option<Value>` alongside `updating: bool` in `Desktop` state and returns both in `snapshot("panel")`.
- `desktop/ui/model.js` exports pure `formatUpdateProgress(progress)` tested in `desktop/tests/model.test.mjs`; `panel.js` patches `#update-detail`, `.update-fill`, and the install button in-place without layout flicker and surfaces explicit Chinese error text on failure.
