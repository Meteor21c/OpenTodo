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
