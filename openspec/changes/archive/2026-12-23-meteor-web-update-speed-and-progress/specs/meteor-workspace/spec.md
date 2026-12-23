## ADDED Requirements

### Requirement: Signed web updates avoid duplicate downloads and report progress

The service worker SHALL coordinate concurrent update checks so active and installing workers do not download the same release assets simultaneously when Web Locks are available, and SHALL report throttled file-download progress to open windows.

#### Scenario: Active and installing workers check at once

- **WHEN** the active worker and an installing worker both start an update check for the same release
- **THEN** the second worker waits for the update lock, sees the committed payload hash, and reuses the staged set without re-downloading changed files.

#### Scenario: Slow link downloads changed assets

- **WHEN** a user triggers or observes a signed web update that fetches changed assets over a slow link
- **THEN** the version card displays file-download progress and the manual check remains alive while progress continues within the overall ceiling.
