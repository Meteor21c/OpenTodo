## ADDED Requirements

### Requirement: Theme-consistent mountain hero, circular mobile controls, no-zoom lock, and seamless top status bar
In Meteor builds, the `Masthead` mountain artwork SHALL follow the active Meteor light/dark mode directly rather than isolated OS-only SVG media queries; circular icon buttons SHALL maintain a `1:1` aspect ratio on coarse-pointer touch screens without vertical oval stretching; mobile pinch-zoom SHALL be disabled by default (`maximum-scale=1, user-scalable=no` and multi-touch gesture guard outside interactive map/graph canvases); and the top status-bar backdrop and native system bars SHALL match the active Meteor sky/header surface without exposing a black overscroll gap on downward pull.

#### Scenario: Explicit in-app dark mode on a daytime phone renders night sky and circular buttons
- **WHEN** a user opens Meteor on a coarse-pointer mobile viewport with in-app dark mode active while the OS color scheme is light
- **THEN** the `今天` mountain hero renders the dark night sky seamlessly into the top status-bar safe area, pinch-zoom is disabled, and all circular icon controls render with equal width and height

### Requirement: Responsive calendar dot cells when narrowed and single-line phone selection bar
`MeteorCalendarView` SHALL render header titles without mismatched inner box backgrounds, automatically switch desktop month cells from truncated text chips to colored dot indicators (with a day agenda card below the grid) whenever the right-side detail drawer is open or the calendar grid container narrows below `680 px`, and on phone viewports (`< 768 px`) `CalendarAgentBar` SHALL display a compact single-line selection summary without multi-row quick-action chips (preserving full quick actions on desktop).

#### Scenario: Opening the task detail drawer on desktop switches calendar month cells to dot mode
- **WHEN** a desktop user opens a task's right-side detail drawer from the Calendar month view
- **THEN** the month grid cells switch to colored dot indicators without narrow truncated chip strips and display the active day's agenda card below the grid

### Requirement: Explicit top-right Save button with buffered draft editing in Meteor Task Detail
`MeteorTaskDetail` (both desktop right-side drawer and phone/full-page detail view) SHALL buffer user edits to task properties, notes, schedule/waitlist state, reminders, collaborative urgent push, and location in local draft state and commit them to local storage/sync only when the user activates the top-right `保存` button (or `⌘S` / `Ctrl+S`). Closing or navigating back without saving SHALL discard unsaved draft changes.

#### Scenario: Editing fields in Task Detail and closing vs clicking Save
- **WHEN** a user modifies title, schedule, reminder, or location fields inside `MeteorTaskDetail`
- **THEN** no database mutation occurs until the user clicks the top-right `保存` button, and closing the detail view without clicking `保存` leaves the stored task and reminders unchanged

### Requirement: Branded startup and update loading progress indicator
Meteor builds SHALL display a lightweight, theme-aware startup and update progress bar while initial or newly updated frontend assets and cold-start state load, avoiding a blank empty screen during mobile auto-updates or reloads.

#### Scenario: Cold start or update reload shows Meteor progress bar
- **WHEN** a Meteor client loads or reloads into a newly published web build before the main workspace view finishes mounting
- **THEN** a visible Chinese progress indicator and animated progress bar render immediately in the active light or dark palette until the workspace UI mounts

### Requirement: Persistent notification and urgent-alarm health detector with one-tap setup
Meteor builds SHALL detect the current device's ordinary notification permission/delivery status and per-device urgent-alarm reception switch (`acceptUrgent`) without triggering unsolicited OS permission prompts on mount. Whenever either capability is disabled or blocked, a compact persistent status card SHALL appear at the bottom of `清单` (below projects and category tags) explaining the concrete delivery consequence of leaving it off and providing one-tap quick-enable actions plus expandable inline switches so users never have to hunt through deep settings sub-pages.

#### Scenario: Disabled urgent-alarm reception on a phone or desktop client displays risk hint and enables in one tap
- **WHEN** a user opens `清单` on an iOS, Android, Mac, or Windows client where `在此设备接收紧急闹钟` (`acceptUrgent`) or notification delivery is off
- **THEN** a compact warning card displays the disabled capability, explains what reminders will not ring while off, and allows enabling it in one tap while retaining an expandable `快捷设置` drawer once ready
