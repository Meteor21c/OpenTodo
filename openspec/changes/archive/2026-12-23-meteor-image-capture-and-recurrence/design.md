# Design: Meteor Multimodal Image Capture, Recurring Schedules, and Calendar Agent Batch Recurrence

## Decisions

1. **Reuse `internal/assistant.CheckImages` and `web/src/lib/assistantImages.ts`**:
   - Images are resized/re-encoded to JPEG on the device (max 4 photos, max 3.75 MB each), sent inline only for that parse/agent request, validated via magic bytes in Go, and never written to disk, SQLite, or logs.
   - Upstream 400/415/422 responses naming image/vision/multimodal/content-array rejection map to `422 images_unsupported`; the frontend keeps the user's draft text and attached thumbnails intact and links straight to Meteor AI model settings.
2. **Represent timetables as canonical repeating series (one row per recurring slot)**:
   - Every recurring slot uses OpenTodo's native `recurrence` grammar (`every monday`, `every 2 weeks on wednesday until 2026-11-01`, etc.), avoiding hundreds of duplicate rows.
   - Odd vs even week parity is encoded naturally by the first `due.date` falling in Week 1 vs Week 2 paired with `every 2 weeks on <weekday>` and a shared `until YYYY-MM-DD` calculated from `startMonday + weeks * 7 - 1`.
3. **Relative reminders for repeating tasks vs absolute reminders for one-off tasks**:
   - One-off tasks preserve existing `kind: 'absolute'` reminders.
   - Tasks with a non-empty `recurrence` store `kind: 'relative'` (`offset_minutes <= 0`, `urgent`, `only_device`) in both capture review and Task Detail so reminders automatically carry forward to every occurrence.
4. **Read-only occurrence projection in Meteor Calendar & Today**:
   - `MeteorCalendarView` and `meteorAgenda` project future dates from `occurrencesInRange` with a subtle `↻` indicator; selecting a day or marquee box containing a projected occurrence resolves to its underlying series task ID (deduplicated) so the user can batch-edit series recurrence/reminders directly from any week in the calendar.
5. **Calendar Agent `set_recurrence` & `set_reminder` with rollback**:
   - Both operations are previewed in the structured workflow confirmation card with before/after Chinese summaries, executed atomically against editable tasks, and fully restorable via the existing short-window single-step rollback (extended with reminder snapshots).
