## ADDED Requirements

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
