## ADDED Requirements

### Requirement: Synced relative and absolute reminder editing

For non-recurring items with a scheduled clock time, reminder editors in capture review and task details SHALL display relative lead-time controls synchronized bidirectionally with the absolute reminder date and time.

#### Scenario: Choosing a relative preset updates absolute time

- **WHEN** a user selects `30分钟前` on an item scheduled for `10:23`
- **THEN** the absolute reminder time immediately updates to `09:53` on the same date.

#### Scenario: Editing absolute time updates relative state

- **WHEN** a user changes the absolute reminder time from `10:13` to `09:23` on an item scheduled for `10:23`
- **THEN** the relative control highlights `1小时前`.

#### Scenario: Custom duration updates absolute time

- **WHEN** a user chooses `自定义` and enters `2` `小时`
- **THEN** the absolute reminder time shifts to two hours before the scheduled instant.
