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

The Meteor desktop SHALL preserve the main page, edits and session while an independent unprivileged window handles the registered authorization and its embedded verification. It SHALL never open a verification subframe as a browser tab. Offline failure SHALL leave the calendar available. Only the originating session can complete the existing exchange. No new state is synchronized.

#### Scenario: Sign in or cancel

- **WHEN** a user starts one-click login and completes or denies authorization
- **THEN** the provider cannot use desktop commands, the callback uses the original session, the login window closes and the calendar refreshes connection status in place

#### Scenario: Dismiss, fail or retry

- **WHEN** the user closes the login window, the connection fails, or the callback is invalid
- **THEN** the original calendar stays usable, pending edits remain in place and the user can retry without a new grant being inferred

#### Scenario: Unsupported host

- **WHEN** an older desktop without the separate login window loads the new interface
- **THEN** it offers an upgrade or browser route without navigating the main window to the provider
