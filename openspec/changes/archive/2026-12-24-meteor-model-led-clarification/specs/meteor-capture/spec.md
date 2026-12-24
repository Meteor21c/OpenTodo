## MODIFIED Requirements

### Requirement: Clarify without fabricating tasks
When AI is enabled, eligible capture, calendar and desktop text requests and AI refinements SHALL reach the configured model in every mode. The model SHALL judge sufficiency using only authorized material, acknowledge known changes and ask for essential missing information. Clients SHALL distinguish model questions from local checks, wait for preparing attachments, guard stale selections and support photo, paste, text-only, quick reply and permitted selected-source continuations in the main app. A validated question with zero tasks SHALL have no save action. Unqualified empty lists SHALL fail. Errors SHALL preserve input without silent fallback. Explicit local use and encrypted use stay local. Offline AI input waits for explicit retry. Only accepted unambiguous drafts converge through existing ops.

#### Scenario: Sending from a focused mobile composer
- **WHEN** a person taps a composer or reply button while its textarea is focused
- **THEN** the mobile navigation cannot move the target before the click, and a single send starts a single job

#### Scenario: A referenced timetable is absent
- **WHEN** AI receives a change request referring to a missing timetable in Quick, Check or Plan
- **THEN** the model can summarize the known changes and ask for missing times or reminders, without a fabricated draft, and a reply preserves the request

#### Scenario: Complete text mentions several periods
- **WHEN** an AI submission lists courses and times or asks for a reminder to send a timetable
- **THEN** the model can return drafts without an attachment and Quick excludes existing schedules

#### Scenario: Local warning and failed model call
- **WHEN** an explicitly local request lacks source material or a selected source is unavailable
- **THEN** the warning is identified as local and no model request is made
- **AND** a failed AI request cannot silently produce a local warning or draft

#### Scenario: Text adjustment of pending reminders
- **WHEN** a user asks AI to adjust reminders for pending drafts
- **THEN** the model interprets the instruction, the resulting preview remains unsaved, and explicit manual controls still work locally

#### Scenario: A complete reminder mentions a timetable
- **WHEN** the user asks to be reminded to send a timetable
- **THEN** entry proceeds without requesting the timetable
