## ADDED Requirements

### Requirement: Authorize from an official mobile client

The Meteor interface in the standard iOS and Android shells SHALL start personal authorization through a same-origin server redirect, using only the existing authenticated session and a valid pending state. The continuation SHALL never issue a new grant, send task data, or accept a user-specified destination. The normal browser and desktop flows SHALL remain available. Offline attempts SHALL leave the local calendar usable.

#### Scenario: Connect from the phone

- **WHEN** a person starts a login in the official mobile app
- **THEN** the calendar redirects its WebView to the registered provider with the original S256 challenge so the shell can handle verification, allow exit, and return the callback to the originating session

#### Scenario: Reject a different session or expired attempt

- **WHEN** the continuation is requested with the wrong session, stale, duplicate or incorrect state, or extra query fields
- **THEN** it does not redirect to a provider, exchange a code or change a saved connection

#### Scenario: Use a supported phone without URLSearchParams.size

- **WHEN** a supported WebView exposes the search parameter iterator but no size property
- **THEN** a valid login still starts and extra or repeated parameters are still rejected
