## ADDED Requirements

### Requirement: Unified Meteor task detail drawer and direct reminder/location/schedule cards
In Meteor stable builds (`VITE_METEOR_STABLE=1`), opening a task on desktop (`>= 900px`) SHALL dock a right-side rounded Meteor task detail drawer (`MeteorTaskDetail`) beside the active view (with an option to expand to `/task/<id>`), while direct `/task/<id>` navigation and mobile viewports (`< 768px`) SHALL render the same Meteor card-based task detail layout. The detail view SHALL place the task completion circle on the right edge of the title card, provide direct planned date/time/deadline/repeat editing without English timezone names and bidirectional Waitlist 4-quadrant category switching when undated, provide inline absolute-time and device-scope reminder controls (`不提醒 / 普通通知 / 紧急闹钟` and `仅本客户端 / 同步可接收端`, plus shared-project `紧急推送`) writing directly to `db.reminders`, provide saved/Amap/built-in location search with map point picking and text-only venue saving without triggering unsolicited browser geolocation errors, and render a compact normal-flow comments and activity card at the bottom without artificial blank spacer gaps.

#### Scenario: Clicking a task on desktop opens the right-side Meteor detail drawer with inline absolute reminder and location cards
- **WHEN** a user on a desktop Meteor build clicks a task from Today, Calendar, Lists, or Waitlist
- **THEN** the floating right-side Meteor detail drawer opens beside the list with a right-side completion circle, inline `[不提醒 | 普通通知 | 紧急闹钟]` and `[仅本客户端 | 同步可接收端]` reminder controls, clean Chinese schedule/Waitlist pills, location search/map picker without browser geolocation errors, and a compact bottom comment box

### Requirement: Deterministic single-level sub-page back navigation and personal/collaboration draft isolation
In Meteor stable builds, secondary list and collaboration views (`分给我的`, `待跟进`, `项目动态`, `近期安排`, `待安排`, `已完成`, `回收站`, projects, and labels) SHALL NOT render `<ViewsCrumb>` (`视图 ›`) links or legacy `打开收件箱` / `打开随时可做` empty-state buttons, SHALL display a single-level back action returning directly to their parent hub (`协作`, `清单`, or `今天`), and SHALL isolate unconfirmed inline bottom capture drafts between personal Today and Collaboration views.

#### Scenario: Opening Collaboration Assigned-to-me shows single-level back to Collaboration without Views breadcrumb or personal draft leakage
- **WHEN** a user leaves an unconfirmed personal capture draft on Today and navigates to `协作 -> 分给我的`
- **THEN** the header displays `分给我的` with a single back action returning directly to `协作` (with no `视图 ›` link and no `打开收件箱` button), and the bottom collaboration capture bar starts clean without showing the personal Today draft

### Requirement: De-crowded mobile calendar grid and slimmer mobile AI bar
On viewports narrower than `768px`, `MeteorCalendarView` SHALL render month day cells with day numbers and compact category-colored dot indicators instead of truncated text chips while preserving distinct whole-day vs partial-task selection highlights, SHALL display a right-side completion circle on the selected-day agenda list (showing selection checkboxes when multi-select is active), and SHALL render an inset, reduced-height bottom AI / Calendar Agent input bar with mobile-appropriate placeholder copy.

#### Scenario: Viewing the Meteor Calendar on a 390px phone viewport
- **WHEN** a user opens `日历` on a `390×844` mobile viewport with scheduled tasks
- **THEN** month cells display clean day numbers and colored dots without clipped single-letter text chips, the selected day's agenda rows expose a right-side completion circle, and the bottom Calendar Agent bar sits inset from screen edges with concise mobile placeholder text
