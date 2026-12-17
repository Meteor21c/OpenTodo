# meteor-desktop Specification

## Purpose
Desktop browser navigation and capture for the Meteor workspace.

## Requirements

### Requirement: Desktop agenda

The Meteor desktop build SHALL show the owner's live single-workspace agenda beside navigation and a reviewable capture pane.

#### Scenario: Desktop launch

- **WHEN** an owner with no explicit startup choice opens the root at desktop width
- **THEN** Today shows its week, local summary, schedule, category counts, mini calendar and smart entry, with standard functions still reachable

#### Scenario: Personal choice

- **WHEN** the owner selects classic desktop navigation
- **THEN** the previous layout returns with a way back, without changing the phone's preference

### Requirement: Docked review

The desktop pane SHALL reuse capture parsing, editing, saving and undo, with no writes or provider calls on display.

#### Scenario: Review and navigation

- **WHEN** the owner changes the selected day or label while reviewing unsaved drafts
- **THEN** the drafts stay available for editing and only confirmation saves them, after which the pane is ready for the next entry

#### Scenario: Leaving Today

- **WHEN** the owner leaves Today to open another page, then returns within the same session and workspace
- **THEN** the desktop input and unconfirmed edits are restored from memory, without storing task text in device preferences

#### Scenario: Local privacy

- **WHEN** the owner is offline or the account requires local processing
- **THEN** the pane retains local parsing without offering remote capture
