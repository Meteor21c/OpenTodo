## ADDED Requirements

### Requirement: Detached background AI capture and calendar-agent jobs
The server SHALL expose detached in-memory background job routes (`POST /api/meteor/parse/jobs`, `GET /api/meteor/parse/jobs/{id}`, `DELETE /api/meteor/parse/jobs/{id}`, and matching `/api/meteor/calendar-agent/jobs` routes) whose upstream model calls execute independently of the upload HTTP connection, lift the synchronous route write deadline past the default 60-second server timeout, enforce strict per-user and per-connection isolation, discard input images immediately after model completion, and expire completed jobs from memory after 10 minutes without writing to disk.

#### Scenario: Upload disconnects or mobile network blips while model finishes
- **WHEN** a client submits a capture request via `POST /api/meteor/parse/jobs`, receives `202` with a `jobId`, experiences a transient network interruption during polling, and polls `GET /api/meteor/parse/jobs/{id}` once connectivity returns
- **THEN** the server continues running the model call to completion and returns the completed drafts without cancelling upstream or wasting billing

#### Scenario: Explicit user cancellation stops upstream work
- **WHEN** the user triggers cancellation and the client sends `DELETE /api/meteor/parse/jobs/{id}`
- **THEN** the server cancels the job's upstream context and reports the job as canceled

#### Scenario: Cross-user isolation on job routes
- **WHEN** another authenticated user attempts `GET` or `DELETE` on someone else's `jobId`
- **THEN** the server responds with `404`

### Requirement: Cross-page persistent organizing state and accurate failure hints
Switching pages inside the application (including between Today, Calendar, Lists, Collaboration, Settings, and task detail) SHALL NOT cancel an in-flight AI capture or calendar-agent job. While away from the active composer, a compact floating status pill SHALL show live background progress, reconnecting state, explicit stop, and one-tap review opening upon completion. Only HTTP `422` (`images_unsupported`) SHALL attribute failure to missing vision support; network interruption and timeout errors SHALL report distinct, accurate Chinese hints.

#### Scenario: Switching from Today to Collaboration preserves in-flight capture
- **WHEN** the user submits an AI capture on Today and immediately navigates to Collaboration or Lists
- **THEN** the capture job continues running without aborting, a floating progress pill remains visible, and tapping the pill once complete opens the review sheet with the returned drafts

#### Scenario: Network error does not misreport unsupported vision model
- **WHEN** an image capture fails due to network timeout or unreachable server rather than HTTP `422`
- **THEN** the UI reports a timeout or network interruption message rather than claiming the model does not support image recognition
