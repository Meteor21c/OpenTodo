# Tasks

- [x] Add OpenSpec artifacts and validate with `make openspec-validate`.
- [x] Upgrade `internal/httpapi/meteor.go` and `meteor_oauth.go` with tolerant extraction, 1-round silent self-repair, multi-round refinement fields, `max_tokens: 8192` for images, aligned timeouts, and Go tests.
- [x] Update `web/src/lib/meteorMatch.ts` to require clock times within 30 minutes for duplicates, default duplicates to `create`, and update `meteorMatch.holdout.test.ts`.
- [x] Keep memory photos across review and 「编辑原文」 in `MeteorCapture.tsx` and `CalendarAgentBar.tsx`, and add a `preparing` lock to `useMeteorPhotos`.
- [x] Implement multi-round refinement panel, multi-column round comparison, duplicate batch toggle bar, and round adoption confirmation in `CaptureCards.tsx`, `CaptureRoundPanel.tsx`, `MeteorCapture.tsx`, `parse.ts`, and styles.
- [x] Polish all-day time button in `MeteorTaskScheduleCard.tsx`, Meteor API Assistant settings copy/cap in `AssistantSettings.tsx` + `SettingsView.tsx` + `zh.json`, and mobile sticky `PhoneHeader`/`PhonePageHeader` overlap.
- [x] Run Go tests, Vitest, typecheck, eslint, knip, bundle-budget, openspec-validate, and Playwright visual verification on desktop and mobile.
