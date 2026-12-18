## ADDED Requirements

### Requirement: Existing billing groups and truthful usage

A personal Meteor connection SHALL use an existing eligible key from a group available to its signed-in owner and the selected group's current model. The provider SHALL NOT create a key through calendar authorization or disclose the key to the calendar. The calendar SHALL distinguish the reported key limits from a wallet balance, a free plan and the calendar assistant token allowance.

#### Scenario: Select an existing group

- **WHEN** a person signs in on the provider and selects a group
- **THEN** only existing eligible billing choices and current group models are offered, and an empty selection cannot authorize or create a key

#### Scenario: Reported limits

- **WHEN** the provider supplies limits when linking or checking a connection
- **THEN** AI settings show the observation time, used and remaining amounts, percentage and available reset times for that connection only, without disclosing credentials

#### Scenario: No reported limits

- **WHEN** the provider omits limits or reports no key-specific cap
- **THEN** the account remains usable without claiming a free allowance or inventing a reset date

#### Scenario: Offline and concurrent use

- **WHEN** another device reads the connection, the app is offline, or a check finishes after the grant changed
- **THEN** reading a connection makes no external request, a stale check cannot update a replacement, and offline capture still works

#### Scenario: One decision for a group with several keys

- **WHEN** the provider finds more than one eligible key for a selected group
- **THEN** it automatically matches an existing key, names it before approval and allows changing it without requiring an extra step or offering a free cloud plan
