# meteor-capture Specification

## Purpose
Defines Meteor smart capture parsing resilience, duplicate detection accuracy, memory photo retention, and multi-round review refinement behavior across desktop and mobile clients.

## Requirements

### Requirement: Precision duplicate detection and create-by-default
Duplicate matching SHALL treat two tasks that both carry explicit clock times (`HH:mm`) more than 30 minutes apart, or that carry distinct recurrence rules or week parities, as separate events rather than duplicates. When genuine duplicates are detected, the review SHALL default their action to `create` with a visible duplicate warning and provide a batch action bar to switch all duplicates between create, skip, and update.

#### Scenario: Multiple same-day sessions with identical title at different clock times
- **WHEN** a batch contains `初一23班生物课` on `2026-12-28` at `08:00`, `18:40`, and `19:40`
- **THEN** none of the three items is marked `duplicate` and all three default to `create`

#### Scenario: Genuine duplicate defaults to create with batch toggle
- **WHEN** a draft matches an earlier draft or existing task with similar title on the same day within 30 minutes (or both all-day)
- **THEN** the item is marked `duplicate` with default action `create` and a top-level batch bar lets the user switch all duplicates to skip or create in one tap

### Requirement: Silent server-side self-repair for AI capture
When `/api/meteor/parse` receives HTTP 200 from the upstream model but fails JSON decoding or yields zero valid tasks after tolerant extraction and normalization, the server SHALL perform at most one silent internal repair turn feeding the schema error back to the model, provided sufficient deadline budget remains and the error is not an auth, rate-limit, unsupported-image, cancellation, or secret-echo failure.

#### Scenario: Broken round-1 JSON silently repaired on retry
- **WHEN** round 1 returns truncated or invalid JSON and the silent repair turn returns valid task JSON
- **THEN** `/api/meteor/parse` responds with HTTP 200 and the repaired drafts without exposing internal retries to the client

### Requirement: Multi-round refinement and photo retention in capture review
The capture review flow SHALL keep attached photos in memory across parsing, multi-round refinement, and returning to 「编辑原文」, clearing them only after save completes or the draft is discarded. Users SHALL be able to send follow-up modification instructions inside 「确认安排」 to generate additional selectable rounds (`第 1 轮`, `第 2 轮`, ...), see optional clarifying prompts only when input is genuinely ambiguous, compare rounds in multi-column layout (side-by-side on wide screens, swipeable columns with round tabs on narrow screens), and confirm explicitly which round is adopted (`采用第 X 轮结果`).

#### Scenario: Returning to edit keeps attached photos
- **WHEN** the user uploads a timetable photo, parses it into 「确认安排」, and taps 「编辑原文」
- **THEN** both the original text and attached photo thumbnails remain present in the composer

#### Scenario: Multi-round refinement and round adoption
- **WHEN** the user sends a follow-up instruction in 「确认安排」 to create Round 2 and confirms saving
- **THEN** both Round 1 and Round 2 remain selectable, confirming prompts `采用第 2 轮结果`, and saving commits Round 2's drafts and clears the memory photo vault
