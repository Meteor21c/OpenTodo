## ADDED Requirements

### Requirement: Scannable Meteor workspace on narrow screens

The Meteor workspace SHALL prioritise task titles, the selected day, and review summaries while keeping existing actions reachable by touch and keyboard.

#### Scenario: Open secondary task actions

- **WHEN** a person uses Today on a narrow screen
- **THEN** each editable row exposes completion and a menu reaching its existing secondary actions
- **AND** read-only tasks and projected occurrences retain their existing action restrictions.

#### Scenario: Give the agenda more room

- **WHEN** a person compacts the month grid on a phone
- **THEN** the selected week and day agenda remain visible
- **AND** the person can restore the full month with the same selected date.

#### Scenario: Compose in a shared destination

- **WHEN** the capture composer has a shared project selected
- **THEN** it gives priority to the project's name and shows the number of known members when available.

#### Scenario: Use the composer while unconnected

- **WHEN** the composer needs a model connection
- **THEN** it exposes a concise connection action and keeps local text capture available.

#### Scenario: Review an item before saving

- **WHEN** the capture review opens
- **THEN** the person can scan the timing and destination and open the existing settings as needed.

#### Scenario: Save fails while reviewing capture

- **WHEN** saving a reviewed capture produces an error
- **THEN** the error is shown next to the confirmation controls.
