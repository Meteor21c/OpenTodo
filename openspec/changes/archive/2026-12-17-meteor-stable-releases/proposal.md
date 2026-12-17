## Why

People opening Meteor from a phone, a desktop or the public workshop need the same stable app. A generic reload prompt gives no indication of what changed and an old preview can be mistaken for the live app.

## What changes

- Publish one stable version and its notes with the signed web app, GitHub release and workshop.
- Give the installed app its own identity, a quiet update notice, a release history entry and a manual check.
- Keep existing accounts, offline drafts, invitation policy, notification permissions and deployment signing keys.

## Scope

Meteor builds only. No task migration or additional background notification permission. The public workshop is a launch and installation page, separate from authenticated calendar data.
