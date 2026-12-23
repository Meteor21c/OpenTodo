## 1. Shared Chinese Recurrence Utilities & OpenSpec
- [x] 1.1 Create `web/src/lib/meteorRecurrence.ts` for Chinese formatting, structured editing, local Chinese recurrence parsing, and batch week-span / odd-even week alignment.

## 2. Backend Multimodal Capture, Recurrence Sanitization & Calendar Agent
- [x] 2.1 Extend `internal/httpapi/meteor.go` to accept `images` (`assistant.CheckImages`), send OpenAI `image_url` blocks, map vision refusals to `422 images_unsupported`, raise parse cap to 60, and sanitize `recurrence` / `weekParity`.
- [x] 2.2 Extend `internal/httpapi/meteor_calendar_agent.go` to accept `images`, include task `recurrence` in context (up to 80 tasks), support `set_recurrence` and `set_reminder` ops, and allow recurring `creates` up to 60 items.

## 3. Frontend Image Upload, Batch Timetable Review & Relative Repeating Reminders
- [x] 3.1 Add photo attach/paste/drop UI and `images_unsupported` switch-model banner to `MeteorCapture` / `CaptureCards` and `CalendarAgentBar`.
- [x] 3.2 Wire `recurrence` & `weekParity` through `parse.ts`, `meteorCapture.ts`, `CaptureCards.tsx`, `DraftReminderBar.tsx`, `MeteorTaskScheduleCard.tsx`, `MeteorTaskReminderCard.tsx`, and `meteorTaskDraft.ts`, using `kind: 'relative'` reminders whenever `recurrence` is set.

## 4. Calendar/Today Projection & Agent Batch Recurrence Execution
- [x] 4.1 Project future occurrences via `occurrencesInRange` in `MeteorCalendarView.tsx` and `meteorAgenda.ts` / `Day.tsx`, including projected series in Calendar day/marquee selection.
- [x] 4.2 Implement `set_recurrence` and `set_reminder` preview, local fallback, execution, and reminder-aware rollback in `meteorCalendarAgent.ts` and `CalendarAgentBar.tsx`.

## 5. Verification
- [x] 5.1 Add Go & Vitest unit/UI tests, pass full lint/typecheck/openspec/bundle-budget checks, and verify desktop + mobile light/dark Playwright renders.
