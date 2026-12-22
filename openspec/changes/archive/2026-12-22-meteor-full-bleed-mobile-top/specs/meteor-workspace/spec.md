## ADDED Requirements

### Requirement: Full-bleed mobile status-bar sky artwork and scroll-reactive frosted backdrop
In Meteor builds, the `Masthead` mountain and sky artwork (`DawnArt`) SHALL render full-bleed from the top viewport edge (`y = 0`) behind the mobile status bar and Dynamic Island without an opaque flat status-bar band at rest (`[data-status-bar-backdrop]` at `opacity: 0`), fading in a translucent frosted status-bar backdrop only while `[data-main-scroller][data-meteor-home]` is scrolled past `18 px`, while keeping an upward overscroll sky extension above `y = 0` so downward rubber-band pull never exposes an unstyled gap.

#### Scenario: Mobile lists and today views render starry night sky seamlessly behind the Dynamic Island
- **WHEN** a user opens `今天` or `清单` on a coarse-pointer mobile viewport (`--safe-top > 0`) at scroll position `0`
- **THEN** `[data-status-bar-backdrop]` has `opacity: 0`, `svg.mt-land` starts at `y = 0` filling behind the status bar and Dynamic Island with no horizontal seam, and scrolling down past `18 px` fades `[data-status-bar-backdrop]` to `opacity: 1`
