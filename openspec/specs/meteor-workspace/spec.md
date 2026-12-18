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
