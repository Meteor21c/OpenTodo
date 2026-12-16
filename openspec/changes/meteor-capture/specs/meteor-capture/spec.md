## ADDED Requirements

### Requirement: Review several Chinese tasks
The app SHALL let a person review, edit and confirm proposed tasks, including a category, notes, a due date or time and a normal or urgent relative reminder. Local parsing SHALL work offline. Confirmed writes SHALL converge through the usual operation log after reconnection.

#### Scenario: A timed task and a date-only task
- **WHEN** a person enters a Chinese meeting with a reminder and a separate task for Friday
- **THEN** the review shows distinct editable drafts before anything is saved

#### Scenario: No network
- **WHEN** the device is offline or the provider fails
- **THEN** the preview uses local rules and identifies the fallback

### Requirement: Optional remote suggestions
POST /api/meteor/parse SHALL accept only a consenting, authenticated owner session or app grant on a standalone unencrypted account. It SHALL return bounded draft data without modifying the account. Without a network the app SHALL skip remote suggestions. Suggestions alone SHALL never synchronize.

#### Scenario: Access denied
- **WHEN** a visitor, a regular bearer token, a demo account or an encrypted account tries remote suggestions
- **THEN** the server refuses the request before contacting the provider

#### Scenario: Provider error
- **WHEN** the configured provider times out, returns malformed output or rejects a request
- **THEN** the server returns a generic error without echoing the input, credentials or provider response

#### Scenario: Personal preferences
- **WHEN** a person chooses a default lead and marks a particular task as urgent
- **THEN** the review preserves the per-task overrides and the saved reminder synchronizes normally
