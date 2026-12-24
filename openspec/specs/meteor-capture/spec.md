# meteor-capture Specification

## Purpose
Defines Meteor smart capture parsing resilience, duplicate detection accuracy, memory photo retention, and multi-round review refinement behavior across desktop and mobile clients.

## Requirements

### Requirement: Precision duplicate detection and create-by-default
Duplicate matching SHALL treat two tasks that both carry explicit clock times (`HH:mm`) more than 30 minutes apart, or that carry distinct recurrence rules or week parities, as separate events rather than duplicates. When genuine duplicates are detected, the review SHALL default their action to `create` with a visible duplicate warning and provide a batch action bar to switch all duplicates between create, skip, and update.

#### Scenario: Multiple same-day sessions with identical title at different clock times
- **WHEN** a batch contains `初一23班生物课` on `2026-12-28` at `08:00`, `18:40`, and `19:40`
- **THEN** none of the three items is marked `duplicate` and all three default to `create`

#### Scenario: Genuine duplicate defaults to create with batch toggle
- **WHEN** a draft matches an earlier draft or existing task with similar title on the same day within 30 minutes (or both all-day)
- **THEN** the item is marked `duplicate` with default action `create` and a top-level batch bar lets the user switch all duplicates to skip or create in one tap

### Requirement: Silent server-side self-repair for AI capture
The service SHALL locally normalize recoverable responses before at most one bounded text-only model repair for malformed output. It SHALL NOT repair missing information, explicit refusal, truncation, unrelated input, upstream errors or a valid question. Offline clients retain the input and last review. No failure or repair writes data, and explicitly accepted changes converge through normal ops.

#### Scenario: Broken round-1 JSON silently repaired on retry
- **WHEN** the first attempt is invalid without truncation and a single permitted repair returns valid drafts
- **THEN** the service returns the validated drafts without a second user submission or repeated image upload

#### Scenario: An image extraction returns malformed JSON
- **WHEN** a versioned capture cannot be fixed locally and a format correction is justified within the remaining budget
- **THEN** at most one repair is attempted without reattaching the image, and an incomplete table is not represented as complete

### Requirement: Multi-round refinement and photo retention in capture review
The capture review flow SHALL keep attached photos in memory across parsing, multi-round refinement, and returning to 「编辑原文」, clearing them only after save completes or the draft is discarded. Users SHALL be able to send follow-up modification instructions inside 「确认安排」 to generate additional selectable rounds (`第 1 轮`, `第 2 轮`, ...), see optional clarifying prompts only when input is genuinely ambiguous, compare rounds in multi-column layout (side-by-side on wide screens, swipeable columns with round tabs on narrow screens), and confirm explicitly which round is adopted (`采用第 X 轮结果`).

#### Scenario: Returning to edit keeps attached photos
- **WHEN** the user uploads a timetable photo, parses it into 「确认安排」, and taps 「编辑原文」
- **THEN** both the original text and attached photo thumbnails remain present in the composer

#### Scenario: Multi-round refinement and round adoption
- **WHEN** the user sends a follow-up instruction in 「确认安排」 to create Round 2 and confirms saving
- **THEN** both Round 1 and Round 2 remain selectable, confirming prompts `采用第 2 轮结果`, and saving commits Round 2's drafts and clears the memory photo vault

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

### Requirement: Clarify without fabricating tasks
When AI is enabled, eligible capture, calendar and desktop text requests and AI refinements SHALL reach the configured model in every mode. The model SHALL judge sufficiency using only authorized material, acknowledge known changes and ask for essential missing information. Clients SHALL distinguish model questions from local checks, wait for preparing attachments, guard stale selections and support photo, paste, text-only, quick reply and permitted selected-source continuations in the main app. A validated question with zero tasks SHALL have no save action. Unqualified empty lists SHALL fail. Errors SHALL preserve input without silent fallback. Explicit local use and encrypted use stay local. Offline AI input waits for explicit retry. Only accepted unambiguous drafts converge through existing ops.

#### Scenario: Sending from a focused mobile composer
- **WHEN** a person taps a composer or reply button while its textarea is focused
- **THEN** the mobile navigation cannot move the target before the click, and a single send starts a single job

#### Scenario: A referenced timetable is absent
- **WHEN** AI receives a change request referring to a missing timetable in Quick, Check or Plan
- **THEN** the model can summarize the known changes and ask for missing times or reminders, without a fabricated draft, and a reply preserves the request

#### Scenario: Complete text mentions several periods
- **WHEN** an AI submission lists courses and times or asks for a reminder to send a timetable
- **THEN** the model can return drafts without an attachment and Quick excludes existing schedules

#### Scenario: Local warning and failed model call
- **WHEN** an explicitly local request lacks source material or a selected source is unavailable
- **THEN** the warning is identified as local and no model request is made
- **AND** a failed AI request cannot silently produce a local warning or draft

#### Scenario: Text adjustment of pending reminders
- **WHEN** a user asks AI to adjust reminders for pending drafts
- **THEN** the model interprets the instruction, the resulting preview remains unsaved, and explicit manual controls still work locally

#### Scenario: A complete reminder mentions a timetable
- **WHEN** the user asks to be reminded to send a timetable
- **THEN** entry proceeds without requesting the timetable

### Requirement: Limit work and sharing by mode
Both entries SHALL permit automatic or explicit quick, check and plan modes. Quick shares only supplied material and required date context. Check shares at most five permitted candidates and plan shares at most twelve relevant summaries for a day or an explicit horizon of up to seven days. Selection and privacy limits SHALL apply at final serialization. Unsupported model options SHALL be omitted. No cloud context is required offline. No choice creates a mutation and accepted changes converge through the op log.

#### Scenario: Sharing is restricted
- **WHEN** a quick, selection-only or hidden-location operation is sent
- **THEN** unrelated projects, location history and out-of-scope items are excluded and the disclosure reflects the actual payload

### Requirement: Safe job recovery
The service SHALL reuse a job within its retention window for the same user, connection, route and operation ID. A client SHALL use synchronous compatibility only on a missing initial route, never after obtaining an ID. Offline reconnection resumes a job without new inference. Jobs have no synced effect, and accepted changes converge through existing ops. If an upload acknowledgement is lost the client SHALL look up the original operation without posting the input again. It SHALL distinguish missing acknowledgements, interrupted polling and provider timeouts, allow more time for image uploads and slow detached responses, and keep explicit cancellation.

#### Scenario: An expired job is polled
- **WHEN** polling returns 404 for a known job ID
- **THEN** the client reports expiration and makes no synchronous submission

#### Scenario: The initial acknowledgement is lost
- **WHEN** an image or text submission may have reached the server but its acknowledgement is unavailable
- **THEN** the client looks up the same operation and retrieves the original result or reports an unconfirmed submission
- **AND** neither lookup nor reconnection posts the payload or creates another model request

#### Scenario: An operation belongs to another scope
- **WHEN** the caller has a different account, grant, route or encryption state
- **THEN** no result is disclosed or canceled and no new job is started

#### Scenario: A slow result becomes available
- **WHEN** a job is still running after 130 seconds or the device returns to the foreground while the result is retained
- **THEN** the client can still receive the original result without another submission
- **AND** only a timeout reported by the service is described as a model timeout

#### Scenario: A long-running job on a mobile connection
- **WHEN** the server keeps reporting a pending result
- **THEN** the client reduces its polling frequency as the wait grows
- **AND** foregrounding the page or reconnecting still triggers an immediate check

### Requirement: Review conflicts and plans locally
The client SHALL check half-open intervals including recurring exceptions and batch conflicts independently of semantic duplicates, label estimates and distinguish deadlines. It SHALL offer local scheduling choices, preserve fixed and read-only events and preview changes including time and missing capacity before explicit acceptance. Local review works offline. Only authorized accepted changes converge through the op log.

#### Scenario: Consecutive events
- **WHEN** one appointment ends exactly at the start of the next
- **THEN** they do not overlap but a plan can still flag insufficient travel time

### Requirement: Optional weather and travel guidance
Planning SHALL automatically use permitted relevant places for weather and routes without GPS or another permission prompt. Location resolution, weather and route requests SHALL use authenticated demo-denied map endpoints and only required provider inputs. Show source and forecast coverage, permit correcting or skipping an origin and comparing modes, preview and undo a time change, and ignore obsolete results. Offline or unavailable data SHALL leave basic scheduling available. Lookups cannot mutate tasks. Accepted changes converge via normal ops.

#### Scenario: Unauthorized weather or route call
- **WHEN** any planning map endpoint is requested without authentication or by a restricted demo account
- **THEN** no provider is contacted and access is denied

#### Scenario: Provider failure or invalid weather or route request
- **WHEN** any planning endpoint receives invalid input, lacks configuration or cannot verify a result
- **THEN** no fabricated result is returned and the review remains usable
