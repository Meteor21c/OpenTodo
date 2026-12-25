# Tasks: Mobile Horizontal Overflow Lock and Task Row Typography

- [x] 1. Update `web/src/app/meteor/meteor.css`, `desktop.css`, and `meteorCalendarPolish.css` to bound `.mt-meta` / `.mt-place`, lock horizontal overflow on non-`[data-scroll-x]` Meteor scrollers, align task title/metadata `px` typography, remove `text-wrap: pretty` on task titles, and compact coarse-pointer `.mt-row-act` visual width while keeping a 44px touch target.
- [x] 2. Add UI test `web/src/app/meteor/meteorMobileLayout.ui.test.tsx` and run `typecheck`, `lint`, `knip`, `ui-lint`, `docs-check`, `openspec-validate`, `bundle-budget`, and Vitest checks.
- [x] 3. Reproduce both real-device scenarios in an isolated preview server with Playwright (`390×844` long venue location + `--ot-text-scale: 1.35` Chinese course title, plus `1280×800` desktop) and verify zero horizontal overflow and balanced single-line title layout.
