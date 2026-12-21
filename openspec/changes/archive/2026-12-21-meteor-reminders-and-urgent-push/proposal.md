## Why

Users in the Meteor distribution struggle to tell what "ordinary notification" versus "urgent alarm" means across phones and desktop clients, why reminders created on one device do not automatically ring immediately on another device that has not synced, and why multiple signed-in devices can all ring simultaneously. In addition, the capture review cards require opening the full editor and thinking in relative lead minutes instead of picking a concrete clock time, while collaborative shared projects lack a lightweight way to suggest an urgent alarm to teammates without silently hijacking their personal reminders.

## What Changes

- Add direct reminder controls on Meteor capture review cards and editor using explicit absolute date/time (`now + 1 hour` by default when manually enabled on an undated task), mode choice (`不提醒`, `普通通知`, `紧急闹钟`), and per-reminder delivery scope (`仅在本客户端提醒` vs `同步所有可接收端` with sticky preference).
- Add additive op-log fields `reminder.only_device` (restricting local firing to a single device when set) and `task.urgent_push` (compact JSON state for shared-project urgent push without user text), plus a synced personal device directory inside `user_prefs.meteor_prefs.devices` supporting custom device names and per-device `acceptUrgent` opt-in (defaulting to off on every device).
- Enforce per-device urgent alarm opt-in and local-only device scoping during shell scheduling and in-app reminder watching while keeping ordinary notifications multi-device unless scoped locally; provide zero-receiver fallback guidance when creating synced urgent reminders and a non-blocking arrival notice when an opted-in device opens with newly synced urgent reminders.
- Add a first-time per-device, per-mode (`normal` / `urgent`) explanation modal keyed by reminder-guide version (no artificial countdown lock) paired with native permission jumps (desktop preferences, desktop OS notification settings via Tauri, Android exact/full-screen alarm settings) and a built-in step-by-step self-service permission tutorial matching the current platform.
- Add a collaborative shared-project notification mode switch (`普通通知（默认）` vs `紧急推送`, no separate push time) in both capture review and task detail, plus a grouped multi-select prompt when collaborators open the app to accept selected items as personal urgent alarms, defer until next open, or permanently ignore that push.

## Scope

This Meteor distribution change refines reminder UX, multi-device urgent alarm governance and collaborative urgent push (closing D02) without introducing database schema migrations, breaking op-log fields, new environment variables, third-party dependencies or gateway changes. Existing non-Meteor upstream behavior and reminder semantics remain intact.
