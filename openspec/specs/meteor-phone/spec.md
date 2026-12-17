# meteor-phone Specification

## Purpose
Touch navigation and reviewed capture on phones using the Meteor distribution.

## Requirements

### Requirement: Owner phone home

The owner SHALL see a usable phone Today with live appointments, completion and reminders and SHALL retain access to other OpenTodo screens.

#### Scenario: Review a day

- **WHEN** the owner opens Today at phone width without the optional native frame
- **THEN** the page shows only real workspace data, distinguishes alarm times from task times, and can show another day, a month, labels or the classic list

#### Scenario: Offline completion

- **WHEN** the user completes an editable task offline
- **THEN** the normal undoable operation is stored locally and syncs when the device reconnects

### Requirement: Review before committing

A phone capture SHALL keep local parsing and explicitly requested AI separate, provide editable drafts and only write upon confirmation.

#### Scenario: Alarm review

- **WHEN** a timed draft has an urgent reminder with a lead time
- **THEN** the preview shows the computed firing time and updates it when edited, without contacting the model again or writing any task before confirmation

#### Scenario: Private mode

- **WHEN** the account is encrypted or the device is offline
- **THEN** local capture is still available and the UI does not offer a remote parser
