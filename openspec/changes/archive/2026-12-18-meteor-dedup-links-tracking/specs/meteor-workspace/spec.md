## ADDED Requirements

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
