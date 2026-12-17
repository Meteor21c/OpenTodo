## Decisions

1. A self-hosted opt-in uses configured SMTP only for signup verification. It disables passkey ceremonies without deleting credentials. The ordinary open-signup switch stays off. Existing bootstrap, invitation, SSO and MFA policies keep their own checks.
2. A random client challenge binds the normalized address and six email digits to a short-lived digest in signup_verifications. The existing transaction consumes the row, creates a verified member with a private workspace and starts a session. Link tokens use a separate namespace. No schema migration or sync operation is needed.
3. Rate-limit requests by address and IP, guesses by challenge and mail volume by the existing service. Cancel failed deliveries, expire after ten minutes and invalidate older requests on resend. Return the same response for used addresses. Neither the secret nor the code belongs in a URL.
4. Use the existing sign-in card with two mode controls and one numeric field on the verification step. Keep registration code out of the first-load path. No new dependencies. An offline error keeps the form editable and never creates a local account.
5. Require a personal Meteor grant for a member to reach a paid server model. Keep the owner route and local capture. Update the existing size variants from one master without changing bundle IDs or modifying installed clients.
