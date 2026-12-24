## Why

A timetable keyword can stop a complete text request before inference. People cannot tell a fixed local warning from a question about what they actually submitted. This advances ROADMAP items `ai-settings-clarity` and `assistant-routine-blocks` in the Meteor distribution.

## What Changes

- Route eligible AI submissions in every mode, including Quick, through the configured model. Ask for a short account of understood changes, essential missing facts and optional quick replies.
- Distinguish model questions from local checks. Preserve photo, paste, selected source and text-only continuations, including the original instructions.
- Keep direct manual edits, local mode, account, attachment and selection safeguards. No automatic saves.

## Capabilities

### Modified Capabilities

- `meteor-capture` — model-led clarification in the composer, calendar and desktop bridge.

## Impact

Previously intercepted requests now incur normal inference latency and possible usage charges. Provider configuration, billing, storage, sync, native packaging and deployment are out of scope. No new dependencies, routes or environment variables.
