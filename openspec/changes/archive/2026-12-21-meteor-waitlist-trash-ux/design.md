# Design: Meteor Waitlist, Multi-Select Trash, Navigation & Layout Consistency

## Decisions

### D1. Additive `task.wait_group` and synced custom categories
- Store waiting category ID in additive non-content op-log field `task.wait_group` (`kString`, default `""`) so personal classification labels (`task.labels`) and task priorities (`1..4`) remain completely untouched and orthogonal.
- Four immutable built-in category IDs:
  - `urgent_important`: 紧急且重要 (深红)
  - `not_urgent_important`: 不紧急但重要 (橙色)
  - `urgent_not_important`: 紧急但不重要 (紫色)
  - `not_urgent_not_important`: 不紧急且不重要 (绿色 — default for any undated task with empty or deleted `wait_group`)
- User-defined custom categories (`id`, `name`, `color`, capped at 12) sync via `user_prefs.meteor_prefs.waitCategories`. Deleting a custom category falls affected tasks back cleanly to `not_urgent_not_important` on read without rewriting history.

### D2. Unified Waitlist (`待安排`) membership & two-way scheduling
- A task belongs to Waitlist when `!task.completed_at && !task.deleted_at && !task.due` (open, unscheduled), regardless of whether it belongs to a project (tasks belonging to a project display a `来自：项目名` badge).
- Scheduling a task from Waitlist (`安排日程`) sets `due` (moving it to Calendar/Today); moving a scheduled task back to Waitlist (`移回待安排`) opens a category picker, sets `due: null`, `start: null`, `wait_group: chosenId`, and preserves labels, notes, subtasks, and project membership.

### D3. Optional personal-project capture matching (privacy-preserving)
- Capture passes ONLY personal non-shared, non-archived, non-reusable project names in `personalProjects` (never shared projects, preserving R05 privacy boundary).
- AI and local capture never force a project; they only suggest `targetProject` when the input clearly refers to one of `personalProjects`. The capture review card lets the user switch to any writable project or clear back to "不归入项目" before saving.

### D4. Entry-chunk budget discipline (`<= 365 KB` gzip)
- All new screens (`WaitlistView`, `MeteorTrashView`), dialogs (`ConfirmDeleteDialog`, `MoveToWaitlistDialog`), and Chinese copy modules are strictly lazy-loaded.
- `PageHeader` back navigation uses a tiny React context (`MeteorBackContext`) populated by `Shell.tsx` from route history + parent route fallback, giving desktop and phone sub-pages consistent `← 返回` navigation with minimal entry overhead.
- Completion-circle right placement in `TaskRow`, `PhoneRow`, `Subtasks`, `TaskHead`, and `PhoneTaskView` is guarded by `isMeteorStableBuild()`, preserving upstream non-Meteor tests untouched.

### D5. Trash privacy, source attribution & batch actions
- `MeteorTrashView` filters out shared-project deleted tasks/notes where `canEditTasks(roleOf(projectId, memberships))` is false (hiding them from read-only viewers) and separates `全部 / 个人 / 共享项目`.
- Tasks without a project show source `来自：日程`; project tasks show `来自：<项目名>`.
- Multi-select checkboxes on the left support batch `restore` (`restoreTask`/`restoreProject`/`mutate('note')`) and batch permanent `purgeItems` (filtering out whole shared projects unless `canDeleteProject(role)` is true, with clear irreversible confirmation).
