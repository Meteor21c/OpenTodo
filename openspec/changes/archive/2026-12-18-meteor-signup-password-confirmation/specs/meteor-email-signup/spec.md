## ADDED Requirements

### Requirement: Confirm new registration passwords

Meteor registration SHALL require two identical password entries before requesting an email code or creating an account through an invitation. The check SHALL work offline. Confirmation text SHALL stay on the current form without transmission, application storage or synchronization. No cross-device merge is required.

#### Scenario: Omitted or different password

- **WHEN** someone submits with an empty confirmation or entries that differ, including by whitespace
- **THEN** the form identifies the confirmation field, allows correction and sends no registration request

#### Scenario: Corrected entries

- **WHEN** both entries match and meet the existing password rules
- **THEN** signup uses the existing single-password request and an email code can be verified or resent without an additional password prompt

#### Scenario: Inspect a password

- **WHEN** someone uses either password's visibility control with a pointer or keyboard
- **THEN** only the selected entry switches between masked and readable text without changing the value or submitting the form

#### Scenario: Leave registration

- **WHEN** the page is hidden or the visitor returns to the password step
- **THEN** both entries are masked and switching to login requires only the existing account password
