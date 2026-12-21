## 1. Schema and Core Logic

- [x] 1.1 Add additive op-log fields `reminder.only_device` and `task.urgent_push` in `internal/sync/ops.go`, regenerate `opSchema.ts`, `contentfields.go`, `schema_fixture.json` and API surface snapshots, and strip `urgent_push` on cross-scope task copies.
- [x] 1.2 Extend `meteorPrefs.ts` with synced `devices` registry and add `web/src/lib/meteorReminders.ts` (platform detection, default `now + 1h` time, `acceptUrgent` default-off state, `seenUrgent` arrival tracking, `urgent_push` parsing/filtering and `REMINDER_GUIDE_VERSION` state).
- [x] 1.3 Enforce `only_device` and per-device `acceptUrgent` filtering in `shellPublish.ts` and `reminderWatcher.ts`, and support absolute capture reminders, `only_device` and `collabUrgentPush` in `parse.ts` and `meteorCapture.ts`.

## 2. UI, Tutorials, Settings and Tauri

- [x] 2.1 Add inline absolute-time reminder controls, delivery scope selector, synced-receiver status/fallback and shared-project notification mode switch in `CaptureCards.tsx` and `MeteorCapture.tsx`.
- [x] 2.2 Build lazy-loaded `ReminderGuideModal.tsx` (mode explanation + multi-platform self-service permission tutorial), `ReminderDeviceSection.tsx` (device naming + `acceptUrgent` switch + device list in Settings → Notifications), `CollabUrgentToggle.tsx` (shared task detail toggle) and `ReminderSyncHost.tsx` (arrival notice + collaborative urgent push multi-select prompt).
- [x] 2.3 Add hard-coded OS notification settings opener (`notification-settings`) in Tauri desktop `navigation.rs` and `main.rs` with Rust unit tests and graceful fallback on older clients.

## 3. Verification and Docs

- [x] 3.1 Add unit and UI tests covering absolute capture reminders, `only_device`, `acceptUrgent` default-off filtering, device registry renaming, mode guide versioning, collaborative urgent push toggle/prompt and Tauri opener validation.
- [x] 3.2 Run full quality gates (`make check`, `make bundle-budget`, desktop JS/Rust tests, Go tests) and Playwright visual inspection at 1280 and 390 px in light and dark modes.
- [x] 3.3 Archive the OpenSpec change, add changelog fragment and run `make docs` and `make docs-check`.
