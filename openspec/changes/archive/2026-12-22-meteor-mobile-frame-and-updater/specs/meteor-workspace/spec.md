## ADDED Requirements

### Requirement: Automatic disabling of upstream mobile Native screens in Meteor builds
In Meteor builds (`VITE_METEOR_PHONE=1` or `VITE_METEOR_DESKTOP=1`), `ShellChannelHost` SHALL emit `ready` once task counts load without waiting for classic `ot:list-ready`, and whenever a mobile or tablet native shell reports `frame` with `setting: true`, `hosted: true`, or `sidebar: true`, the page SHALL automatically send `frame-setting: { on: false }` once per hosted state so official OpenTodo 1.24+ iOS and Android clients persist Native screens off and restore Meteor's unified mobile/tablet interface without manual user intervention or ping-pong loops. Default non-Meteor OpenTodo builds SHALL keep upstream native frame hosting unchanged.

#### Scenario: Official iOS 1.24+ app opens Meteor with Native screens enabled by default
- **WHEN** an official iOS or Android OpenTodo client with `frame` capability sends `frame: { setting: true, hosted: true }` to a Meteor build
- **THEN** the page immediately emits `frame-setting: { on: false }` once, does not re-emit on duplicate hosted events, and returns to Meteor presentation as soon as the shell replies `frame: { setting: false, hosted: false }`

### Requirement: Resilient desktop updater with separated timeouts, hedged mirror fallback, and live progress
The Meteor desktop updater SHALL separate the manifest check timeout (`25 s`) from the package download timeout (`300 s`), stream throttled Chinese progress updates (`checking`, `downloading`, `verifying`, `installing` with percentage, MB counters, and a progress bar) to the Preferences panel (persisted across panel reopen), and automatically hedge downloads from the primary workshop URL with the paired allowlisted GitHub Release signed package URL when primary fails or remains slow/stalled after `10 s` (without cancelling primary early). Every downloaded payload MUST pass Ed25519 signature and signed-version verification before installation.

#### Scenario: Slow primary route triggers hedged GitHub Release mirror with live progress
- **WHEN** a desktop user starts an update and the primary workshop download progresses below `350 KB/s` after `10 s` while below `70%` complete
- **THEN** the updater starts the allowlisted GitHub Release mirror in parallel without discarding primary progress, updates the Preferences panel with monotonic percentage and MB progress, installs whichever stream finishes and verifies its Ed25519 signature first, and aborts the slower stream
