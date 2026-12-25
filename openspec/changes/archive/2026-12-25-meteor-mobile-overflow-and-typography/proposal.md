# Proposal: Fix Mobile Horizontal Overflow and Dynamic Type Title Wrapping

## Why
1. On mobile Today/agenda rows, a long location string (e.g. a venue name concatenated with its full street address) inside `.mt-place > span` (`white-space: nowrap`) resolves `max-width: 100%` against `.mt-meta`, which lacks a horizontal width bound inside `.mt-words` (`flex-direction: column; align-items: flex-start`). The location overflows past the row action buttons into `#content[data-main-scroller]` (whose `overflow-y: auto` computes `overflow-x: auto`), allowing diagonal vertical swipes to pan the entire page sideways and expose a white margin on the right while clipping left-hand headings.
2. On iOS devices with Dynamic Type enabled (`--ot-text-scale > 1`), task titles (`.mt-words > strong { font-size: 1rem }`) and metadata (`font-size: .75rem`) scale with `rem` while surrounding timestamps (`15.5px`), greetings (`15px`), and section headings (`20px`) use fixed `px`, making task titles larger than section headings. Combined with `text-wrap: pretty` and a `44px` inline row menu footprint, 10-character titles break prematurely after 5 characters and leave a wide blank gap on the right.

## What Changes
- Constrain `.mt-meta`, `.mt-mini`, `.mt-place`, `.mt-words`, `.mt-item`, and draft/waitlist rows with explicit `min-width: 0` / `max-width: 100%` / `overflow: hidden` so long locations truncate cleanly with an ellipsis before row action buttons.
- Lock horizontal overflow (`overflow-x: hidden`) on `[data-meteor-workspace] > [data-app-frame]`, `[data-meteor-workspace] [data-main-scroller]:not([data-scroll-x])`, and `.meteor-ui.mt-page` while preserving explicit `[data-scroll-x]` horizontal scrollers.
- Align `.mt-words > strong` (`15.5px` on phone, `16px` on desktop), `.mt-meta` / `.mt-tag` (`12px`), and remaining Meteor chrome labels to the `px` hierarchy used across `.meteor-ui`, remove `text-wrap: pretty` from task titles so titles fill the available line naturally, and compact `.mt-row-act`'s visual box on coarse pointers to `36px` while preserving a `44px` touch hit area via `::after`.

## Impact
- Affected specs: `meteor-workspace`
- Affected code: `web/src/app/meteor/meteor.css`, `web/src/app/meteor/desktop.css`, `web/src/app/meteor/meteorCalendarPolish.css`, UI regression test `web/src/app/meteor/meteorMobileLayout.ui.test.tsx`. No backend, sync schema, or desktop native changes.
