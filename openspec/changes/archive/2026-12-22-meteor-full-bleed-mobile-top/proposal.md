# Proposal: Full-Bleed Top Edge Behind Status Bar and Dynamic Island on Mobile Meteor Views

## Why

Real-device iPhone verification of Meteor 2.3.4 (`media_1797945279446_451515ab.jpg`) showed that on `清单` (and `今天` / `协作`), the top status-bar / Dynamic Island strip (`0 .. var(--safe-top)`) rendered as a flat solid `#172755` band with a visible horizontal cut line right below the Dynamic Island instead of letting the starry sky gradient, stars, and snow-mountain artwork fill all the way to the top edge of the screen:
1. `[data-status-bar-backdrop]` (`position: fixed; height: var(--safe-top); z-index: 20`) painted an opaque solid flat color rectangle over `y = 0 .. 59 px` on top of `.mt-mast` (and over `<PhoneBar>` on secondary pages).
2. `.mt-backdrop` used `inset: -160px 0 auto; padding-top: calc(160px + var(--safe-top))`, pushing the top edge of `DawnArt` (`svg.mt-land`) down to `y = var(--safe-top)` instead of `y = 0`, while `.meteor-ui.mt-hub .mt-backdrop { height: 335px }` did not account for the `-160px` offset or `--safe-top`, compressing the `清单` / `协作` backdrop vertically and accentuating the horizontal seam at `y = var(--safe-top)`.

## What Changes

- **Full-bleed `y = 0` `DawnArt` positioning** (`meteor.css`, `desktop.css`):
  - Anchor `.mt-backdrop` directly at `inset: 0 0 auto` with zero `padding-top` so `DawnArt` (`svg.mt-land` — sky gradient, stars, and shooting star) renders continuously from `y = 0` (behind the status bar and Dynamic Island) down through `.mt-mast`, while `.mt-mast` continues padding interactive controls below `calc(var(--safe-top) + 10px)`.
  - Size `.mt-hub:not(.mt-desktop) .mt-backdrop` with `calc(var(--safe-top) + 245px)` (`calc(var(--safe-top) + 295px)` on `今天`) and move the `-180px` upward overscroll guard onto `.mt-mast:has(.mt-land)::before` so `.mt-backdrop` heights across phone and desktop breakpoints remain clean and consistent.
- **Transparent status-bar backdrop at rest, frosted glass only when scrolled** (`meteor.css`, `Shell.tsx`, `bootCopy.ts`, `vite.config.ts`):
  - Keep `body[data-meteor-mode] [data-status-bar-backdrop]` transparent (`opacity: 0; pointer-events: none`) at rest so both sky home pages (`今天`, `清单`, `协作`) and `<PhoneBar>` / detail pages bleed seamlessly to `y = 0` with zero top band.
  - Fade `[data-status-bar-backdrop]` in as a translucent frosted blur (`opacity: 1`) only when `[data-main-scroller][data-meteor-home]` scrolls down past `18 px` (`body[data-meteor-scrolled]`), keeping status-bar clock/battery icons legible over scrolled task cards.
  - Add `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />` to Meteor's built `index.html` and align `meteorSystemBarHex` non-sky canvas fallback with `#f3f7ff` / `#10141d`.

## Impact

- Pure CSS + lightweight scroll-attribute update in `OpenTodo/web/`; zero Go backend, database, or `OpenTodo/desktop/` changes.
