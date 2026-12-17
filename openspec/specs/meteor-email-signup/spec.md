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
