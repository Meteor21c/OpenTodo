## 1. Schema, Preferences & Capture Logic

- [x] 1.1 Add additive op-log field `task.wait_group` in `internal/sync/ops.go` and regenerate `opSchema.ts`, `schema_fixture.json`, `docs/openapi.json`, `openapi.json.gz`, and `v1_surface.json`.
- [x] 1.2 Extend `meteorPrefs.ts` with synced `waitCategories` and create `web/src/lib/meteorWaitlist.ts` (4 Eisenhower quadrants, default `not_urgent_not_important`, custom category helpers, Waitlist filtering, and `moveTaskToWaitlist` / `scheduleWaitlistTask`).
- [x] 1.3 Extend `internal/httpapi/meteor.go`, `web/src/meteor/parse.ts`, and `web/src/lib/meteorCapture.ts` to support optional personal-project matching (`personalProjects` -> `targetProject`, never shared projects) and undated `waitGroup` prediction/defaulting (`not_urgent_not_important`).

## 2. Layout Consistency, Back Navigation, Scoped Footer & Sidebar Pins

- [x] 2.1 Move task completion checkboxes to the trailing right side in Meteor builds across `TaskRow`, `PhoneRow`, `Subtasks`, `TaskHead`, and `PhoneTaskView`, keeping the left edge for multi-select checkboxes and collapse chevrons.
- [x] 2.2 Add `MeteorBackContext` in `PageHeader.tsx` fed from `Shell.tsx` route history + parent fallback so every secondary screen on desktop and phone displays `← 返回`, and suppress `Open Loops` method chrome in Meteor mode.
- [x] 2.3 Switch `Footer.tsx` bottom capture input to a strict route whitelist (Today, Calendar, Lists hub, Waitlist, Upcoming, writable Project, single Label, Collaboration hub/Assigned).
- [x] 2.4 Render the synced「已固定」(`Favourites`) group in `DesktopNav.tsx` for pinned projects/labels/notes, hide retired Custom Views / Filter toolbox entries, and update project empty/archive copy & post-delete redirect.

## 3. Lists 4-Card Hub, Waitlist, Delete Confirm & Multi-Select Trash

- [x] 3.1 Redesign `Hub.tsx` Lists header into 4 top cards (`近期安排`, `待安排`, `已完成`, `回收站`), remove「更多清单」, and mount lazy-loaded `WaitlistView` (`inbox`) and `MeteorTrashView` (`trash`) from `Shell.tsx`.
- [x] 3.2 Build lazy-loaded `WaitlistView.tsx` (one-line explanation, 4 Eisenhower quadrant pills + custom categories, inline search/filter bar, per-row category switch, `安排日程`, confirmed delete, right-side completion, multi-select batch bar) and add `移回待安排` + confirmed delete across `Day.tsx`, `CaptureCards.tsx`, `MeteorCapture.tsx`, `RowActionCluster.tsx`, and `TaskActionsMenu.tsx`.
- [x] 3.3 Build lazy-loaded `MeteorTrashView.tsx` with `全部 / 个人 / 共享项目` tabs, editor-only visibility for shared-project trash, `来自：日程` / `来自：xx 项目` source labels, 30-day remaining countdown grouped by date, and multi-select batch restore & permanent delete.

## 4. Verification, Archive & Branch Push (No Production Release)

- [x] 4.1 Add unit and UI tests for `meteorWaitlist`, optional personal-project capture, sidebar pinning, global back navigation, right-side completion placement, WaitlistView, and MeteorTrashView.
- [x] 4.2 Run full quality gates (`make docs`, `make docs-check`, `make openspec-validate`, `make i18n-check`, `make ui-lint`, `typecheck`, `lint`, `bundle-budget`, Vitest, Go tests) and Playwright visual inspection (desktop 1280 & phone 390, light & dark).
- [x] 4.3 Archive OpenSpec, add changelog fragment, commit cleanly on `meteor/main`, and push branch only (without bumping `release.json` or triggering production release).
