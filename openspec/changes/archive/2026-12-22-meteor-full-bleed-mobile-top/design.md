# Design: Full-Bleed Mobile Top Edge in Meteor

## Decisions

1. **Start `.mt-backdrop` at `y = 0` and separate upward overscroll buffer into `::before`**:
   - Placing `inset: 0 0 auto` (no `padding-top`) on `.mt-backdrop` lets `DawnArt`'s `viewBox="0 0 430 205"` render its upper sky gradient, stars (`cy = 1.4 .. 35`), and shooting-star tail directly inside `y = 0 .. var(--safe-top)` behind the iOS Dynamic Island and status-bar icons, eliminating the horizontal cut line below the Dynamic Island.
   - Using `.meteor-ui .mt-mast:has(.mt-land)::before { inset: -180px 0 auto; height: 182px; background: var(--mt-sky1) }` preserves upward rubber-band coverage without distorting any `.mt-backdrop` `height` rule across mobile/desktop or `清单`/`今天`.

2. **Scroll-reactive frosted `[data-status-bar-backdrop]`**:
   - In the official iOS app (`WKWebView` with `contentInsetAdjustmentBehavior = .never`) and translucent PWA mode, the web view already spans `y = 0 .. 100dvh`. Making `[data-status-bar-backdrop]` `opacity: 0; pointer-events: none` at rest removes the solid flat rectangle over `0 .. var(--safe-top)`.
   - `useMeteorTopClamp` listens passively to `scroll` on `[data-main-scroller]` and toggles `document.body.dataset.meteorScrolled = '1'` when `meteorHome && page.scrollTop > 18`, smoothly fading in a `backdrop-filter: blur(16px)` translucent bar only while content scrolls beneath the status bar. Upstream OpenTodo (without `body[data-meteor-mode]`) keeps its opaque `[data-status-bar-backdrop]` unchanged.
