## Why

An operator credential currently powers capture, and assistant configuration lives elsewhere. A person needs a single way to grant their own Meteor API access without sharing their login, another app’s grant, or a general API key.

## What changes

- Add a Meteor API connection to the profile and AI settings. The official provider signs the person in, offers an eligible billing group and text model, and asks for approval.
- Tie the result to the current OpenTodo account and use that selection for smart capture, assistant and briefs. Keep disclosure and draft confirmation.
- Show the selection, expiry, replacement and disconnection. Preserve current server settings and other accounts.

## Scope

Opt-in self-hosted Meteor build. No shared team billing, change to task data, new mandatory dependency, or live deployment. This advances the Meteor workspace and assistant work outside the upstream roadmap.
