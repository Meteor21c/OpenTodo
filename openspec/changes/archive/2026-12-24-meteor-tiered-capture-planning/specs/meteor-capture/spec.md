## MODIFIED Requirements

### Requirement: Silent server-side self-repair for AI capture
The service SHALL locally normalize recoverable responses before at most one bounded text-only model repair for malformed output. It SHALL NOT repair missing information, explicit refusal, truncation, unrelated input, upstream errors or a valid question. Offline clients retain the input and last review. No failure or repair writes data, and explicitly accepted changes converge through normal ops.

#### Scenario: Broken round-1 JSON silently repaired on retry
- **WHEN** the first attempt is invalid without truncation and a single permitted repair returns valid drafts
- **THEN** the service returns the validated drafts without a second user submission or repeated image upload

#### Scenario: An image extraction returns malformed JSON
- **WHEN** a versioned capture cannot be fixed locally and a format correction is justified within the remaining budget
- **THEN** at most one repair is attempted without reattaching the image, and an incomplete table is not represented as complete

## ADDED Requirements

### Requirement: Clarify without fabricating tasks
Capture and calendar SHALL ask for an explicitly missing source before model, history or map access, wait for preparing attachments and support supplying a photo, text or a chosen existing source. A versioned result MAY contain a validated question with zero tasks. An unqualified empty list SHALL fail. Errors SHALL preserve input and offer explicit alternatives without silent fallback. Offline and encrypted use remains local. Only accepted unambiguous drafts converge through existing ops.

#### Scenario: A referenced timetable is absent
- **WHEN** a user asks to move a period from an absent pictured timetable
- **THEN** review shows a waiting question, no tasks and no save, and continuation retains the change request

#### Scenario: A complete reminder mentions a timetable
- **WHEN** the user asks to be reminded to send a timetable
- **THEN** entry proceeds without requesting the timetable

### Requirement: Limit work and sharing by mode
Both entries SHALL permit automatic or explicit quick, check and plan modes. Quick shares only supplied material and required date context. Check shares at most five permitted candidates and plan shares at most twelve relevant summaries for a day or an explicit horizon of up to seven days. Selection and privacy limits SHALL apply at final serialization. Unsupported model options SHALL be omitted. No cloud context is required offline. No choice creates a mutation and accepted changes converge through the op log.

#### Scenario: Sharing is restricted
- **WHEN** a quick, selection-only or hidden-location operation is sent
- **THEN** unrelated projects, location history and out-of-scope items are excluded and the disclosure reflects the actual payload

### Requirement: Safe job recovery
The service SHALL reuse a job within its retention window for the same user, connection, route and operation ID. A client SHALL use synchronous compatibility only on a missing initial route, never after obtaining an ID. Offline reconnection resumes a job without new inference. Jobs have no synced effect, and accepted changes converge through existing ops.

#### Scenario: An expired job is polled
- **WHEN** polling returns 404
- **THEN** the client reports expiration and makes no synchronous submission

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
