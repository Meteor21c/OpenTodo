## ADDED Requirements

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
