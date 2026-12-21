## 1. Spotlight Onboarding State, Prefill Hook & Copy

- [x] 1.1 Add `meteorPrefill` and `meteorOnboardingOpen` stores in `web/src/lib/meteorRequest.ts` (and consume `meteorPrefill` in inline `web/src/app/MeteorCapture.tsx` to prefill and focus without auto-submitting).
- [x] 1.2 Create `web/src/app/meteor/onboardingCopy.ts` containing all Chinese copy, platform-adaptive Step 3 Calendar descriptions (desktop marquee vs phone multi-select), target selectors, and sample prompt text.

## 2. 5-Step Spotlight Tour Component & Replay Entries

- [x] 2.1 Implement lazy-loaded `web/src/app/meteor/MeteorOnboardingTour.tsx` and styles in `web/src/app/meteor/meteor.css` with per-device `localStorage` gating, blocking-dialog avoidance, SVG mask single/dual cutouts, viewport-safe popover positioning, keyboard navigation (`ArrowLeft`/`ArrowRight`/`Escape`), instant `跳过引导`, `[开始使用]`, and `[填入一句示例试试]`.
- [x] 2.2 Mount `MeteorOnboardingTour` lazily in `web/src/app/meteor/Footer.tsx` and add `重新查看新手引导` / `新手引导` triggers in `web/src/app/meteor/MeteorHelp.tsx`, `web/src/app/meteor/helpContent.ts`, and `web/src/app/meteor/DesktopNav.tsx`.

## 3. Tests, Visual Verification, OpenSpec Archive & 2.3.1 Release

- [x] 3.1 Add `web/src/app/meteor/meteorOnboarding.ui.test.tsx` covering per-device auto-trigger & persistence, blocking-dialog queue yield, 5-step cross-route progression (`今天` → `日历` → `清单` → `协作` → `今天`), platform-adaptive desktop vs phone copy, instant skip, sample prefill without DB write or AI call, and manual replay from Help.
- [x] 3.2 Run full repository checks, Playwright desktop (`1280×860`) & phone (`390×844`, light/dark) visual walkthrough, archive OpenSpec, and publish **2.3.1** (`v1.21.1-meteor.23`) across all formal channels with `--verify`.
