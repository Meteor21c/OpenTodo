## Why

Official iOS and Android clients load a self-hosted calendar. A direct script navigation to a different origin opens a browser with a different session. The calendar callback cannot complete there.

## What Changes

- Use the standard mobile sign-in flow, which starts with an HTTP redirect from the calendar. Keep the official app, bundle identifier, icon and permissions intact.
- Add an authenticated read-only continuation of an existing authorization attempt. Do not change the callback, issuer configuration or scope.
- Document connecting the official app to a Meteor server. This is specific to the distribution, outside ROADMAP.md.
