## Why

An API key name currently looks like a free plan on the provider consent screen. People need to understand what they are authorizing and how much of each limit remains.

## What Changes

- Use existing, eligible billing groups and their text models on the provider's own page. Never create a key in this flow.
- Explain the billing source before approval and show any reported key spending limits, usage and reset dates after linking. Refresh them through the existing explicit connection check.

## Scope

This is a Meteor distribution change outside ROADMAP.md. No new subsidy, change to account billing, background fetch, op, migration or mandatory configuration. Local capture remains available offline.
