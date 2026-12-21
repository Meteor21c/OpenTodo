## ADDED Requirements

### Requirement: Per-device five-step spotlight onboarding tour in Meteor
In Meteor builds, each client installation SHALL automatically present an interactive spotlight onboarding tour once per device (persisted in local device storage rather than cloud-synced account preferences) after initial sync completes, unless running on a demo instance or while another modal dialog or sheet is open (in which case auto-launch SHALL wait until blocking overlays close). The tour SHALL contain at most six steps (five steps covering Today overview, Today smart capture, Calendar Year-Month zoom/multi-select/Workflow Agent with desktop-marquee versus mobile-multiselect adaptive copy, Lists four-card hub with Eisenhower Waitlist and Trash, and a brief Collaboration overview), highlight real UI targets via spotlight cutouts while navigating across the corresponding primary routes, allow instant skipping on every step without a countdown lock (while ignoring accidental backdrop taps), return to Today upon completion or skip, offer an optional one-click sample sentence prefill into the Today input without auto-submitting or calling AI, and remain manually replayable from Help and the user profile menu.

#### Scenario: First open on desktop or phone walks through five steps and prefills a sample
- **WHEN** a signed-in user opens a Meteor desktop or phone client that has not yet completed the current onboarding version and initial sync has finished with no blocking dialog open
- **THEN** the spotlight tour opens on Today at Step 1, advances across Today capture (Step 2), Calendar with platform-matched selection guidance (Step 3), Lists four-card hub (Step 4), and Collaboration (Step 5), and clicking「填入一句示例试试」marks the device done, navigates back to Today, and prefills and focuses the bottom capture input without creating tasks or calling a model

#### Scenario: Skipping immediately and replaying from Help
- **WHEN** a user clicks「跳过引导」(or presses Escape) during the onboarding tour and later clicks「重新查看新手引导」in Help
- **THEN** skipping immediately dismisses the tour, records completion on that device so subsequent launches do not re-prompt, returns to Today, and clicking the Help replay button re-opens the tour at Step 1
