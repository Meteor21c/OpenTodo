## Decisions

Use a registered Meteor Todo OAuth client and the authorization code flow with S256 PKCE. The separate provider app owns authentication, group and model selection and consent. Only the provider resolves the backing key. An opaque, revocable grant is restricted to that group and model. Never use a MeteorAgent or MCP login as a substitute. No passwords, tokens or existing key lists reach the calendar UI.

The server pins the issuer and redirect, binds expiring single-use state and verifier to the initiating user and session, and exchanges a code over a non-redirecting client. Protect stored grants with authenticated encryption under a local secrets key, outside sync, normal exports and browser storage. A failed replacement preserves the current choice. Use explicit local-only fixtures for verification. A disabled provider makes no outbound requests.

Keep the existing operator route available to the owner when there is no personal connection, and keep account and assistant consent separate from authorization. Never silently fall back to a different payer after a provider failure. Encrypted accounts use local capture. Scope capture concurrency by user. Use a lazy settings view and a compact profile entry within the existing shell and bundle budget. The ordinary client remains unchanged.
