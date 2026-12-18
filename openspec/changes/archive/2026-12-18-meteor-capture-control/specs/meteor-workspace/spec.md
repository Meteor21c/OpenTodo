## ADDED Requirements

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
