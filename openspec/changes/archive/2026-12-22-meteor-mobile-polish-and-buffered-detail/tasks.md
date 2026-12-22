## 1. Visual, Responsive & Touch Polish

- [x] 1.1 Reset nested `[data-page-header]` chrome inside `.mt-cal-toolbar`, switch `MeteorCalendarView` to compact colored-dot cells (with bottom day agenda card) when `panelOpen` or grid width `< 680 px`, and compact `SelectionSummaryBar` on phones (`< 768 px`) to a single-line bar without quick-action chip rows.
- [x] 1.2 Replace `<img src={dawn}>` in `Masthead.tsx` with inline `DawnArt.tsx` bound to `.meteor-ui` `light-dark()` sky/plain variables, sync `[data-status-bar-backdrop]` + native `setSystemBars` with Meteor's sky/header palette, and prevent downward top rubber-band overscroll black gaps on mobile.
- [x] 1.3 Fix coarse-pointer oval button stretching across Meteor UI (`min-height: 0` reset + `1:1` circular button geometry) and disable mobile pinch-zoom by default in Meteor builds (`touchZoom.ts` + iOS gesture guard).
- [x] 1.4 Add zero-dependency Meteor startup & auto-update loading progress bar (`index.html` boot indicator, `App.tsx` cold-start progress, and `ReleaseNotice.tsx` update reload progress bar).

## 2. Buffered Task Detail Editing, Explicit Save & Reminder Quick Setup

- [x] 2.1 Refactor `MeteorTaskDetail`, `MeteorTaskScheduleCard`, `MeteorTaskReminderCard`, and `MeteorTaskLocationCard` to buffer edits in a local draft and commit atomically only when the top-right `保存` button (or `⌘S` / `Ctrl+S`) is triggered, discarding unsaved changes on close/back.
- [x] 2.2 Add `ReminderHealthCard` in `清单` (`Hub.tsx`) plus direct profile-menu shortcut (`DesktopNav.tsx` / `StatusCards.tsx`), passively detecting device notification & urgent-alarm status, explaining consequences when off, and offering one-tap enable + inline switches.

## 3. Verification

- [x] 3.1 Update and add Vitest unit/UI tests (`meteorTaskDetail.ui.test.tsx`, `touchZoom.test.tsx`, `meteorReminders.ui.test.tsx`), run `typecheck`, `lint`, `knip`, `openspec-validate`, `ui-lint`, `i18n-check`, `bundle-budget`, and verify `1280×860` desktop & `390×844` touch-phone light/dark Playwright screenshots.
