# meteor-workspace Specification

## Purpose
Shared navigation, collaboration, search, authorization and release behavior in the Meteor distribution.

## Requirements

### Requirement: Consistent app navigation

The Meteor web distribution SHALL keep Today, Calendar, Lists and Collaboration available to both members and owners, while respecting individual startup preferences, feature gates and membership.

#### Scenario: Follow a link

- **WHEN** a user opens a project, a calendar, a task or settings
- **THEN** the same app frame or its detail surface stays in use, with a return path and no switch to another interface

#### Scenario: A quiet day

- **WHEN** today is empty but upcoming tasks, unplanned deadlines or inbox tasks exist
- **THEN** matching items are reachable from Today without increasing its count, excluding archived, completed and other people's assigned work

### Requirement: Review before saving

The app SHALL accept input in the bottom field itself and require review before saving single and multiple items.

#### Scenario: Private and offline

- **WHEN** a user types, composes Chinese text, is offline, has encryption enabled or lacks consent for remote capture
- **THEN** no automatic model request occurs and the user can review local suggestions after submission

#### Scenario: Approved remote capture

- **WHEN** an authorized user submits with AI enabled
- **THEN** the app requests suggestions once, falls back locally on failure and preserves the original until confirmation or discard

#### Scenario: Interrupted review

- **WHEN** an unencrypted user refreshes the app or switches workspace during review
- **THEN** the original draft can be resumed in its original scope only and no task is created

#### Scenario: Shared work

- **WHEN** a user confirms a task with a project or an assignee
- **THEN** the destination and visibility are explicit, the current role and membership allow the action, and only the confirmed operations are saved and synced with normal undo

#### Scenario: Choosing a destination

- **WHEN** the user types an @ or # query or opens the destination selector
- **THEN** available projects, members and categories are matched locally, only an explicit selection can change the destination, and neither the selection nor the member directory is sent to the model

### Requirement: Meteor search starts with content
The Meteor web workspace SHALL open the same search experience from the sidebar, page header and global search shortcut. It SHALL use available local data offline and SHALL keep commands separate from content.

#### Scenario: Opening without a query
- **WHEN** a person opens Search with no query
- **THEN** at most five active items from the current scope are suggested, with no commands or private note excerpts
- **AND** an empty workspace shows an empty state

#### Scenario: Finding existing work
- **WHEN** a person enters a query or narrows it by kind
- **THEN** matching authorized content can be opened with the keyboard or a tap
- **AND** typing, pressing Enter without a match or pressing the add shortcut in Search never creates a task or sends a model request

#### Scenario: Running a command
- **WHEN** a person explicitly opens Commands
- **THEN** available commands keep their permissions and distinct actions have distinct keys
- **AND** Escape returns to Search before closing it

#### Scenario: Finding a personal category
- **WHEN** a person enters a category with the same number sign used in the Meteor composer
- **THEN** matching categories precede their tasks in the current workspace
- **AND** a project-filter shortcut cannot replace the category with an unrelated view

### Requirement: Meteor settings describe the active workspace
The Meteor web workspace SHALL present only effective appearance and list controls and SHALL retain compatible links and preferences.

#### Scenario: Changing the workspace look
- **WHEN** a person chooses a mode, accent or Today backdrop in the Meteor workspace
- **THEN** Settings and the profile agree with the visible workspace and their choices persist according to the existing account and device scope
- **AND** the old theme catalogue, separate palette and sidebar ordering and count switches are absent

#### Scenario: Finding a control
- **WHEN** a person opens either existing appearance URL or finds an appearance setting through search or commands
- **THEN** the page describes the available controls and each result opens its corresponding row
- **AND** no result offers the retired controls

#### Scenario: Keeping list preferences
- **WHEN** a person adjusts a list option or how a task opens on a supported screen
- **THEN** the existing list and task preferences continue to work
- **AND** the standard presentation keeps its own controls and existing preferences

### Requirement: Personal Meteor API authorization
An enabled server SHALL let a signed-in user connect a separate Meteor API account through a registered S256 PKCE flow. The provider SHALL approve one group and one text model. The calendar SHALL protect grants per account and never expose a bearer credential in client state, exports or sync.

#### Scenario: Approval
- **WHEN** the person starts login and approves a group and model on the trusted provider
- **THEN** the same signed-in account can see the selection and use it for capture and the assistant subject to consent

#### Scenario: Rejection or replay
- **WHEN** approval is denied, expired, replayed, or returned to another session
- **THEN** no existing connection is replaced and no model is called

### Requirement: Manage personal AI without changing site settings
The connection page SHALL show how to replace and revoke the selection. Personal use SHALL preserve encryption gates and the existing review-before-save workflow.

#### Scenario: Unlink
- **WHEN** a signed-in user removes their connection
- **THEN** its grant is revoked and removed without changing another user's choices or operator settings

#### Scenario: Unavailable provider
- **WHEN** the grant is unavailable, the account is encrypted, or the device is offline
- **THEN** capture remains usable locally without silently charging a different account

### Requirement: A single stable distribution
A Meteor stable build SHALL advertise the same version and release notes in the signed app, its GitHub release and the public workshop. Installing on a phone or desktop SHALL use the existing calendar origin and account.

#### Scenario: Publish a stable update
- **WHEN** an operator publishes a clean stable build
- **THEN** its signed build number, product version and notes match the workshop and GitHub assets

#### Scenario: Invalid or mismatched metadata
- **WHEN** a preview or the wrong build number is supplied to the stable packaging command
- **THEN** publishing stops without promoting it

### Requirement: In-app update delivery
The active Meteor app SHALL offer verified updates without automatically reloading the person's session. People SHALL be able to defer a notice or request a check from their profile.

#### Scenario: Foreground update
- **WHEN** a newer signed release finishes installing on an open client
- **THEN** the client can read the release notes, postpone the prompt or explicitly reload

#### Scenario: Offline or unverifiable
- **WHEN** the connection is lost or a release fails validation
- **THEN** the current page remains usable, manual check reports the state and no success action is offered for that release

#### Scenario: First upgrade from a pre-release client
- **WHEN** the earlier worker installs a signed stable build but does not persist its release notes or reply to manual checks
- **THEN** the new client can recognize that exact verified payload without clearing data or offering an unstaged refresh
- **AND** the current worker restores the missing notes only for the matching verified payload

### Requirement: Preserve a new selection during project restore
The archived project list SHALL clear restored rows without cancelling subsequent selections when earlier work completes asynchronously.

#### Scenario: Two independent selections
- **WHEN** a restored row disappears and the person selects another archived row before the undo offer arrives
- **THEN** the new selection and its keyboard actions remain available

### Requirement: Desktop browser authorization handoff

The session-only start route SHALL accept an optional numeric desktop loopback port. Only for this type of pending attempt, the registered callback SHALL allow an unauthenticated browser to return an approval code or denial for a single use. It SHALL only forward a short-lived opaque receipt to the matching literal loopback socket and SHALL NOT exchange a code, publish credentials, or change the browser's calendar account. The session-only desktop completion route SHALL bind the receipt and state to the original session before exchange. The prior grant remains usable offline or after failure, and all devices read the same account selection after success. No handoff data enters synchronization.

#### Scenario: Start and authenticated completion

- **WHEN** an authenticated desktop starts with a valid port, the browser returns once, and the originating session posts the receipt
- **THEN** the server exchanges the code with its original verifier, installs only the approved group and model, and reports the result without credentials

#### Scenario: Invalid start or completion

- **WHEN** a start or completion is anonymous, token-authenticated, cross-site, or uses an invalid port, wrong session, unknown receipt, expired state or replay
- **THEN** it is refused without replacing any connection

#### Scenario: Return without a calendar session

- **WHEN** the provider returns to the registered callback with a valid pending desktop state and exact response parameters
- **THEN** the callback can stage the response without using a browser login and does not expose the authorization code to the loopback listener or calendar script

#### Scenario: Invalid browser return

- **WHEN** the return is malformed, expired, repeated or cancelled locally, or a normal calendar callback lacks its originating session
- **THEN** it cannot stage a response or grant access, and no query-supplied destination is followed

#### Scenario: Cancellation

- **WHEN** the original session cancels an outstanding attempt or completes a provider denial
- **THEN** the attempt is retired with no exchange or change to the previous grant

### Requirement: Preserve early calendar input during login

The inline composer SHALL keep a draft typed before initial workspace sync when the same account's default workspace ID becomes available. It SHALL preserve the actual workspace check when saving, and SHALL NOT copy a draft into a different workspace, a combined view or another account.

#### Scenario: Type while the first workspace directory loads

- **WHEN** a person enters text in the initial default view, opens their profile and the first sync resolves the default workspace during authorization
- **THEN** the original input and unsent text remain available and no model or save request is made automatically

### Requirement: Existing billing groups and truthful usage

A personal Meteor connection SHALL use an existing eligible key from a group available to its signed-in owner and the selected group's current model. The provider SHALL NOT create a key through calendar authorization or disclose the key to the calendar. The calendar SHALL distinguish the reported key limits from a wallet balance, a free plan and the calendar assistant token allowance.

#### Scenario: Select an existing group

- **WHEN** a person signs in on the provider and selects a group
- **THEN** only existing eligible billing choices and current group models are offered, and an empty selection cannot authorize or create a key

#### Scenario: Reported limits

- **WHEN** the provider supplies limits when linking or checking a connection
- **THEN** AI settings show the observation time, used and remaining amounts, percentage and available reset times for that connection only, without disclosing credentials

#### Scenario: No reported limits

- **WHEN** the provider omits limits or reports no key-specific cap
- **THEN** the account remains usable without claiming a free allowance or inventing a reset date

#### Scenario: Offline and concurrent use

- **WHEN** another device reads the connection, the app is offline, or a check finishes after the grant changed
- **THEN** reading a connection makes no external request, a stale check cannot update a replacement, and offline capture still works

#### Scenario: One decision for a group with several keys

- **WHEN** the provider finds more than one eligible key for a selected group
- **THEN** it automatically matches an existing key, names it before approval and allows changing it without requiring an extra step or offering a free cloud plan

### Requirement: Visible capture mode and reliable connection status
The Meteor composer SHALL keep a readable, bounded input and a keyboard-accessible AI switch on desktop and phone. Personal-login deployments SHALL require a usable personal selection before enabling remote capture, including for an owner. A local choice SHALL persist for this account on this device. Only confirmed tasks SHALL sync through normal operations.

#### Scenario: Wrapping and resizing
- **WHEN** text wraps, contains several lines, is shortened, or the available width changes
- **THEN** both action buttons stay circular and centred, the text grows to a bounded height and longer drafts scroll within the field without obscuring the switch or navigation

#### Scenario: Connect before enabling
- **WHEN** a user tries to enable AI without a personal grant on a personal-login server
- **THEN** the switch stays off, the user can open Meteor API settings with the draft intact, and no model request is made

#### Scenario: Ready to submit
- **WHEN** a connected person turns AI on or off and then submits
- **THEN** toggling never sends text, an enabled submission uses the current revision exactly once, and a local submission makes no model request

#### Scenario: Unavailable or uncertain access
- **WHEN** access is being checked, cannot be checked, is suspended, is offline, or encryption precludes remote capture
- **THEN** an explicit state or recovery action is shown, a local review remains available, and no draft is forwarded automatically when access returns

#### Scenario: A personal model rejects a request
- **WHEN** the model rejects authorization or fails during capture
- **THEN** the review explains local fallback without exposing provider diagnostics, retains the original and refreshes authorization status without resubmission

### Requirement: Explicit recovery of a suspended authorization
An authenticated connection check SHALL allow recovery of a suspended personal grant only after the issuer confirms its exact selection. This check SHALL NOT invoke a model, extend expiry or change another grant. Other devices learn the result through the ordinary status read, and offline devices continue to work locally.

#### Scenario: Verified selection
- **WHEN** the user checks a suspended but unexpired grant and the provider confirms its group and model
- **THEN** the same selection becomes usable again and the UI reflects the result without another login

#### Scenario: Stale or unverifiable selection
- **WHEN** a grant is revoked, replaced, expired, or cannot be verified against the same selection
- **THEN** the old check cannot enable it or change the replacement, and no other billing source is used

### Requirement: Local candidate matching and reviewed capture relations
Before saving Meteor capture drafts, the client SHALL retrieve candidate tasks locally within the viewer's authorized scope and classify each draft against both earlier items in the same batch and existing tasks into duplicate, update, related new, time conflict, ambiguous or new, displaying the matched item, field diff or reason before any write. The client SHALL prioritize an explicitly selected target task, matching source origin or concrete occurrence over text similarity, SHALL distinguish distinct follow-up actions from duplicates, and SHALL never merge, delete or overwrite an existing task without explicit user confirmation.

#### Scenario: Paraphrased duplicate versus distinct follow-up action
- **WHEN** an existing task is "报销上海出差费用" and the user captures "把去上海那趟的差旅费报了" alongside "核对上海出差报销款是否到账"
- **THEN** the paraphrase is flagged as a suspected duplicate of the existing task with options to keep the original, update it or add anyway, while the follow-up check is proposed as a related new task rather than merged

#### Scenario: Supplementing a selected or matched task with partial batch confirmation
- **WHEN** the user selects an existing task to supplement or enters an update affecting one ambiguous meeting alongside an unambiguous new task
- **THEN** the unambiguous task can be confirmed and saved immediately in one undoable batch while the ambiguous item stays in the review draft asking one focused disambiguation question

#### Scenario: Stale target or read-only protection before save
- **WHEN** a matched task was modified concurrently, completed, deleted, or is read-only when the user confirms an update
- **THEN** the client refuses to silently overwrite it, notifies the user to refresh or add as a new task, and leaves the original task intact

### Requirement: Bounded candidate context for remote AI capture
When remote AI capture is enabled on an unencrypted online account and the per-device candidate sharing switch is enabled, `POST /api/meteor/parse` SHALL accept at most 5 sanitized local candidate summaries (`ref` `c1`..`c5`, title, due, deadline, category, short notes snippet, recurring and read-only flags) and MAY return validated relation and link hints referencing only submitted candidates or items within the same batch. The client SHALL disclose this sharing in capture options and allow disabling it on the device. Encrypted accounts, offline devices, unauthenticated callers and requests exceeding candidate bounds SHALL never send candidate data to a model provider.

#### Scenario: Valid bounded candidates with AI enabled
- **WHEN** an authenticated, unencrypted user submits capture text with AI and candidate sharing enabled and up to 5 local candidates
- **THEN** the server validates the candidate bounds, forwards only those sanitized summaries, validates any returned `candidateRef` against submitted refs, and never permits the model to select a shared project or assignee

#### Scenario: Encrypted account, disabled switch or invalid candidate payload
- **WHEN** the account has end-to-end encryption enabled, the user turns off candidate sharing, or a caller submits more than 5 candidates or unauthenticated credentials
- **THEN** encrypted and opted-out clients send no candidates to the server, unauthenticated callers receive 401/403, malformed candidate payloads receive 400 `invalid_input`, and local matching remains fully usable offline

### Requirement: Synced schedule links, waiting conditions and reschedule impact preview
Tasks SHALL support additive op-log fields `schedule_link` (relative anchor ID, signed day offset, workday flag, weekend preference, fixed-date lock and non-blocking related IDs) and `waiting_for` (encrypted content text naming an external condition), written through normal operations, converging offline by last-writer-wins, and clearing cross-scope task references when moved to a different sharing scope. When rescheduling an anchored task, the Meteor interface SHALL compute and display a cycle-safe impact preview before writing, distinguishing tasks that will move, weekend shifts requiring confirmation, locked fixed-deadline tasks, tasks waiting on blockers or external confirmation, and untouched completed, read-only or recurring series tasks. Confirmed adjustments SHALL apply in one undoable batch preserving wall-clock time, time zone and relative reminders.

#### Scenario: Cascade reschedule with weekend prompt, fixed deadline and waiting condition
- **WHEN** a defense scheduled for December 25 has a rehearsal 2 days before, a follow-up the day after, a fixed college deadline on December 23 17:00, and a print task waiting for advisor confirmation, and the user previews moving the defense to December 28
- **THEN** the preview proposes moving the rehearsal to December 26 with an inline prompt to shift from Saturday to Friday, proposes moving the follow-up to December 29, keeps the December 23 fixed deadline locked with a warning if crossed, leaves printing waiting for confirmation until explicitly cleared, leaves completed or read-only items untouched, and writes confirmed shifts in one undoable batch

#### Scenario: Offline convergence and cycle guard
- **WHEN** two devices edit `schedule_link` or `waiting_for` offline, or a link would introduce a cycle or cross sharing scopes
- **THEN** cyclic and cross-scope references are ignored or refused safely on the client, valid edits sync and converge by last-writer-wins when reconnected, and older clients ignore the additive fields without error

### Requirement: Change-driven proactive Today tracking and editable personal preferences
Meteor Today SHALL surface a consolidated, low-noise tracking section only when open authorized tasks are newly unblocked, waiting on confirmation or blockers, facing an approaching deadline risk, or deferred repeatedly beyond the user's threshold (derived offline from local activity history). Each tracked task SHALL consolidate its risks into one actionable card supporting undoable quick actions (schedule today, confirm reply received, create follow-up, split next step or snooze). Personal scheduling preferences and learned category rules SHALL sync in additive encrypted field `user_prefs.meteor_prefs` and SHALL be viewable, editable and deletable by the user.

#### Scenario: Consolidated tracking signals and mute-until-changed behavior
- **WHEN** a task has been deferred three times or is approaching its deadline while waiting for confirmation
- **THEN** Meteor Today displays one consolidated card with concrete actions, and snoozing it hides the alert until its expiry date or until the task's blocking, deadline or deferral state changes

#### Scenario: Viewing, editing and deleting personal preferences
- **WHEN** the user opens personal scheduling preferences, changes the weekend default or deferral threshold, or adds, edits or deletes a learned category rule
- **THEN** the change writes to `user_prefs.meteor_prefs` through the op log, takes effect offline immediately on local classification and tracking, and syncs to the user's other devices without affecting other workspace members

### Requirement: Direct absolute-time reminder controls in Meteor capture
Meteor capture review cards and editor SHALL let the user toggle reminders on or off, choose ordinary notification or urgent alarm, edit an explicit absolute reminder date and time (without requiring relative minute offsets), and choose whether the reminder fires on this device only (`only_device`) or syncs to all eligible devices while remembering the previous scope choice. When reminders are manually turned on for an undated task, the client SHALL default the reminder time to one hour after the current time and SHALL save an absolute reminder without requiring a task due date.

#### Scenario: Manually enabling an absolute reminder on an undated task
- **WHEN** AI or local parsing produces an undated task with no reminder and the user turns on an ordinary or urgent reminder in capture review
- **THEN** the card fills a default absolute date and time one hour ahead of now, allows editing it directly, and saves an absolute reminder on confirmation without forcing a task due date

#### Scenario: Local-only versus synced delivery scope
- **WHEN** the user saves a reminder marked for this device only
- **THEN** the stored reminder writes `only_device` with the current device ID so other devices ignore it while this device fires it normally

### Requirement: Per-device urgent alarm opt-in and device registry
Each Meteor client SHALL default to not receiving synced urgent alarms (`acceptUrgent` off) until explicitly enabled on a supported non-web client, while keeping ordinary notifications active across devices unless restricted by `only_device`. Active clients SHALL register platform, customizable device name, app version, last sync time and `acceptUrgent` state in `user_prefs.meteor_prefs.devices`. When saving a synced urgent reminder, the interface SHALL report which devices are enabled or warn when no device can receive urgent alarms, offering a one-tap option to enable this device. When an opted-in device opens in the foreground with newly synced future urgent reminders from other devices, it SHALL display a non-blocking arrival notice while still allowing background refresh to arm alarms normally.

#### Scenario: Two devices with one opted in and one opted out
- **WHEN** a user enables urgent alarm reception on Phone A, leaves Laptop B off, and creates a synced urgent reminder on Laptop B
- **THEN** Laptop B shows Phone A as the target receiver without firing the urgent alarm itself, and Phone A schedules the urgent alarm and shows a non-blocking arrival notice when opened

#### Scenario: Zero eligible receivers when creating a synced urgent reminder
- **WHEN** no device in the account has enabled urgent alarm reception and the user selects an urgent alarm with multi-device sync
- **THEN** the review card warns that no device is currently enabled, advises checking sign-in, app updates and urgent alarm reception, and offers an inline button to enable reception on the current supported device

### Requirement: First-time reminder mode guide and platform permission tutorial
The first time a user selects ordinary notification or urgent alarm on a device, the Meteor client SHALL show a concise mode explanation modal explaining phone and desktop behavior and cross-device sync expectations with immediate dismiss and permanent per-device dismiss controls keyed by a reminder-guide version number (rather than every app release). Where the host supports direct system navigation (desktop preferences, desktop OS notification settings, or Android exact/full-screen alarm settings), the modal SHALL open it directly; otherwise it SHALL open an in-app step-by-step permission tutorial tailored to the current platform.

#### Scenario: Dismissing per mode and reopening tutorial
- **WHEN** a user permanently dismisses the urgent mode explanation on one device
- **THEN** subsequent urgent selections on that device do not re-open the modal until the guide version changes, while the ordinary mode still shows once on its first selection and the permission tutorial remains accessible from settings and the reminder hint

### Requirement: Collaborative shared-project urgent push
Shared-project tasks SHALL support an additive non-content op field `task.urgent_push` allowing editors to choose between ordinary notification (default) and urgent push when creating or editing a shared task without setting a separate push time. Creating a task with urgent push or switching from ordinary to urgent push SHALL publish a fresh push identifier once; switching back to ordinary notification SHALL clear `urgent_push` without modifying any collaborator's existing personal reminders. When other members of the shared project open the app and have unhandled urgent pushes, the client SHALL show a grouped multi-select prompt by shared project allowing them to add chosen items as personal urgent alarms (defaulting to the task's due time, 09:00 for all-day tasks, or an editable one-hour-ahead time for undated tasks), defer until the next app open, or permanently ignore those pushes on that device.

#### Scenario: Collaborator accepts or ignores an urgent push
- **WHEN** an editor enables urgent push on a shared-project task and a teammate opens the app
- **THEN** the teammate sees the task grouped under its shared project, can select and add it as their own urgent reminder, defer it until next launch, or permanently ignore that push without affecting other teammates

#### Scenario: Reverting urgent push back to ordinary notification
- **WHEN** an editor switches a shared task from urgent push back to ordinary notification after Teammate A already added a personal alarm and before Teammate B opened the app
- **THEN** Teammate A's personal reminder stays intact and Teammate B is no longer prompted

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

### Requirement: Per-device five-step spotlight onboarding tour in Meteor
In Meteor builds, each client installation SHALL automatically present an interactive spotlight onboarding tour once per device (persisted in local device storage rather than cloud-synced account preferences) after initial sync completes, unless running on a demo instance or while another modal dialog or sheet is open (in which case auto-launch SHALL wait until blocking overlays close). The tour SHALL contain at most six steps (five steps covering Today overview, Today smart capture, Calendar Year-Month zoom/multi-select/Workflow Agent with desktop-marquee versus mobile-multiselect adaptive copy, Lists four-card hub with Eisenhower Waitlist and Trash, and a brief Collaboration overview), highlight real UI targets via spotlight cutouts while navigating across the corresponding primary routes, allow instant skipping on every step without a countdown lock (while ignoring accidental backdrop taps), return to Today upon completion or skip, offer an optional one-click sample sentence prefill into the Today input without auto-submitting or calling AI, and remain manually replayable from Help and the user profile menu.

#### Scenario: First open on desktop or phone walks through five steps and prefills a sample
- **WHEN** a signed-in user opens a Meteor desktop or phone client that has not yet completed the current onboarding version and initial sync has finished with no blocking dialog open
- **THEN** the spotlight tour opens on Today at Step 1, advances across Today capture (Step 2), Calendar with platform-matched selection guidance (Step 3), Lists four-card hub (Step 4), and Collaboration (Step 5), and clicking「填入一句示例试试」marks the device done, navigates back to Today, and prefills and focuses the bottom capture input without creating tasks or calling a model

#### Scenario: Skipping immediately and replaying from Help
- **WHEN** a user clicks「跳过引导」(or presses Escape) during the onboarding tour and later clicks「重新查看新手引导」in Help
- **THEN** skipping immediately dismisses the tour, records completion on that device so subsequent launches do not re-prompt, returns to Today, and clicking the Help replay button re-opens the tour at Step 1

### Requirement: Unified Meteor task detail drawer and direct reminder/location/schedule cards
In Meteor stable builds (`VITE_METEOR_STABLE=1`), opening a task on desktop (`>= 900px`) SHALL dock a right-side rounded Meteor task detail drawer (`MeteorTaskDetail`) beside the active view (with an option to expand to `/task/<id>`), while direct `/task/<id>` navigation and mobile viewports (`< 768px`) SHALL render the same Meteor card-based task detail layout. The detail view SHALL place the task completion circle on the right edge of the title card, provide direct planned date/time/deadline/repeat editing without English timezone names and bidirectional Waitlist 4-quadrant category switching when undated, provide inline absolute-time and device-scope reminder controls (`不提醒 / 普通通知 / 紧急闹钟` and `仅本客户端 / 同步可接收端`, plus shared-project `紧急推送`) writing directly to `db.reminders`, provide saved/Amap/built-in location search with map point picking and text-only venue saving without triggering unsolicited browser geolocation errors, and render a compact normal-flow comments and activity card at the bottom without artificial blank spacer gaps.

#### Scenario: Clicking a task on desktop opens the right-side Meteor detail drawer with inline absolute reminder and location cards
- **WHEN** a user on a desktop Meteor build clicks a task from Today, Calendar, Lists, or Waitlist
- **THEN** the floating right-side Meteor detail drawer opens beside the list with a right-side completion circle, inline `[不提醒 | 普通通知 | 紧急闹钟]` and `[仅本客户端 | 同步可接收端]` reminder controls, clean Chinese schedule/Waitlist pills, location search/map picker without browser geolocation errors, and a compact bottom comment box

### Requirement: Deterministic single-level sub-page back navigation, unified sky-blue headers, and personal/collaboration draft isolation
In Meteor stable builds, secondary list and collaboration views (`分给我的`, `待跟进`, `项目动态`, `近期安排`, `待安排`, `已完成`, `回收站`, projects, and labels) SHALL NOT render `<ViewsCrumb>` (`视图 ›`) links or legacy `打开收件箱` / `打开随时可做` empty-state buttons, SHALL display a single-level back action returning directly to their parent hub (`协作`, `清单`, or `今天`), SHALL share a uniform sky-blue-tinted frosted top header bar height, horizontal alignment, and balanced secondary title scale on a default sky-blue Meteor workspace palette (preserved across overlay and onboarding unmount), and SHALL isolate unconfirmed inline bottom capture drafts between personal Today and Collaboration views.

#### Scenario: Opening Collaboration Assigned-to-me shows single-level back to Collaboration without Views breadcrumb or personal draft leakage
- **WHEN** a user leaves an unconfirmed personal capture draft on Today and navigates to `协作 -> 分给我的`
- **THEN** the header displays `分给我的` with a single back action returning directly to `协作` (with no `视图 ›` link and no `打开收件箱` button), uses the same uniform sky-blue top header bar height and title scale as `待跟进` and `待安排`, and the bottom collaboration capture bar starts clean without showing the personal Today draft

### Requirement: De-crowded mobile calendar grid and slimmer mobile AI bar
On viewports narrower than `768px`, `MeteorCalendarView` SHALL render month day cells with day numbers and compact category-colored dot indicators instead of truncated text chips while preserving distinct whole-day vs partial-task selection highlights, SHALL display a right-side completion circle on the selected-day agenda list (showing selection checkboxes when multi-select is active), and SHALL render an inset, reduced-height bottom AI / Calendar Agent input bar with mobile-appropriate placeholder copy.

#### Scenario: Viewing the Meteor Calendar on a 390px phone viewport
- **WHEN** a user opens `日历` on a `390×844` mobile viewport with scheduled tasks
- **THEN** month cells display clean day numbers and colored dots without clipped single-letter text chips, the selected day's agenda rows expose a right-side completion circle, and the bottom Calendar Agent bar sits inset from screen edges with concise mobile placeholder text

### Requirement: Automatic disabling of upstream mobile Native screens in Meteor builds
In Meteor builds (`VITE_METEOR_PHONE=1` or `VITE_METEOR_DESKTOP=1`), `ShellChannelHost` SHALL emit `ready` once task counts load without waiting for classic `ot:list-ready`, and whenever a mobile or tablet native shell reports `frame` with `setting: true`, `hosted: true`, or `sidebar: true`, the page SHALL automatically send `frame-setting: { on: false }` once per hosted state so official OpenTodo 1.24+ iOS and Android clients persist Native screens off and restore Meteor's unified mobile/tablet interface without manual user intervention or ping-pong loops. Default non-Meteor OpenTodo builds SHALL keep upstream native frame hosting unchanged.

#### Scenario: Official iOS 1.24+ app opens Meteor with Native screens enabled by default
- **WHEN** an official iOS or Android OpenTodo client with `frame` capability sends `frame: { setting: true, hosted: true }` to a Meteor build
- **THEN** the page immediately emits `frame-setting: { on: false }` once, does not re-emit on duplicate hosted events, and returns to Meteor presentation as soon as the shell replies `frame: { setting: false, hosted: false }`

### Requirement: Resilient desktop updater with separated timeouts, hedged mirror fallback, and live progress
The Meteor desktop updater SHALL separate the manifest check timeout (`25 s`) from the package download timeout (`300 s`), stream throttled Chinese progress updates (`checking`, `downloading`, `verifying`, `installing` with percentage, MB counters, and a progress bar) to the Preferences panel (persisted across panel reopen), and automatically hedge downloads from the primary workshop URL with the paired allowlisted GitHub Release signed package URL when primary fails or remains slow/stalled after `10 s` (without cancelling primary early). Every downloaded payload MUST pass Ed25519 signature and signed-version verification before installation.

#### Scenario: Slow primary route triggers hedged GitHub Release mirror with live progress
- **WHEN** a desktop user starts an update and the primary workshop download progresses below `350 KB/s` after `10 s` while below `70%` complete
- **THEN** the updater starts the allowlisted GitHub Release mirror in parallel without discarding primary progress, updates the Preferences panel with monotonic percentage and MB progress, installs whichever stream finishes and verifies its Ed25519 signature first, and aborts the slower stream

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

### Requirement: Full-bleed mobile status-bar sky artwork and scroll-reactive frosted backdrop
In Meteor builds, the `Masthead` mountain and sky artwork (`DawnArt`) SHALL render full-bleed from the top viewport edge (`y = 0`) behind the mobile status bar and Dynamic Island without an opaque flat status-bar band at rest (`[data-status-bar-backdrop]` at `opacity: 0`), fading in a translucent frosted status-bar backdrop only while `[data-main-scroller][data-meteor-home]` is scrolled past `18 px`, while keeping an upward overscroll sky extension above `y = 0` so downward rubber-band pull never exposes an unstyled gap.

#### Scenario: Mobile lists and today views render starry night sky seamlessly behind the Dynamic Island
- **WHEN** a user opens `今天` or `清单` on a coarse-pointer mobile viewport (`--safe-top > 0`) at scroll position `0`
- **THEN** `[data-status-bar-backdrop]` has `opacity: 0`, `svg.mt-land` starts at `y = 0` filling behind the status bar and Dynamic Island with no horizontal seam, and scrolling down past `18 px` fades `[data-status-bar-backdrop]` to `opacity: 1`

### Requirement: Multimodal image capture with graceful unsupported-model handling
Meteor smart capture (`POST /api/meteor/parse`) and the Calendar Management Agent (`POST /api/meteor/calendar-agent`) SHALL accept up to 4 client-prepared images (JPEG, PNG, WebP, or GIF, at most 3.75 MB each, held in memory only and never logged or stored) alongside optional text, forward them as multimodal `image_url` blocks to the user's connected Meteor API model, and return HTTP `422` with error code `images_unsupported` when the selected model refuses image inputs. In the UI, receiving `images_unsupported` SHALL preserve the user's draft text and attached images and present a Chinese notice with a one-click navigation action to switch to a vision-capable model.

#### Scenario: Uploading a timetable screenshot against a text-only model prompts switching models without losing the draft
- **WHEN** a user attaches a timetable image in Meteor capture or Calendar Agent and submits while connected to a model that rejects `image_url` payloads
- **THEN** the server returns HTTP `422` (`images_unsupported`), the client keeps the attached image and typed text intact, and displays a Chinese error notice offering a direct button to open Meteor AI model settings

### Requirement: Recurring schedule extraction, odd/even week batch controls, and relative repeating reminders
Meteor smart capture and Calendar Agent creation SHALL extract canonical OpenTodo `recurrence` rules (supporting daily, weekday, weekly, biweekly/odd-even weeks, end dates `until YYYY-MM-DD`, and `for N times`) for up to 60 items per batch so timetables and fixed routines are saved as one repeating task row per recurring slot rather than expanding into hundreds of duplicate rows. Capture review SHALL offer batch controls to adjust the starting week, switch between open-ended repetition and a fixed number of weeks (`until`), and apply relative offset reminders (`kind: 'relative'`) across repeating drafts; both capture saving and Meteor Task Detail SHALL persist reminders on repeating tasks as `kind: 'relative'` so notifications and urgent alarms carry over to every occurrence.

#### Scenario: Importing odd/even week courses with an 8-week span creates repeating series with relative reminders
- **WHEN** a user reviews extracted weekly and odd/even biweekly courses and sets the batch span to 8 weeks with a 15-minute pre-class reminder
- **THEN** each course is saved as a single task with its canonical `recurrence` rule bounded by the 8-week `until` date and a `kind: 'relative'` reminder (`offset_minutes: -15`) rather than generating separate rows per week or one-shot absolute reminders

### Requirement: Projected recurring occurrences in Meteor Calendar and Today with Agent batch recurrence edits
Meteor Calendar (`MeteorCalendarView`) and Today (`meteorAgenda`) SHALL project future dates of active repeating tasks dynamically via `occurrencesInRange` with a repeat indicator without writing extra task rows. The Calendar Management Agent SHALL expose each series' canonical `recurrence` (for up to 80 contextual tasks), resolve selected days containing projected occurrences to their underlying editable series, and support structured `set_recurrence` and `set_reminder` workflow operations with confirmation preview and single-step short-window rollback.

#### Scenario: Batch-changing open-ended classes to 8 weeks via Calendar Agent and rolling back
- **WHEN** a user selects repeating classes on the calendar and instructs the Calendar Agent to limit them to 8 weeks or change their reminder lead time
- **THEN** the Calendar Agent presents a confirmation card detailing each series' before/after Chinese recurrence or reminder rule, applies the changes upon confirmation, and restores the prior recurrence rules and reminders if the user triggers rollback before any other edit

### Requirement: Scannable Meteor workspace on narrow screens

The Meteor workspace SHALL prioritise task titles, the selected day, and review summaries while keeping existing actions reachable by touch and keyboard.

#### Scenario: Open secondary task actions

- **WHEN** a person uses Today on a narrow screen
- **THEN** each editable row exposes completion and a menu reaching its existing secondary actions
- **AND** read-only tasks and projected occurrences retain their existing action restrictions.

#### Scenario: Give the agenda more room

- **WHEN** a person compacts the month grid on a phone
- **THEN** the selected week and day agenda remain visible
- **AND** the person can restore the full month with the same selected date.

#### Scenario: Compose in a shared destination

- **WHEN** the capture composer has a shared project selected
- **THEN** it gives priority to the project's name and shows the number of known members when available.

#### Scenario: Use the composer while unconnected

- **WHEN** the composer needs a model connection
- **THEN** it exposes a concise connection action and keeps local text capture available.

#### Scenario: Review an item before saving

- **WHEN** the capture review opens
- **THEN** the person can scan the timing and destination and open the existing settings as needed.

#### Scenario: Save fails while reviewing capture

- **WHEN** saving a reviewed capture produces an error
- **THEN** the error is shown next to the confirmation controls.

### Requirement: Signed web updates avoid duplicate downloads and report progress

The service worker SHALL coordinate concurrent update checks so active and installing workers do not download the same release assets simultaneously when Web Locks are available, and SHALL report throttled file-download progress to open windows.

#### Scenario: Active and installing workers check at once

- **WHEN** the active worker and an installing worker both start an update check for the same release
- **THEN** the second worker waits for the update lock, sees the committed payload hash, and reuses the staged set without re-downloading changed files.

#### Scenario: Slow link downloads changed assets

- **WHEN** a user triggers or observes a signed web update that fetches changed assets over a slow link
- **THEN** the version card displays file-download progress and the manual check remains alive while progress continues within the overall ceiling.

### Requirement: Synced relative and absolute reminder editing

For non-recurring items with a scheduled clock time, reminder editors in capture review and task details SHALL display relative lead-time controls synchronized bidirectionally with the absolute reminder date and time.

#### Scenario: Choosing a relative preset updates absolute time

- **WHEN** a user selects `30分钟前` on an item scheduled for `10:23`
- **THEN** the absolute reminder time immediately updates to `09:53` on the same date.

#### Scenario: Editing absolute time updates relative state

- **WHEN** a user changes the absolute reminder time from `10:13` to `09:23` on an item scheduled for `10:23`
- **THEN** the relative control highlights `1小时前`.

#### Scenario: Custom duration updates absolute time

- **WHEN** a user chooses `自定义` and enters `2` `小时`
- **THEN** the absolute reminder time shifts to two hours before the scheduled instant.

### Requirement: Zero horizontal page drift and proportional row typography on mobile

The Meteor workspace SHALL prevent long inline metadata (such as venue names and full street addresses) from widening task rows or enabling horizontal panning of the main page scroller, and SHALL maintain proportional task title sizing and natural full-width line wrapping even when system root text scaling (`--ot-text-scale`) is active.

#### Scenario: Long location address truncates within the task row without horizontal page scroll
- **WHEN** an agenda row on a `390px` mobile screen displays a long venue and street address in `.mt-place`
- **THEN** the location truncates with an ellipsis inside `.mt-words` without overlapping the row menu or completion toggle, and the main scroller's horizontal scroll width equals its viewport client width (`scrollLeft` remains `0`)

#### Scenario: System text scaling preserves title hierarchy and full-line wrapping
- **WHEN** the root document carries `--ot-text-scale: 1.35` on an iOS device and Today renders a 10-character Chinese task title
- **THEN** the task title remains smaller than the `20px` section heading, aligns proportionally with its row timestamp, and uses the full available title column before wrapping rather than breaking prematurely mid-line

### Requirement: Chinese compound address fallback, text-only location navigation, and clean mobile map attribution

Meteor place search (`/api/meteor/places/search`) SHALL fall back cleanly for Chinese compound venue strings and full street addresses when the built-in geocoder returns zero exact hits, task detail location cards SHALL keep external map search and coordinate completion available for text-only locations, draft location confirmation SHALL clearly distinguish matched coordinates from text-only saves, and mobile embedded maps SHALL render a single non-tiled attribution icon.

#### Scenario: Compound Chinese venue and street address resolves to road-level coordinates without Amap key
- **WHEN** a user without a personal Amap key searches `萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）` and Photon returns zero hits for the full string
- **THEN** `/api/meteor/places/search` parses the venue name and embedded Chengdu address, falls back to the city and street (`成都 玉双路`), filters out wrong-city hits, and returns an approximate candidate with `name: "萍姐火锅·公路夜市(总店)"`, `address: "四川省成都市成华区玉双路9号3栋1层"`, valid `lat`/`lon`, and `approximate: true`

#### Scenario: Text-only location in task detail offers external map search and one-tap coordinate completion
- **WHEN** a user opens `MeteorTaskLocationCard` for a task whose saved location has text only (`lat`/`lon` absent)
- **THEN** the card indicates that no map coordinates are attached, provides `补全地图定位` to open the pre-filled location picker, and keeps `在地图中打开` available via a search link

#### Scenario: Draft confirmation avoids premature text-only saves and badges coordinate status
- **WHEN** a detected location is still resolving or returns zero remote candidates on `DraftLocationBar`
- **THEN** the confirm button waits while geocoding is in flight, explicitly labels text-only fallback when no coordinates match, displays `附近道路定位 · 可点地图微调` for approximate fallback candidates, and keeps remote place lookup enabled for non-encrypted All Workspaces / local capture while omitting cross-workspace history bias

#### Scenario: Mobile embedded map renders a single non-tiled attribution button
- **WHEN** an embedded `LocationMap` renders on a coarse-pointer mobile viewport (`390px`)
- **THEN** `.maplibregl-ctrl-attrib-button` stays `24×24px` with `background-repeat: no-repeat` instead of stretching to `44×44px` and tiling into a 2×2 icon grid
