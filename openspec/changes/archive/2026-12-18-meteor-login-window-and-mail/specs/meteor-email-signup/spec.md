## ADDED Requirements

### Requirement: Recognizable verification mail

The Meteor signup sender SHALL provide a readable HTML message with the app icon and a plain text alternative. It SHALL not require remote resources, reveal credentials in the subject or change any sync behavior. A delivered message SHALL remain readable without a network connection.

#### Scenario: Read and copy

- **WHEN** someone opens a new signup message on a phone or computer
- **THEN** they can copy the six digits together, see the expiration time and return instructions, and read a warning against sharing the code even if images are blocked

#### Scenario: Existing account

- **WHEN** a signup request concerns an existing address
- **THEN** both representations tell the recipient to sign in with their existing account without giving a verification code or changing their credentials
