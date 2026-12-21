## Why

Meteor smart capture currently treats every submission as new tasks without consulting existing schedules, so paraphrased duplicates, follow-up supplements, time overlaps and cross-task date links are missed. Moving a milestone task also leaves linked preparation or follow-up items out of date without showing which dates should shift, which external deadlines stay fixed, or which tasks still wait for external approval. On Today, users lack a low-noise view of unblocked items, waiting conditions, deadline risks and repeatedly deferred tasks.

## What Changes

- Add local-first candidate retrieval and relation classification during Meteor capture (`duplicate`, `update`, `related`, `conflict`, `ambiguous`, `new`), plus explicit selection of an existing task to supplement and partial-batch confirmation with per-field diff preview, pre-save freshness checks and one-step undo.
- Allow non-encrypted AI capture requests to attach at most 5 locally shortlisted, sanitized candidate summaries (without internal IDs, member lists or the full calendar) with an explicit per-device toggle and privacy disclosure; encrypted and offline accounts stay strictly local.
- Add additive op-log fields `task.schedule_link`, `task.waiting_for` and `user_prefs.meteor_prefs` to sync relative-date rules, fixed-date locks, non-blocking related links, waiting conditions and editable personal scheduling preferences offline across devices.
- Add relative-date and dependency recognition (`before`, `after`, `workdays`, `waiting for`, `fixed deadline`) and an explicit reschedule impact preview showing moved tasks, weekend adjustments, fixed-deadline protection, waiting conditions, and untouched completed/read-only/recurring items before writing one undoable batch.
- Add a low-noise proactive tracking section on Meteor Today for newly unblocked tasks, waiting conditions, approaching deadline risks and repeated deferrals, alongside editable/deletable personal scheduling and category preferences.

## Scope

This Meteor distribution change advances the smart capture, planning and review workflows of ROADMAP.md outside upstream release rows. No new routes, mandatory environment variables, third-party dependencies, telemetry, gateway changes or production releases. Existing timeline drag semantics (`project-timeline`) remain unchanged: moving a blocker on the timeline never auto-shifts dependents without explicit preview and confirmation.
