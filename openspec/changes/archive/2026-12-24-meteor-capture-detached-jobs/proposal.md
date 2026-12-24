# Proposal: Detached Background AI Capture Jobs & Cross-Page Persistence

## Why
1. Synchronous blocking `POST /api/meteor/parse` and `POST /api/meteor/calendar-agent` hold a silent HTTP/2 connection with zero response bytes for 15–60 seconds while upstream vision/reasoning models run. Mobile cellular NAT/cross-border links and iOS backgrounding frequently reset silent long requests after 10–37 seconds, causing `context.Canceled` on OpenTodo and HTTP 499 + wasted upstream billing on Meteor API while displaying a misleading "check model vision support" error.
2. Switching views inside Meteor Todo (e.g., Today → Collaboration or leaving Calendar) unmounts `<MeteorCapture>` / `<CalendarAgentBar>` and calls `controller.abort()`, forcing users to resend repeatedly.
3. The Go HTTP server's default 60-second `WriteTimeout` was not lifted for AI capture / calendar agent routes, truncating valid responses taking longer than 60 seconds.

## What Changes
- Lift `WriteDeadline` to 125 seconds on synchronous `POST /api/meteor/parse` and `POST /api/meteor/calendar-agent`.
- Add detached in-memory background job endpoints:
  - `POST /api/meteor/parse/jobs`, `GET /api/meteor/parse/jobs/{id}`, `DELETE /api/meteor/parse/jobs/{id}`
  - `POST /api/meteor/calendar-agent/jobs`, `GET /api/meteor/calendar-agent/jobs/{id}`, `DELETE /api/meteor/calendar-agent/jobs/{id}`
  - Jobs run detached from the upload HTTP request context (bounded by 125s timeout & server shutdown), isolate access strictly per authenticated user and AI connection, drop input images from memory immediately after model completion, and expire from memory after 10 minutes without writing to disk.
- Update frontend `parseCapture` and `planCalendarAgentRequest` to submit via `/jobs` and poll with short transient-network retry and visibility/online wakeups (falling back seamlessly to synchronous routes on 404/405).
- Lift in-flight capture and calendar-agent jobs into module-level reactive stores (`captureRunner.ts` / `calendarAgentRunner.ts`) with `sessionStorage` job-ID recovery (skipped for encrypted accounts) so navigating across pages never cancels work, plus a compact cross-page floating status pill (`CaptureJobPill`) that displays live progress, reconnect status, explicit stop, and one-tap completion review.
- Distinguish real `422 images_unsupported` from network interruption, timeout, and upstream failures in user-facing Chinese error copy.
