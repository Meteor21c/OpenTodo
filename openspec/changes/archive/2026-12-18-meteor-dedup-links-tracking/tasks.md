## 1. Schema and OpenSpec

- [x] 1.1 Add additive fields `task.schedule_link`, `task.waiting_for` and `user_prefs.meteor_prefs` in `internal/sync/ops.go`, clear cross-scope schedule links in `web/src/lib/ops.ts`, and regenerate schema/surface/OpenAPI fixtures (`UPDATE_OP_SCHEMA=1 go test ./internal/sync -run TestGeneratedOpSchema`, `go test ./internal/httpapi -run TestV1SurfaceIsAdditive -update`, `UPDATE_OPENAPI=1 go test ./internal/httpapi -run TestOpenAPIDescription`).
- [x] 1.2 Validate OpenSpec (`make openspec-validate`).

## 2. Phase 1: Candidate Retrieval, Relations, Bounded AI Context and Partial Batch Save

- [x] 2.1 Extend `POST /api/meteor/parse` in `internal/httpapi/meteor.go`, `docs/api.md` and `internal/httpapi/meteor_test.go` to validate and pass up to 5 sanitized candidates and return validated relation/link hints.
- [x] 2.2 Implement `web/src/lib/meteorMatch.ts` for local candidate retrieval, Chinese paraphrase/action-stage differentiation, explicit task targeting, within-batch dedup, relation classification and field diffs.
- [x] 2.3 Upgrade `web/src/meteor/parse.ts`, `web/src/lib/meteorReview.ts`, `web/src/lib/meteorCapture.ts`, `web/src/app/MeteorCapture.tsx` and `web/src/app/meteor/CaptureCards.tsx` to support supplementing an existing task, candidate privacy toggle, per-item relation cards, disambiguation, partial batch save, stale-target checks and single-step undo.

## 3. Phase 2: Time Dependencies, Relative Dates and Reschedule Impact Preview

- [x] 3.1 Implement `web/src/lib/meteorLinks.ts` for parsing relative-date phrases, workdays, preconditions (`blocked_by` / `waiting_for`) and fixed deadlines, plus cycle-safe cascading reschedule impact preview and live-row verification.
- [x] 3.2 Add reschedule cascade preview UI (`web/src/app/meteor/ReschedulePreview.tsx`) integrated into capture review updates and Meteor Today reschedule actions, with weekend adjustment prompts, fixed-deadline lock indicators, waiting confirmation toggle and single-step undo.

## 4. Phase 3: Proactive Today Tracking and Editable Preferences

- [x] 4.1 Implement `web/src/lib/meteorPrefs.ts` and `web/src/lib/meteorTracking.ts` for synced personal scheduling preferences, category habit learning, activity-derived deferral counts, change-driven tracking signals and mute signatures.
- [x] 4.2 Integrate compact proactive tracking cards and the editable preferences sheet into `web/src/app/meteor/Day.tsx`, `web/src/app/meteor/StatusCards.tsx`, `web/src/app/meteor/SchedulePrefsSheet.tsx` and `web/src/app/meteor/smartMessages.ts`.

## 5. Verification and Documentation

- [x] 5.1 Add comprehensive unit, UI, Go and independent holdout evaluation tests (`web/src/lib/meteorMatch.holdout.test.ts`, `web/src/lib/meteorLinks.test.ts`, `web/src/lib/meteorTracking.test.ts`, `web/src/app/meteorCapture.ui.test.tsx`, `web/src/meteor/parse.test.ts`, `internal/httpapi/meteor_test.go`).
- [x] 5.2 Run `make web`, `make bundle-budget`, `make docs`, `make check`, and Playwright 1280/390 light/dark layout and interactive checks against a throwaway local binary.
- [x] 5.3 Add changelog fragment and update project handoff docs without triggering production deployment.
