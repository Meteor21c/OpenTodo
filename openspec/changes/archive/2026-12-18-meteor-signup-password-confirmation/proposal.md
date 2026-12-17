## Why

A typing mistake during signup can lock someone out on the next device. People need a second entry and a way to inspect each entry before they request a verification message or accept an invitation.

## What Changes

- Check both password entries locally for Meteor signup, including invitations that create an account. Make each entry independently readable on request.
- Preserve the existing email code and invite protocols, single-password login, password reset, owner setup and upstream defaults.

## Scope

This extends the Meteor email signup capability. It advances no separate upstream ROADMAP.md item. There are no new dependencies, environment variables, server routes or storage changes.
