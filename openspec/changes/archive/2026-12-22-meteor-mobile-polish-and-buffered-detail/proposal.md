# Proposal: Mobile & Desktop Visual/Touch Polish, Startup Update Progress Bar, and Explicit Save in Meteor Task Detail

## Why

Real-device verification of Meteor 2.3.3 on macOS and iPhone surfaced nine concrete UX and layout defects:
1. **Calendar header box mismatch**: On desktop `MeteorCalendarView`, `<PageHeader kind="day" />` inside `.mt-cal-title-group` inherited the full-width secondary-page frosted bar background, bottom border, and `16 px` bottom margin from `desktop.css`, drawing a mismatched rectangular box under `2026年12月`.
2. **Dark-mode mountain hero light-sky desync**: `Masthead` rendered `dawn.svg` inside `<img src="data:image/svg+xml,..." />`, whose isolated `@media (prefers-color-scheme: dark)` only saw the operating system scheme rather than the app's active `data-meteor-mode` / `color-scheme`, painting a bright daytime white-haze mountain behind white text whenever in-app dark mode differed from iOS system appearance.
3. **Vertically stretched oval icon buttons on touch devices**: `meteor.css` reset `min-width: 0` on `.meteor-ui :where(button)` without resetting `min-height: 0`, so `index.css`'s `@media (pointer: coarse)` `min-height: 44px` stretched fixed `32×32` and `34×34` circular buttons (`.mt-cta`, `.mt-entry-plus`, `.mt-td-head-icon`, `.mt-glass`, etc.) into tall vertical ovals.
4. **Overly tall mobile calendar selection banner**: On phone viewports (`< 768 px`), `SelectionSummaryBar` rendered multi-line copy plus four quick-action pill rows (`归入项目`, `改标签`, `顺延 1 天`, `移回待安排`), consuming ~40% of the viewport even though mobile users edit tasks directly or ask the Calendar Agent.
5. **Cramped desktop calendar cells when detail drawer opens**: Opening the right-side `事项详情` drawer (or narrowing the calendar column below `680 px`) squeezed desktop month cells into tall skinny strips with `| g...` truncated chips instead of switching to clean colored dots.
6. **Top black band & downward overscroll gap on iPhone**: `[data-status-bar-backdrop]` and `setSystemBars` painted `#16171b` / `#0d0e10` charcoal black above the `Masthead` snow-mountain sky, and pulling down at `scrollTop === 0` rubber-banded the page downward to expose a black gap above the header.
7. **Unintended pinch-zoom scaling on mobile**: `touchZoom.ts` defaulted `allowZoom` to `true` and `.mt-week` explicitly allowed `pinch-zoom`, letting phone users accidentally zoom and distort the app layout.
8. **Accidental live auto-save in `事项详情`**: Every tap or field change inside `MeteorTaskDetail` wrote immediately to IndexedDB/sync with no way to abandon accidental taps or edits; users expect an explicit top-right `保存` button that commits buffered draft edits only when clicked.
9. **Blank screen during mobile cold-start and auto-update reload**: While iOS `WKWebView` or mobile browsers download updated JS/CSS chunks over slower cross-border links, `<div id="root"></div>` was empty and `ColdStart` rendered upstream classic skeletons, leaving the screen blank with no update progress feedback.

## What Changes

- **Calendar header, narrow-desktop dot mode & compact phone selection bar** (`MeteorCalendarView.tsx`, `CalendarAgentBar.tsx`, `meteor.css`, `desktop.css`):
  - Reset nested `[data-page-header]` chrome inside `.mt-cal-toolbar` so `2026年12月` sits seamlessly on the calendar header background.
  - Switch `MonthDayCell` to compact colored-dot indicators (and show the selected day's agenda card below the grid) whenever `!desktop || panelOpen || calendarWidth < 680`, keeping full chips on wide desktop when the drawer is closed.
  - Keep desktop calendar quick-action chips unchanged, while rendering a single-line compact selection bar on phones (`< 768 px`) without quick-action chip rows.
- **Inline theme-synced Dawn SVG, 1:1 circular touch buttons, top sky status-bar sync & no-zoom mobile lock** (`Masthead.tsx`, `DawnArt.tsx`, `Elements.tsx`, `Shell.tsx`, `touchZoom.ts`, `meteor.css`, `desktop.css`, `index.html`):
  - Render the Dawn mountain artwork as an inline `<svg>` driven by `.meteor-ui` `light-dark()` custom properties (`--mt-sky1..4`, `--mt-mist`, `--plain`) so in-app light/dark mode and system auto mode never desynchronize.
  - Reset `min-height: 0` alongside `min-width: 0` inside `.meteor-ui` and enforce strict `1:1` square dimensions (`aspect-ratio: 1 / 1`) with invisible touch-target expansion pseudo-elements on circular icon controls.
  - Sync `[data-status-bar-backdrop]` and native `setSystemBars` with Meteor's sky/header palette (`#81bafa` / `#172755` on sky home pages, `#eef5ff` / `#131926` elsewhere), extend `.mt-backdrop` above the top edge, and lock top downward rubber-band overscroll on `[data-main-scroller]` in Meteor touch mode.
  - Default `allowZoom` to `false` (`maximum-scale=1, user-scalable=no` + iOS pinch gesture guard outside interactive map/graph canvases) in Meteor builds while keeping upstream default OpenTodo behavior and tests intact.
- **Frame-0 & in-app Meteor startup/update progress bar** (`index.html`, `App.tsx`, `ReleaseNotice.tsx`, `meteor.css`):
  - Render a lightweight CSS-only Meteor progress indicator inside `#root` before JS bundles finish downloading (only activated on Meteor builds/hosts or seamlessly replaced on React mount) and show a matching Meteor progress screen/top bar during cold start and in-app update reloads.
- **Buffered draft editing with explicit top-right `保存` button in `MeteorTaskDetail`** (`MeteorTaskDetail.tsx`, `MeteorTaskScheduleCard.tsx`, `MeteorTaskReminderCard.tsx`, `MeteorTaskLocationCard.tsx`, `meteorTaskDetailCopy.ts`):
  - Hold all property edits (title, completion state, project, assignee, labels, notes, planned date/time, waitlist move & quadrant, repeat rule, deadline, reminder mode/scope/time/extra reminders, collaborative urgent push, location, priority, estimate) in a per-task local draft state.
  - Render a primary `保存` pill button in the top-right header of both the desktop drawer and phone/full-page detail view (plus `⌘S` / `Ctrl+S`), committing changes atomically on click and discarding unsaved draft edits when closing or navigating back.

## Impact

- Web-only frontend changes (`OpenTodo/web/`); zero Go backend, SQLite, op-log schema, or `OpenTodo/desktop/` native changes, staying well within the `365 KB` gzip first-load bundle budget and eligible for fast web-only release.
