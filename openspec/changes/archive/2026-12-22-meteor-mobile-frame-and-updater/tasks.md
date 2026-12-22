# Tasks

- [x] 1. Update `web/src/app/ShellChannelHost.tsx` so Meteor builds bypass classic `ot:list-ready` wait and automatically emit `frame-setting: { on: false }` once when a mobile/tablet shell reports `setting`, `hosted`, or `sidebar` active.
- [x] 2. Add unit tests in `web/src/app/ShellChannelHost.test.tsx` verifying automatic disable, loop prevention, recovery to Meteor presentation, tablet sidebar handling, and unchanged upstream default behavior.
- [x] 3. Refactor `desktop/src-tauri/src/update.rs` and `desktop/src-tauri/src/main.rs` to separate check (`25 s`) and download (`300 s`) timeouts, implement hedged allowlisted GitHub Release mirror fallback without aborting primary early, verify Ed25519 signatures on all sources, classify errors in Chinese, and emit throttled `update-progress` snapshots.
- [x] 4. Update `desktop/ui/{model.js,panel.js,panel.css}` and `desktop/tests/model.test.mjs` to display live Chinese download stage, percentage, MB progress bar, mirror fallback status, and clear failure feedback.
- [x] 5. Run full Rust, desktop JS, web Vitest, typecheck, lint, OpenSpec validation, bundle budget, and Go tests, then publish and verify Meteor 2.3.3.
