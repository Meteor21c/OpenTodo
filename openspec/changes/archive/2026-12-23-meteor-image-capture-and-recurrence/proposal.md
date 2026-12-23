# Proposal: Multimodal Image Capture, Recurring Schedules (Timetables & Odd/Even Weeks), Relative Recurring Reminders, and Calendar Agent Batch Recurrence

## Why

Users want to upload timetable images (or describe recurring schedules with odd/even weeks or fixed week spans) and manage them cleanly without creating hundreds of duplicate one-off task rows:
1. Meteor capture (`/api/meteor/parse`) and Calendar Agent (`/api/meteor/calendar-agent`) only accept plain text JSON and do not support image attachments or clear `images_unsupported` feedback when the selected Meteor API model lacks vision capability.
2. Meteor capture has no `recurrence` field (and caps output at 20 items), so repeating schedules/timetables cannot be created as single recurring series with odd/even biweekly rules or optional end dates.
3. Meteor capture review and Task Detail always persisted `kind: 'absolute'` reminders, which only fire once on repeating tasks instead of carrying over to every occurrence via `kind: 'relative'` offset reminders.
4. Meteor Calendar and Today views only indexed each task's single current `due.date` instead of projecting future occurrences via `occurrencesInRange`, and Calendar Agent lacked batch `set_recurrence` / `set_reminder` workflow actions for post-import adjustments (e.g., changing from open-ended to 8 weeks, switching odd/even week cadence, or updating batch reminders).

## What Changes

- **Multimodal image capture & clean unsupported-model handling**:
  - Allow attaching up to 4 client-compressed images (`assistantImages.ts`) in both Meteor bottom capture and Calendar Agent (button, paste, drag-drop), validated with `assistant.CheckImages` in memory only (never logged or persisted).
  - Forward OpenAI-compatible `image_url` blocks to the user's Meteor API model; detect provider vision refusals (`400`/`415`/`422`) and return HTTP `422` (`images_unsupported`) so the UI preserves the user's text + photos and shows a Chinese banner with a direct button to switch models.
  - Raise single-parse extraction cap to 60 items so a full weekly timetable fits in one review batch while still storing only one task row per recurring class slot.
- **Canonical recurrence extraction, batch timetable controls & Chinese Task Detail editor**:
  - Add sanitized `recurrence` and optional `weekParity` (`all | odd | even`) fields to Meteor capture and Calendar Agent create payloads (validated via `internal/recurrence`).
  - Add a batch recurrence & reminder toolbar in capture review (adjust Week 1 Monday anchor preserving odd/even phase, toggle open-ended vs N-week `until` date vs custom end date, and batch-apply relative reminders).
  - Upgrade `MeteorTaskScheduleCard` to edit daily, weekday, weekly (multi-weekday), biweekly (odd/even), monthly, yearly rules plus open-ended / end-date / N-times bounds entirely in Chinese.
- **Relative offset reminders for repeating tasks**:
  - Save repeating tasks' reminders as `kind: 'relative'` (`offset_minutes`, preserving `urgent` and `only_device`) in both capture review and Task Detail so reminders fire on every recurring occurrence.
- **Projected recurring occurrences in Meteor Calendar & Today**:
  - Project future occurrences via `occurrencesInRange` in `MeteorCalendarView` (month grid, year overview, day agenda, and day/marquee selection) and `meteorAgenda` (future day strip and upcoming 7 days) without creating duplicate task rows.
- **Calendar Agent batch recurrence & reminder workflows**:
  - Expand Calendar Agent task context pool to 80 items with each task's canonical `recurrence`, add `set_recurrence` and `set_reminder` workflow ops (AI + offline local fallback), and snapshot both task fields and reminders for single-step short-window rollback.

## Impact

- Backend (`internal/httpapi/{meteor.go,meteor_calendar_agent.go}`) and web frontend (`web/src/lib/`, `web/src/app/meteor/`, `web/src/meteor/`); zero database schema migrations and zero `OpenTodo/desktop/` changes.
