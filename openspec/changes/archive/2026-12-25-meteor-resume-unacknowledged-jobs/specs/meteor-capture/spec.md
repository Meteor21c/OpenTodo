## MODIFIED Requirements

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
