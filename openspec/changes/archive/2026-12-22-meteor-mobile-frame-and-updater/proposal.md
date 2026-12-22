# Proposal: Auto-Disable Upstream Mobile Native Screens & Resilient Desktop Updater with Real Progress and Mirror Fallback

## Why

After releasing Meteor 2.3.2, two real-world client issues surfaced:
1. **Official Mobile App 1.24+ Native Screens Override**: Upstream OpenTodo 1.24 flipped mobile **Native screens** (`frame.nativeScreens`) from off-by-default to on-by-default on iOS and Android. When App Store / Play auto-updated a user's phone app, the native shell drew its own green `+` tab bar and reported `frame: { setting: true, hosted: true }`, forcing `useMeteorPresentation()` (`!framed.hosted && !framed.sidebar`) to drop out of Meteor's unified mobile UI and fall back to classic OpenTodo sidebar and list screens without the user ever toggling the setting. In addition, `useFirstListDrawn()` waited 1,000 ms for classic `ot:list-ready` in Meteor phone builds.
2. **Desktop Updater 30-Second Download Timeout & Misleading Progress**: In `desktop/src-tauri/src/update.rs`, a single `.timeout(Duration::from_secs(30))` applied to both the lightweight manifest check and the full 8.54 MB universal Mac archive download, and discarded all chunk progress callbacks (`|_, _| {}`). On slower international routes to the Korean workshop server (~65–182 KB/s, below the 285 KB/s threshold required to finish in 30 s), desktop updates stalled on static `"正在验证…"` and reliably timed out, even though the exact same Ed25519-signed release asset is simultaneously hosted on GitHub Releases (allowlisted in `update.rs`).

## What Changes

- **Web (`ShellChannelHost.tsx`)**:
  - In Meteor builds (`meteorPhoneBuild() || meteorDesktopBuild()`), bypass the 1-second `ot:list-ready` delay in `useFirstListDrawn()` so `ready` fires immediately once counts load.
  - When the mobile/tablet native shell sends a `frame` event reporting `setting: true`, `hosted: true`, or `sidebar: true`, automatically send `frame-setting: { on: false }` once per hosted session (guarded against loops if a future shell ignores it) so official iOS and Android clients immediately persist `nativeScreens = false`, dismiss the classic native tab bar/list overlay, and render Meteor's unified mobile/tablet UI.
  - Preserve default OpenTodo behavior completely when Meteor build flags are absent.
- **Desktop (`desktop/src-tauri/src/{update.rs,main.rs}`, `desktop/ui/{model.js,panel.js,panel.css}`)**:
  - Separate manifest check timeout (`25 s`) from package download timeout (`300 s` / 5 minutes).
  - Add a hedged mirror download strategy: start from the manifest's primary allowlisted URL (`meteor21c.fun/downloads/todo/{v}/...`), and if it fails immediately or remains slow/stalled after `10 s` (`< 350 KB/s` average or `< 150 KB` in the latest 10 s window while `< 70%` complete), launch a parallel download from the paired allowlisted GitHub Release mirror (`github.com/Meteor21c/OpenTodo/releases/download/meteor-{v}/...`) without interrupting the primary stream. Whichever source finishes and passes Tauri's Ed25519 signature + signed-version verification first wins and immediately aborts the other stream.
  - Stream throttled structured `update-progress` events (`checking`, `downloading`, `verifying`, `installing` with byte counts, total size, and active/fallback source) to the Preferences panel and persist live progress in `Desktop` snapshot state so reopening the panel mid-download keeps displaying live progress.
  - Render clear Chinese stage labels, percentage + MB counters, a smooth progress bar, and explicit failure reasons in `panel.js` instead of static `"正在验证…"`.

## Impact

- Lazy-loaded `ShellChannelHost.tsx` adds zero bytes to the web first-load entry bundle; no backend or op-log schema changes.
- Zero new Cargo or npm dependencies (`Cargo.lock` dependency graph unchanged aside from product version bump).
