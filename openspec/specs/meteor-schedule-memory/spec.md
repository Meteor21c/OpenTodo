# meteor-schedule-memory Specification

## Purpose

Keep confirmed planning preferences consistent across the owner’s devices. Learn only from deliberate local corrections and share a small, permitted subset with Meteor planning on request.

## Requirements

### Requirement: Private memory across devices
Confirmed schedule rules and suppressions SHALL be personal, editable offline, synced as independent rows with encrypted content for encrypted accounts and convergent edits and deletion markers. Users SHALL be able to view the source, validity, sharing state, pause, delete, undo, and export confirmed rules.

#### Scenario: A second device catches up
- **WHEN** a phone saves a rule offline while the desktop edits another rule
- **THEN** both converge after sync without sharing with collaborators, and an ordinary stale edit cannot clear a deletion

### Requirement: Learn only from deliberate feedback
The device SHALL collect bounded local evidence for supported personal corrections without a model call. Repetition alone, automatic values and shared content SHALL NOT confirm preferences. Proposals require confirmation, allow dismissal and suppression and stay local until confirmed. Confirmed rules and suppression SHALL sync like other rules once online.

#### Scenario: Repeated edits
- **WHEN** independent qualifying manual estimates repeatedly agree on different days
- **THEN** a reversible suggestion appears without altering tasks or sending evidence to a model

### Requirement: Selective planning
The app SHALL apply confirmed rules valid on the planned day, respect current instructions and timetable exceptions, and keep writes subject to review. Offline use SHALL rely only on local data and use converged rules after sync. Both Meteor requests SHALL allow at most three relevant typed preferences for authorized planning only, never the whole collection, raw evidence, or an extra inference.

#### Scenario: Scoped planning
- **WHEN** a rule is expired, paused, excluded for this request, or the user disables sharing, selects only specified data or uses quick mode
- **THEN** excluded preferences never reach the model and the normal capture flow remains available

#### Scenario: One-time exception
- **WHEN** a user provides a different duration for a single task
- **THEN** the confirmed default is not overwritten and time collisions remain visible before saving
