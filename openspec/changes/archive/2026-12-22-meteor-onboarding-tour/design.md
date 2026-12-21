# Design: Per-Device 5-Step Spotlight Onboarding Tour

## Context

Meteor Todo serves both desktop (`>= 768px` / Tauri universal Mac & Windows) and phone (`< 768px` / mobile web & official mobile shell) with a unified four-destination architecture (`今天`, `日历`, `清单`, `协作`). The onboarding tour must:
1. Trigger once per client installation (`localStorage`), not once per cloud account, because desktop and phone highlight different navigation chrome and gestures (e.g. desktop empty-space marquee box-selection vs phone `多选` button).
2. Stay concise (`5` steps total, strictly `<= 6`), focusing Steps 1–4 on **今天**, **日历**, and **清单** while keeping Step 5 (**协作**) lightweight for personal users.
3. Never collide with blocking dialogs (`WelcomeDialog`, collaborator urgent push prompt, urgent alarm arrival dialog, or open capture sheets), never write sample junk tasks into IndexedDB, never trigger paid AI calls, and remain replayable from Help and Profile menus.

## Decisions

### D1: Per-device versioned persistence & safe auto-trigger gating
- Store completion in `localStorage` under `ot.meteor.onboarding` as version integer `'1'` (`ONBOARDING_VERSION = 1`). Routine app updates (`2.3.1`, `2.3.2`, …) will not re-prompt once dismissed or finished on that device.
- Auto-open conditions in `MeteorOnboardingTour`:
  1. `!demo` (`useDemo() === false`)
  2. `useSyncStatus().lastSyncedAt !== null` (initial sync completed on this client; also keeps synthetic unit tests that mount `<Shell>` without running `startSync()` unaffected)
  3. `!useWelcome(user)`
  4. `!isMeteorOnboardingDone()`
  5. No other `[role="dialog"]` or `[data-meteor-sheet]` element is currently open in the DOM (polled reactively on route/DOM mutations so if a collaborator urgent push modal opens on launch, the tour waits gracefully until it closes).
- Manual replay uses `meteorOnboardingOpen = createStore<boolean>('meteorOnboardingOpen', false)` so clicking `重新查看新手引导` in Help or Profile opens Step 1 immediately regardless of `localStorage`.

### D2: Dual-cutout SVG mask spotlight & viewport-clamped coach-mark card
- Render a full-viewport SVG `<mask>` overlay (`z-modal`) that cuts out 1 or 2 rounded rectangles (`rx="16"`) around the step's live target elements, paired with accent highlight rings (`.mt-tour-ring`).
- Measure target bounding boxes on step entry, `resize`, `scroll`, and `ResizeObserver` / short animation settle frames so route transitions (e.g. `/today` → `/month` → `/projects` → `/collaboration`) lock onto freshly lazy-loaded views smoothly.
- Clicking the dark scrim intentionally does **not** close the tour (preventing accidental palm/thumb dismissal on phones); explicit `跳过引导`, `Escape`, or finishing Step 5 closes it, records `ONBOARDING_VERSION`, and returns to `{ view: 'today' }`.

### D3: Zero-side-effect sample prefill via `meteorPrefill`
- Add `meteorPrefill = createStore<string | null>('meteorPrefill', null)` in `lib/meteorRequest.ts`.
- On Step 5, `[填入一句示例试试]` marks the tour done, navigates to `{ view: 'today' }`, and sets `meteorPrefill` to `"明天下午三点开组会，提前半小时闹钟提醒我，备注带上实验数据"`.
- Inline `MeteorCapture` consumes `meteorPrefill` when active, populates the draft input without submitting, and focuses `[data-meteor-input]` so the user can press `Enter` to experience the confirmation card firsthand.
