# Tasks: Detached Background AI Capture Jobs & Cross-Page Persistence

- [x] 1. Add Go detached job store and `/api/meteor/parse/jobs` + `/api/meteor/calendar-agent/jobs` endpoints, lift 125s `WriteDeadline` on synchronous routes, update `demo.go` prefix rules, and add unit tests.
- [x] 2. Update `web/src/meteor/parse.ts` and `web/src/lib/meteorCalendarAgent.ts` with resilient `/jobs` submit/poll, transient network recovery, explicit `DELETE` cancel, legacy sync fallback, and accurate Chinese error messages.
- [x] 3. Add module-level `captureRunner.ts` and `calendarAgentRunner.ts` stores with non-encrypted `sessionStorage` job-ID recovery, integrate into `MeteorCapture.tsx`, `CalendarAgentBar.tsx`, and `Footer.tsx`, and render cross-page `CaptureJobPill`.
- [x] 4. Add frontend UI tests covering async polling recovery, cross-page persistence (Today → Collaboration / Lists / Calendar), explicit cancellation, floating pill actions, and accurate error distinction.
- [x] 5. Run Go tests, Vitest, typecheck, lint, knip, OpenSpec/docs/ui/i18n/bundle checks, and isolated Playwright visual verification.
