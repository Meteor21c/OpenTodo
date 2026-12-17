## ADDED Requirements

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
