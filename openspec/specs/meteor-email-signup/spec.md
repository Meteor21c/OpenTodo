# meteor-email-signup Specification

## Purpose
Email verification in the Meteor sign-in window, isolated member credentials and a consistent app icon.

## Requirements

### Requirement: Self-service registration

An opted-in self-hosted instance SHALL offer email and password sign-in and verified registration without passkeys, and SHALL keep ordinary signup closed.

#### Scenario: Create an account in one window

- **WHEN** a visitor requests a code and submits it on the requesting client within ten minutes
- **THEN** the server creates one verified member with a private workspace and signs them in without a browser redirect

#### Scenario: Mail unavailable or offline

- **WHEN** the sender is unavailable or a request cannot reach the server
- **THEN** no unverified account is created and sign-in for existing accounts remains available when connected

#### Scenario: Invalid or reused confirmation

- **WHEN** the wrong address, challenge, or digits are supplied, or an expired, replaced or used code is submitted
- **THEN** it cannot create an account, and rate limits restrict guesses and repeat sends

#### Scenario: Address already registered

- **WHEN** a visitor requests a code for an existing account
- **THEN** the public response has the same shape as for a new address and the existing credentials remain unchanged

### Requirement: Account boundaries

New members SHALL have no implicit access to the operator's paid AI credentials.

#### Scenario: No grant

- **WHEN** a member has not connected their personal account
- **THEN** paid server processing is unavailable to them and local entry remains available

### Requirement: Recognizable installed icon

The Meteor distribution SHALL show the enlarged calendar mark on the current hamster artwork.

#### Scenario: Install or upgrade

- **WHEN** an updated desktop or web icon is installed
- **THEN** its lower right calendar and check are legible and the original application identity is preserved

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

### Requirement: Recognizable verification mail

The Meteor signup sender SHALL provide a readable HTML message with the app icon and a plain text alternative. It SHALL not require remote resources, reveal credentials in the subject or change any sync behavior. A delivered message SHALL remain readable without a network connection.

#### Scenario: Read and copy

- **WHEN** someone opens a new signup message on a phone or computer
- **THEN** they can copy the six digits together, see the expiration time and return instructions, and read a warning against sharing the code even if images are blocked

#### Scenario: Existing account

- **WHEN** a signup request concerns an existing address
- **THEN** both representations tell the recipient to sign in with their existing account without giving a verification code or changing their credentials
