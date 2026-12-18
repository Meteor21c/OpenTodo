## ADDED Requirements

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
