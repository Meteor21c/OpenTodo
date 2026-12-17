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

### Requirement: Authorize from an official mobile client

The Meteor interface in the standard iOS and Android shells SHALL start personal authorization through a same-origin server redirect, using only the existing authenticated session and a valid pending state. The continuation SHALL never issue a new grant, send task data, or accept a user-specified destination. The normal browser and desktop flows SHALL remain available. Offline attempts SHALL leave the local calendar usable.

#### Scenario: Connect from the phone

- **WHEN** a person starts a login in the official mobile app
- **THEN** the calendar redirects its WebView to the registered provider with the original S256 challenge so the shell can handle verification, allow exit, and return the callback to the originating session

#### Scenario: Reject a different session or expired attempt

- **WHEN** the continuation is requested with the wrong session, stale, duplicate or incorrect state, or extra query fields
- **THEN** it does not redirect to a provider, exchange a code or change a saved connection

#### Scenario: Use a supported phone without URLSearchParams.size

- **WHEN** a supported WebView exposes the search parameter iterator but no size property
- **THEN** a valid login still starts and extra or repeated parameters are still rejected
