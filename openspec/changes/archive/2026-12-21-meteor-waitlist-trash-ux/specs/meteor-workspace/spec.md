## ADDED Requirements

### Requirement: Right-side completion checkboxes and scoped capture bar in Meteor
In Meteor builds, task completion checkboxes SHALL appear on the trailing right edge across desktop and phone task lists, calendar day agendas, project and label lists, subtasks, and task detail headers, reserving the leading edge for multi-select checkboxes and subtask fold chevrons. The bottom smart capture bar SHALL render only on scheduling-capable routes (Today, Calendar views, Lists hub, Waitlist, Upcoming, writable single Project, single Label, and Collaboration/Assigned) and SHALL stay hidden on unrelated screens (Locations, Statistics, Review, Routines, Habits, Goals, Focus, Notes, Completed, Trash, Projects/Labels management, Settings, and Help).

#### Scenario: Viewing calendar day agenda on phone or task list on desktop
- **WHEN** a user opens the phone month calendar agenda or a project/label task list in Meteor
- **THEN** each task's completion circle renders on the right side of the row while multi-select checkboxes appear on the left

#### Scenario: Opening an unrelated management or tool screen
- **WHEN** a user navigates to Locations, Trash, Completed, Projects management, or Statistics
- **THEN** the bottom smart capture input is hidden while primary navigation remains accessible

### Requirement: Global back navigation and sidebar pinning in Meteor
Every secondary screen outside the four primary Meteor destinations (Today, Calendar, Lists hub, Collaboration hub) SHALL display a clear back button in its page header returning to the prior visited screen or its owning hub, and Meteor headers SHALL not display untranslated `Open Loops` method labels. The Meteor desktop sidebar SHALL render a synced「已固定」section displaying pinned projects, labels, and notes from `user_prefs.favourites` with direct navigation and unpin actions.

#### Scenario: Entering Projects management or a label view and returning
- **WHEN** a user opens Projects management, a project, a label, Waitlist, Completed, or Trash from Lists
- **THEN** the page header renders a back action that returns to the previous page or Lists hub

#### Scenario: Pinning a project to the sidebar
- **WHEN** a user selects "固定到侧边栏" from a project menu
- **THEN** the project appears under「已固定」in the Meteor desktop sidebar with its mark and open task count and can be unpinned directly

### Requirement: Optional personal-project assignment during capture
When the user owns personal non-shared projects, Meteor AI and local capture MAY suggest placing a matching task into a personal project without forcing every task into a project and SHALL never auto-select a shared project. The capture review card SHALL display and allow changing or clearing the task's project before saving.

#### Scenario: Capturing a task matching a personal project versus an unrelated task
- **WHEN** the user has a personal project "论文" and captures "写论文第三章" and "买电池"
- **THEN** capture may suggest project "论文" for the first task while leaving the second task unplaced, and both remain editable on the review card

### Requirement: Unified Waitlist (待安排) with Eisenhower quadrants and Lists 4-card hub
The Meteor Lists hub SHALL present four top cards (`近期安排`, `待安排`, `已完成`, `回收站`), Projects, and Labels, omitting the legacy「更多清单」grid and hiding Custom Views. Undated open tasks SHALL be managed in a unified Waitlist (`待安排`) supporting an additive synced `task.wait_group` field with four built-in color-coded categories (`urgent_important` dark red, `not_urgent_important` orange, `urgent_not_important` purple, and `not_urgent_not_important` green as the default for undated tasks) plus synced custom waiting categories in `user_prefs.meteor_prefs.waitCategories`. Waitlist SHALL include a concise explanation, category tabs, inline search and multi-filtering, direct scheduling to Calendar/Today, and bidirectional moving of scheduled tasks back to Waitlist with category selection.

#### Scenario: Capturing an undated task and scheduling from Waitlist
- **WHEN** a user saves an undated task without specifying urgency
- **THEN** it defaults to "不紧急且不重要（绿色）", appears in Waitlist under that category, can be filtered or recategorized, and moves to Calendar/Today when scheduled

#### Scenario: Moving a scheduled task back to Waitlist
- **WHEN** a user chooses "移回待安排" on a dated task and picks "紧急且重要"
- **THEN** the task's due date is cleared, its `wait_group` is set to `urgent_important`, its notes/labels/project are preserved, and it appears under "紧急且重要" in Waitlist

### Requirement: Confirmed task deletion and multi-select personal/shared Trash
Meteor task management views (Today, lists, Waitlist, and task detail) SHALL expose delete controls guarded by a confirmation prompt stating that items remain recoverable in Trash for 30 days. The Meteor Trash screen (`回收站`) SHALL organize deleted items by deletion time with `全部 / 个人 / 共享项目` tabs, display clear source info (`来自：日程` or `来自：<项目名>`) and remaining retention days, restrict shared-project trashed items to collaborators with edit or higher permissions, and support left-side multi-select batch restore and irreversible batch permanent deletion.

#### Scenario: Batch restoring and permanently deleting selected items in Trash
- **WHEN** a user deletes personal and editable shared-project tasks and opens Trash
- **THEN** Trash separates personal and shared-project items with source labels and 30-day countdowns, hides read-only shared-project deletions, and lets the user multi-select subsets to batch restore or permanently delete with confirmation
