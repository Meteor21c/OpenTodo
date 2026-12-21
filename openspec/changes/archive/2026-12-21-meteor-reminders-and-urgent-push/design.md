## Context

- Reminders in OpenTodo are personal-scope entities (`reminder`) synced via the field-level op log (`internal/sync/ops.go`) and delivered by client-side scheduling (`shellPublish.ts` for native shells and Meteor desktop, `reminderWatcher.ts` for in-app toasts).
- Meteor already stores synced, encrypted-when-E2EE personal preferences in `user_prefs.meteor_prefs` (`web/src/lib/meteorPrefs.ts`).
- Meteor's entry bundle gzip budget is tight (`365 KB`); all new dialogs, tutorials, device settings cards and sync prompts must live in lazy-loaded chunks.

## Decisions

### D1. Additive op-log fields and synced device directory
- Add `reminder.only_device` (`kString`, default `""`, non-content): when non-empty, only the client whose `getDeviceId()` matches `only_device` fires or schedules that reminder.
- Add `task.urgent_push` (`kString`, default `""`, non-content): compact JSON `{"id":"<uuid>","by":"<userId>","at":<ms>}` in the task's sharing scope. Stripped on cross-scope copies (`copyTask`/`moveTask`) like `schedule_link`.
- Store the personal device registry inside `user_prefs.meteor_prefs.devices` (capped at 12 most recently active devices), recording `{ id, platform, name, customName?, acceptUrgent, appVersion, lastSyncedAt }`.

### D2. Default-off per-device urgent alarm opt-in without breaking upstream tests
- Every Meteor client starts with `acceptUrgent: false` on that device (`meteor:acceptUrgent` meta + mirrored `meteor_prefs.devices[deviceId]`).
- Pure web browsers cannot opt into system urgent alarms (`platform === 'web'`).
- When a user chooses `仅在本客户端提醒` for an urgent alarm on a supported device that has `acceptUrgent: false`, saving automatically enables `acceptUrgent` on this device.
- When `VITE_METEOR_STABLE === '1'` or `meteor:acceptUrgent` is explicitly set in local meta, `shellPublish.ts` and `reminderWatcher.ts` filter out `urgent: true` reminders on devices where `acceptUrgent` is false (unless `only_device` matches this device). Ordinary reminders (`urgent !== true`) continue to fire on all eligible devices unless `only_device` names another device.

### D3. Explicit absolute time in Meteor capture review
- `CaptureTask` gains optional `reminderAt?: string` (`YYYY-MM-DDTHH:mm`), `reminderScope?: 'device' | 'sync'`, and `collabUrgentPush?: boolean`.
- AI and local parsing continue to produce `reminderMinutes` and `urgent`; the review card displays the resolved absolute date and clock time and lets the user toggle or edit date/time directly without relative minute offsets.
- Manually enabling a reminder on an undated task defaults `reminderAt` to `now + 1 hour` in the viewer's time zone and saves an `absolute` reminder without forcing a task due date.

### D4. First-time explanation modal and platform permission tutorial
- Shown at most once per device and per mode (`normal` / `urgent`), dismissed per `REMINDER_GUIDE_VERSION` (currently `1`) rather than every app release. No artificial delay on the permanent dismiss button.
- Desktop Tauri adds a hard-coded `"notification-settings"` event in `main.rs`/`navigation.rs` opening macOS `x-apple.systempreferences:com.apple.preference.notifications` or Windows `ms-settings:notifications`. Where a platform cannot deep-link (iOS official App Store shell, OEM Android background whitelists, web browsers), the modal opens an in-app step-by-step tutorial tailored to the detected OS.

### D5. Collaborative shared-project urgent push (closing D02)
- Editors of a shared project pick `普通通知（默认）` or `紧急推送` on creation or in task detail with no extra push-time field.
- Turning on `紧急推送` (on create or switching normal → urgent) writes a fresh `urgent_push.id`; turning it back to normal writes `""` without touching any collaborator's personal reminders.
- Other members opening the app see a grouped multi-select dialog per shared project to add chosen items as personal `urgent: true` absolute reminders (defaulting to task `due`, `09:00` for all-day, or editable `now + 1 hour` for undated tasks), defer for this session, or permanently ignore those push IDs on this device.
