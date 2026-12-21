## ADDED Requirements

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
