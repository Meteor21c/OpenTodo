## Why

A multiline draft leaves the composer buttons stranded below the text. The mode label opens an options sheet and gives the same feedback for missing authorization, a failed status check and a deliberate local choice. A rejected model request can also leave a still-valid authorization permanently disabled.

## What Changes

- Keep a stable multiline field and expose the AI switch and connection action directly below it.
- Distinguish local choices, checking, offline and encrypted states, missing authorization and a rejected operation. Preserve drafts and never resubmit on a mode or account change.
- Let the user verify a suspended but unexpired personal selection through the existing status check. Keep credential handling on the server.

## Scope

This Meteor distribution change supports the review-before-save principle of ROADMAP.md outside its upstream release rows. No new routes, account privileges, dependencies, pricing, mandatory configuration, schema migration, shared quota or change to the operation log. The upstream assistant consent flow and standalone owner-only installations remain separate.
