# meteor-desktop-client Specification

## Purpose
Native desktop windows, quick capture, reminders and verified updates for the Meteor distribution.

## Requirements

### Requirement: Independent desktop session

The client SHALL run without a user-installed browser and restrict the native bridge to the configured app and local panels.

#### Scenario: Login and authorization

- **WHEN** the user follows the configured sign-in flow
- **THEN** the authorization page cannot call desktop commands and the existing session receives its callback

#### Scenario: Close and reopen

- **WHEN** the main window is closed with the tray available
- **THEN** the tray can restore the window and the global shortcut can show the capture panel

### Requirement: Reviewed capture and tray agenda

The desktop SHALL use the same scope, permissions, clock and sync operations as the web client.

#### Scenario: Submit a thought

- **WHEN** an unlocked user submits from the panel
- **THEN** authorized AI or local parsing returns an editable review, and only confirmation saves an undoable batch

#### Scenario: Offline and concurrent changes

- **WHEN** the connection drops or the active workspace changes during review
- **THEN** offline saves sync with the existing engine on reconnect, and a stale review cannot write into another workspace

#### Scenario: Complete an item

- **WHEN** a user completes an editable item from today's list
- **THEN** the shared operation updates the main window and other devices through normal sync

### Requirement: Desktop reminders and updates

The client SHALL honor the device notification switch, urgent flag, privacy and account boundaries.

#### Scenario: Reschedule and clear

- **WHEN** an eligible reminder moves, becomes ineligible or the account signs out
- **THEN** the old pending notification is replaced or cleared, with no disabled titles exposed

#### Scenario: Urgent reminder

- **WHEN** an urgent reminder becomes due while the app is running
- **THEN** the app offers a visible alert with open, dismiss and snooze actions

#### Scenario: Update

- **WHEN** an update is available
- **THEN** the client offers to update without silently replacing an active session and rejects invalid signatures

### Requirement: Keep the calendar open during authorization

The Meteor desktop SHALL use the system browser for an explicitly requested personal Meteor API login by default, with an independent unprivileged in-app window as an alternative. It SHALL preserve the original calendar, session and edits, keep verification frames in the chosen browser, and never transfer credentials between browsers. Only the originating calendar session may complete an exchange. No new state is synchronized.

#### Scenario: Sign in or cancel

- **WHEN** a person starts login or changes the personal model from a compatible desktop
- **THEN** the system browser opens the registered provider for its existing or new login, the original desktop remains usable, and a valid return refreshes the connection without navigating the calendar

#### Scenario: In-app alternative

- **WHEN** the person chooses the in-app option initially, during a wait, or after a browser launch failure
- **THEN** any browser attempt is superseded and the isolated login window supports completion, cancellation and manual close without exposing desktop commands

#### Scenario: Dismiss, fail or retry

- **WHEN** the user cancels, goes offline, signs out, closes the application, or the attempt expires or fails
- **THEN** the prior selection is preserved, a stale return cannot install a new selection and the user can retry without losing the calendar

#### Scenario: Unsupported host

- **WHEN** an older desktop loads the new interface
- **THEN** it keeps the existing in-app flow or offers an upgrade and never replaces the calendar with an external login
