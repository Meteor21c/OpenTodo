## ADDED Requirements

### Requirement: Zero horizontal page drift and proportional row typography on mobile

The Meteor workspace SHALL prevent long inline metadata (such as venue names and full street addresses) from widening task rows or enabling horizontal panning of the main page scroller, and SHALL maintain proportional task title sizing and natural full-width line wrapping even when system root text scaling (`--ot-text-scale`) is active.

#### Scenario: Long location address truncates within the task row without horizontal page scroll
- **WHEN** an agenda row on a `390px` mobile screen displays a long venue and street address in `.mt-place`
- **THEN** the location truncates with an ellipsis inside `.mt-words` without overlapping the row menu or completion toggle, and the main scroller's horizontal scroll width equals its viewport client width (`scrollLeft` remains `0`)

#### Scenario: System text scaling preserves title hierarchy and full-line wrapping
- **WHEN** the root document carries `--ot-text-scale: 1.35` on an iOS device and Today renders a 10-character Chinese task title
- **THEN** the task title remains smaller than the `20px` section heading, aligns proportionally with its row timestamp, and uses the full available title column before wrapping rather than breaking prematurely mid-line
