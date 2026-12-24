# Design: Detached Background AI Capture Jobs & Cross-Page Persistence

## D1. Server-Side Detached Job Store (`internal/httpapi/meteor_jobs.go`)
- Maintain a bounded, mutex-protected in-memory `meteorJobStore` attached to `Server` (max 512 entries total, at most 1 running job and 4 recent finished jobs per user, 10-minute TTL after completion).
- Each job tracks: `id` (256-bit base64url random), `uid`, `kind` (`parse` | `calendar_agent`), `connectionID`, `status` (`running` | `done` | `error` | `canceled`), `result` (sanitized drafts or agent response), `err` (`code` + `message` + HTTP-equivalent status), timestamps (`s.now()`), and a `cancel` func.
- `POST /api/meteor/parse/jobs` and `POST /api/meteor/calendar-agent/jobs` perform identical auth, session/app-token, encryption, consent, connection-match, payload validation, concurrency slot acquisition, and rate limiting as their synchronous counterparts, then spawn a tracked background goroutine (`s.background`) with a 125-second timeout context detached from `r.Context()`.
- Input images exist only as local variables inside the goroutine during the upstream model call and are never stored on the job record or written to disk.
- `GET .../jobs/{id}` verifies `job.uid == uid`; if the personal Meteor connection ID changed since job creation, returns an error status (`provider_changed`) rather than leaking stale results.
- `DELETE .../jobs/{id}` verifies `job.uid == uid`, invokes `cancel()`, and marks the job canceled so the upstream model request stops promptly.
- Both `/api/meteor/parse` and `/api/meteor/calendar-agent` prefixes are denied on demo sandboxes in `internal/httpapi/demo.go`.

## D2. Frontend Short-Polling Client & Error Precision
- `submitAndPollMeteorJob` submits to `/jobs` with a 25s upload timeout; on `202` with `jobId`, notifies the caller of `jobId` and polls `GET .../jobs/{id}` every 1.2s (12s per-poll timeout, immediate re-poll on `visibilitychange === 'visible'` and `online`).
- Transient `NetworkError` / `RequestTimeoutError` on a single `GET` poll switches UI phase to `reconnecting` and retries with bounded backoff up to the 130s overall budget instead of failing immediately.
- If `/jobs` returns `404` or `405` (older server during rolling upgrade or legacy test mocks), transparently falls back to the synchronous endpoint.
- Only HTTP `422` (`images_unsupported`) shows the "selected model does not support image recognition" notice; timeout and network errors show accurate Chinese explanations.

## D3. Cross-Page Global Runner & Floating Progress Pill
- `captureRunner` and `calendarAgentRunner` own active request lifecycles outside React component trees. Unmounting `<MeteorCapture>` (e.g. Today → Collaboration) or `<CalendarAgentBar>` (leaving Calendar) never aborts the in-flight server job.
- Active job metadata (`jobId`, `draftKey`, `mode`, `text`, `startedAt`, `originView`) is mirrored to `sessionStorage` for non-encrypted accounts so even a tab reload resumes polling the server job without re-billing the upstream model.
- `Footer.tsx` renders `<CaptureJobPill />` whenever a background capture or calendar-agent job is running, reconnecting, ready, or errored while its host bar/sheet is not currently visible, letting the user stop it explicitly or jump straight into the review/result with one tap.
