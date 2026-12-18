## MODIFIED Requirements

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
