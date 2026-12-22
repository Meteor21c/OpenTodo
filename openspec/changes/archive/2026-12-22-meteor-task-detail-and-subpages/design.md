# Design: Meteor Task Detail Drawer, Single-Level Navigation, Phone Calendar & Subpage Shell

## D1. Guarding Meteor Overrides Without Breaking Upstream Tests

Upstream Vitest suites (`taskPagePanel.test.tsx`, `taskDetail.test.tsx`, `facets.test.tsx`, `methodViews.test.tsx`, `viewsAndDisplay.test.tsx`) run with `VITE_METEOR_STABLE` unset. Gating the Meteor task detail replacement (`PanelHost.tsx`, `TaskPage.tsx`), desktop default split docking (`Shell.tsx`), `<ViewsCrumb>` suppression, and Meteor empty-state overrides on `isMeteorStableBuild()` ensures all 1,142 upstream test files retain their exact expectations while official Meteor builds (`VITE_METEOR_STABLE=1`) and dedicated Meteor UI tests exercise the full Meteor experience.

## D2. Right-Side Floating Detail Drawer & Full-Width Card Page (`MeteorTaskDetail`)

- **Desktop Docking**: When `isMeteorStableBuild() && meteor && !phoneUi && route.view !== 'task'`, `Shell.tsx` enables `setTaskSplit(true)` so clicking any task in `今天`, `日历`, `清单`, `待安排`, or `协作` docks the task into `PanelHost` (`?task=<id>`) instead of navigating away from the list.
- **Visual Frame**: In `variant="drawer"`, `MeteorTaskDetail` renders a floating right-side rounded sheet (`border-radius: 24px`, `margin: 12px 12px 12px 0`, dawn top radial wash, `--sheet` surface) matching `确认安排`, with header controls for `⤢ 宽屏展开` (`closePanel(); navigate({ view: 'task', id })`), `⋯` task menu, and `✕` (`Esc`) close. In `variant="page"` (`/task/<id>` on desktop or phone `< 768px`), it renders inside `<PageBody width="list">` with `<PageHeader>` (giving phone `<PhonePageHeader>` top bar back navigation automatically) and the same modular Meteor cards.
- **Normal-Flow Compact Comments & Activity**: Rather than pinning a sticky footer with a large empty flex spacer, `MeteorTaskDetail` places a compact Comment composer (`写评论或补充记录…`) and collapsible/filtered activity entries inside a final `.mt-td-card` directly in normal document flow.

## D3. Direct `db.reminders` Mutation in `MeteorTaskReminderCard`

- Reads live personal reminders for `task.id` via `useTaskReminders(task.id)`.
- Primary reminder slot mirrors `DraftReminderBar` 1:1:
  - `[不提醒 | 🔔 普通通知 | ⏰ 紧急闹钟]`
  - `[仅本客户端 | 同步可接收端]` (`only_device` = current `deviceId` vs `''`, persisted via `saveReminderScopePref`).
  - Absolute local civil `YYYY-MM-DD` + `HH:mm` inputs (`parseAbsoluteReminderAt` / `formatAbsoluteReminderAt` in `viewerZone()`), converting any legacy relative reminder to an explicit absolute firing instant when edited.
  - First-time mode explanation (`needsReminderGuide` -> `ReminderGuideModal`) and `[? 说明与权限]` button.
  - Supports `+ 再加一条提醒` for secondary absolute reminders and `延后 10 分钟` (`snoozeReminder`) when a reminder has fired.
  - Embeds `CollabUrgentToggle` at the bottom of the reminder card whenever `task.project_id` belongs to `memberships`.

## D4. Single-Level Parent Back Navigation & Draft Scope Isolation

- `meteorParentBack(route, memberships)` deterministically maps each secondary view to its single parent hub (`{ label: '返回协作', target: { view: 'assigned', overview: true } }` for `assigned`, `waiting`, `feed`, `workspace-activity`, and shared `project`; `{ label: '返回清单', target: { view: 'projects', overview: true } }` for `upcoming`, `inbox`, `views`, `triage`, `completed`, `trash`, `projects`, `labels`, `label`, and personal `project`; `{ label: '返回今天', target: { view: 'today' } }` for `settings`, `help`, `import`, and optional tool views).
- In `Footer.tsx`, collaboration capture (`route.view === 'assigned'`) appends `':collab'` to `scopeKey` and `editor`, keeping personal drafts typed on `今天` strictly isolated from `协作`.

## D5. Phone Calendar Dot Cells & Slim Bottom Compose Bar

- On `!desktop` (`< 768px`), `MonthDayCell` renders a clean compact cell (`min-height: 50px`, soft borderless background) with centered day number and up to 3 colored category dots (`--chip-color`) plus a `+` overflow dot, eliminating clipped 1-letter chips while preserving `.is-day-selected` (solid accent pill + soft tint) and `.is-partial-selected` (dashed accent ring).
- `DayAgendaCard` on phone renders a right-side completion circle (`data-meteor-check-right`) and shows a left-side selection checkbox only when `multiSelectMode` or selection is active (with a compact header `选入日程` toggle).
- Below `48rem`, `.mt-footer` insets horizontal padding (`14px`), slims `.mt-compose` to `min-height: 46px` (`34px` circular buttons), hides `.mt-agent-wrap .mt-entry-hint`, and uses phone-tailored placeholder copy without `"框选"`.
