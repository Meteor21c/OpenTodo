## MODIFIED Requirements

### Requirement: Right-side completion checkboxes and scoped capture bar in Meteor
In Meteor builds, task completion checkboxes SHALL appear on the trailing right edge across desktop and phone task lists, calendar day agendas, project and label lists, subtasks, and task detail headers, reserving the leading edge for multi-select checkboxes and subtask fold chevrons. The bottom AI input bar SHALL render strictly on four primary workflow scopes — Today, Calendar views (hosting the Calendar Agent bar), Collaboration/Assigned, and writable single Project views — and SHALL stay hidden on Lists hub, Waitlist, Upcoming, single Label, Locations, Statistics, Review, Routines, Habits, Goals, Focus, Notes, Completed, Trash, Projects/Labels management, Settings, and Help. Waitlist (`待安排`) SHALL provide a dedicated quick-create entry in its page header and empty state. In a specific Project view, capture SHALL auto-bind that project and treat all tasks outside that project as read-only; in Collaboration/Assigned views, capture SHALL restrict writes to editable shared collaborative projects and treat personal non-shared tasks as read-only.

#### Scenario: Viewing calendar day agenda on phone or task list on desktop
- **WHEN** a user opens the phone month calendar agenda or a project/label task list in Meteor
- **THEN** each task's completion circle renders on the right side of the row while multi-select checkboxes appear on the left

#### Scenario: Opening an unrelated management or tool screen
- **WHEN** a user navigates to Lists hub, Waitlist, Upcoming, a Label list, Locations, Trash, Completed, Projects management, or Statistics
- **THEN** the bottom AI input bar is hidden while primary navigation remains accessible, and Waitlist offers a direct `+ 新建待安排` creation action

#### Scenario: Enforcing project and collaboration write boundaries
- **WHEN** a user submits AI capture inside Project A or inside Collaboration/Assigned
- **THEN** inside Project A new items default to Project A and tasks outside Project A are read-only, while inside Collaboration/Assigned personal non-shared tasks are read-only and cannot be modified

## ADDED Requirements

### Requirement: Resilient built-in maps, optional personal Amap key, and context-aware location confirmation
Meteor map views SHALL display loading progress and retry feedback on tile or style failure, center empty maps on a domestic default viewport (or recent user location), and open domestic web map markers on desktop. Each user MAY save an encrypted personal Amap Web Service API Key (`/api/meteor/maps-key`) used by proxied place search and reverse geocoding (`/api/meteor/places/search`, `/api/meteor/places/reverse`) with GCJ-02 to WGS-84 coordinate conversion and automatic fallback to proximity-biased built-in geocoding. When automatic location recognition is enabled, Meteor capture SHALL detect venue mentions, rank homonym candidates using `±3`-day trip context, 30-day frequent areas, and saved places, and require explicit user confirmation (or candidate change, map point selection, text-only fallback, or disabling location) on the review card before saving coordinates.

#### Scenario: Disambiguating a homonym venue from recent trip history
- **WHEN** a user has a task in Wuhan the previous day and captures "下午两点去万达广场见客户" with automatic location recognition enabled
- **THEN** capture prioritizes Wuhan Wanda Plaza candidates ahead of other cities, prompts `识别到地点，是否添加或修改？` with alternative options, map picking, and a disable toggle, and binds the location only upon confirmation

#### Scenario: Optional personal Amap key with built-in fallback
- **WHEN** a user configures a personal Amap Web Service Key (or leaves it blank) and searches for a domestic venue
- **THEN** the server stores any configured key encrypted at rest without exposing cleartext, converts Amap GCJ-02 coordinates to WGS-84, and falls back seamlessly to proximity-biased built-in search when unconfigured or unavailable

### Requirement: Zoomable Year-Month Calendar, two-tier multi-selection, and Calendar Workflow Agent
Meteor Calendar SHALL default to Month view with smooth animated Year (12-month) ↔ Month expansion and exit transitions, distinct visual highlighting for whole-day selection versus partial-task selection within a day, desktop empty-space marquee box-selection, mobile multi-select toggling, and a grouped-by-day selection summary bar. The Calendar bottom Agent bar SHALL operate with minimal single-turn context to: (1) answer schedule and preparation questions concisely while factoring in task locations and visible date ranges; (2) create tasks defaulting to a selected day while asking for clarification when multiple days are selected or timing is ambiguous; and (3) present structured, zero-fluff batch workflow confirmation cards (project assignment with shared-visibility notice, label changes, date shifts/rescheduling, moving to Waitlist, deletion, and skipping read-only items) that execute atomically and offer a single-step short-window rollback automatically invalidated upon any subsequent edit.

#### Scenario: Box-selecting tasks across multiple days and running a batch workflow with rollback
- **WHEN** a user selects multiple days or tasks in Meteor Calendar, asks to move them into a project and add a label, confirms the workflow card, and then either clicks rollback immediately or edits another task
- **THEN** the Calendar distinguishes whole-day and partial-task highlights, groups the selection by day, executes the confirmed batch while skipping any read-only items, restores prior values if rolled back immediately, and invalidates the rollback option as soon as any subsequent edit occurs

#### Scenario: Asking preparation advice or adding on a selected day
- **WHEN** a user selects a day with located tasks and asks what to prepare, or types a new schedule item with clear versus ambiguous timing
- **THEN** the Agent replies with concise preparation bullets considering locations and notes, defaults clear new items to the selected day, and prompts for a specific date or time when multiple days are selected or timing is unclear
