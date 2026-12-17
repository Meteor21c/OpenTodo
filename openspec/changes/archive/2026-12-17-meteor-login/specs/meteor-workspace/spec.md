## ADDED Requirements

### Requirement: Personal Meteor API authorization
An enabled server SHALL let a signed-in user connect a separate Meteor API account through a registered S256 PKCE flow. The provider SHALL approve one group and one text model. The calendar SHALL protect grants per account and never expose a bearer credential in client state, exports or sync.

#### Scenario: Approval
- **WHEN** the person starts login and approves a group and model on the trusted provider
- **THEN** the same signed-in account can see the selection and use it for capture and the assistant subject to consent

#### Scenario: Rejection or replay
- **WHEN** approval is denied, expired, replayed, or returned to another session
- **THEN** no existing connection is replaced and no model is called

### Requirement: Manage personal AI without changing site settings
The connection page SHALL show how to replace and revoke the selection. Personal use SHALL preserve encryption gates and the existing review-before-save workflow.

#### Scenario: Unlink
- **WHEN** a signed-in user removes their connection
- **THEN** its grant is revoked and removed without changing another user's choices or operator settings

#### Scenario: Unavailable provider
- **WHEN** the grant is unavailable, the account is encrypted, or the device is offline
- **THEN** capture remains usable locally without silently charging a different account
