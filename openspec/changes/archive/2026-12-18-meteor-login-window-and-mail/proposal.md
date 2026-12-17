## Why

One-click authorization replaced the desktop calendar and sent the embedded verification frame to a separate browser tab. A user could lose their place even if they cancelled. Registration mail also needs to be recognizable and easy to read in a crowded inbox.

## What Changes

- Keep the signed-in calendar intact during authorization. Open a dedicated, unprivileged window for the configured provider, its human verification widget and the exact return route.
- Reuse the existing hamster calendar icon in a self-contained signup email with a readable six-digit code and plain text alternative.

## Scope

These are Meteor distribution fixes, outside the upstream ROADMAP.md. Browser authorization, grant scope, provider configuration, verification rules, sender, and non-Meteor mail remain unchanged. No new route, required variable or op format.
