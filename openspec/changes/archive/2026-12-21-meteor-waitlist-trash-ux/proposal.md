# Change: Meteor Waitlist, Multi-Select Trash, Navigation & Layout Consistency

## Why

Real-world use of Meteor 2.2.2 exposed six connected UX gaps across desktop and mobile:
1. Task completion circles appear on the right on Today, but on the left in calendar day agendas, project lists, label lists, filters, and subtasks—overlapping the left multi-select slot and causing accidental completions.
2. The bottom natural-language capture bar renders on ~20 unrelated screens (Locations, Stats, Settings sub-pages, Completed, Trash, Projects management, etc.) where scheduling makes no sense and obscures content.
3. Secondary screens opened from Lists, Collaboration, or More Tools lack a clear back button in the desktop app, and legacy `Open Loops` English method chrome leaks into Inbox headers.
4. Pinning a project/label/note to the sidebar writes `user_prefs.favourites` but Meteor's desktop sidebar never renders a Pinned group; meanwhile AI/local capture only classifies labels and never suggests matching personal projects.
5. Upstream GTD concepts ("Inbox", "Anytime", "Someday", "Process Inbox", "Custom views", "Filter") fragment undated tasks and clutter Lists; users want one unified **待安排 (Waitlist)** organized by four color-coded Eisenhower quadrants (defaulting undated items to green "不紧急且不重要") plus custom categories, inline search/filtering, and two-way scheduling between Calendar/Today and Waitlist, while hiding unused "Custom views".
6. Deleting a task is buried or missing confirmation across task management screens, and Trash lacks personal-vs-shared-project grouping, clear source labels ("来自：日程" / "来自：xx 项目"), editor-only visibility for shared projects, and multi-select batch restore/permanent delete.

## What Changes

- **Schema & Preferences**:
  - Add additive non-content op-log field `task.wait_group` (`string`, default `""`) in `internal/sync/ops.go` (stripped on cross-scope copies? No—preserved within scope, ignored safely by older clients; validated/synced across devices) and regenerate schema/OpenAPI snapshots.
  - Extend `user_prefs.meteor_prefs` with synced `waitCategories` (user-defined waiting categories with id, name, color).
  - Extend `/api/v1/meteor/capture` and `parse.ts` with optional `personalProjects` (strictly non-shared personal projects, never forced) and optional AI `waitGroup` prediction for undated tasks (defaulting to `not_urgent_not_important`).
- **Unified Right-Side Completion & Scoped Capture Bar**:
  - In Meteor builds (`isMeteorStableBuild()`), move task completion circles to the trailing right edge across `TaskRow`, `PhoneRow`, `Subtasks`, `TaskHead`, and `PhoneTaskView`, keeping the leading edge for multi-select checkboxes and hierarchy fold chevrons.
  - Switch `Footer.tsx` bottom capture input to a strict route whitelist (Today, Calendar views, Lists hub, Waitlist, Upcoming, writable single Project, single Label, Collaboration hub/Assigned).
- **Global Secondary Back Navigation & Sidebar Pinning**:
  - Provide a route-aware `MeteorBackContext` in `PageHeader.tsx` fed from `Shell.tsx` so every secondary/nested route on desktop and phone gets a consistent `← 返回` button; hide `Open Loops` method links in Meteor builds.
  - Render a synced「已固定」(`Favourites`) group in `DesktopNav.tsx` for pinned projects, labels, and notes with click-to-open and unpin controls, and fix legacy sidebar wording in project empty/archive copy.
- **Lists 4-Card Hub, Unified Waitlist (待安排), & Multi-Select Trash (回收站)**:
  - Redesign `Hub.tsx` Lists top shortcuts into 4 cards (`近期安排`, `待安排`, `已完成`, `回收站`), remove the cluttered「更多清单」grid, and hide「自定义视图」and standalone「筛选」from Meteor navigation.
  - Build lazy-loaded `WaitlistView.tsx` (for `route.view === 'inbox'` in Meteor mode) with one-line explanation, 4 Eisenhower quadrant filters (深红/橙/紫/绿) + custom category management, inline search & multi-filter bar, per-row category switch, `安排日程`, confirmed delete, right-side completion, and multi-select batch actions; add bidirectional `移回待安排` action on Today, list rows, and task detail.
  - Add confirmed delete controls across Today, list rows, Waitlist, and task detail, and build lazy-loaded `MeteorTrashView.tsx` (for `route.view === 'trash'` in Meteor mode) with `全部 / 个人 / 共享项目` tabs, editor-only visibility for shared-project trash, source labels (`来自：日程` / `来自：xx 项目`), 30-day countdown grouped by deletion date, and multi-select batch restore & permanent delete.

## Impact

- Affected specs: `meteor-workspace`.
- Affected code: `internal/sync/ops.go`, `internal/httpapi/meteor.go`, generated schema/OpenAPI snapshots, `web/src/lib/{meteorPrefs,meteorWaitlist,meteorCapture}.ts`, `web/src/meteor/parse.ts`, `web/src/ui/patterns/PageHeader.tsx`, `web/src/app/{Shell,TaskRow,MeteorCapture,task-detail/*,task-list/*,menus/useProjectMenu}.tsx`, `web/src/phone/{components/PhoneRow,screens/PhoneTaskView}.tsx`, and lazy-loaded `web/src/app/meteor/{WaitlistView,MeteorTrashView,WaitCategoryDialog,ConfirmDeleteDialog,Hub,Day,DesktopNav,Footer,CaptureCards,DraftReminderBar,meteor.css,desktop.css}`.
- Compatibility: purely additive op-log field `task.wait_group` and `user_prefs.meteor_prefs.waitCategories`; existing tasks without `wait_group` gracefully default to green `not_urgent_not_important`; zero database migrations; upstream non-Meteor tests stay green.
