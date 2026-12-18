## Why

People already signed in to Meteor API in a browser have to sign in again in the calendar's WebView. Sending its link to the browser alone loses the initiating calendar session.

## What Changes

- Start desktop authorization in the system browser, keep the calendar open and refresh the connection on return.
- Offer a separate in-app login window before and during a browser attempt. Make cancelling, timeout and retry explicit.
- Allow a one-use browser handoff to a loopback listener. Only the original signed-in calendar session may finish a grant.

## Scope

This is a Meteor distribution change outside the upstream ROADMAP.md. No change to calendar login, operator billing policy, provider credentials, mobile or standard browser navigation. No new mandatory environment variable, database migration or operation format.
