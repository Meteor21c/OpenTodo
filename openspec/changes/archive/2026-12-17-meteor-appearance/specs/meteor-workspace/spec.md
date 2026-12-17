## ADDED Requirements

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
