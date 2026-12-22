# Design: Meteor Visual/Touch Polish, Startup Update Progress & Buffered Task Detail Save

## Decisions

1. **Inline SVG + `light-dark()` tokens for `Masthead` Dawn artwork**:
   - External or `data:` URI `<img src={dawn}>` runs in an isolated document where `@media (prefers-color-scheme: dark)` ignores `color-scheme: dark` / `data-meteor-mode="dark"` on the host DOM.
   - Moving the artwork into `DawnArt.tsx` as an inline `<svg className="mt-land" aria-hidden="true">` lets `stop-color` reference `--mt-sky1..4`, `--mt-mist`, and `var(--plain)` directly on `.meteor-ui`, guaranteeing 100% parity across explicit light, explicit dark, and system-auto modes, while eliminating any bottom color seam against `.mt-page`.

2. **Touch-target safety without oval distortion**:
   - Upstream `index.css` sets `:where(button, [role="button"], ...) { min-height: 44px; min-width: 44px; }` under `@media (pointer: coarse)`, whereas `meteor.css` only reset `min-width: 0`.
   - Setting `min-height: 0` on `.meteor-ui :where(button)` and explicit equal `width`/`height` + `aspect-ratio: 1 / 1` on circular controls preserves exact circular geometry on iPhone/Android while keeping comfortable touch hit areas via `::after { inset: -5px }`.

3. **Status-bar backdrop, native system bars & overscroll lock**:
   - Upstream `ux-audit` (`topEdge`) requires `[data-status-bar-backdrop]` to remain `position: fixed` and opaque (`alpha === 1`). Coloring `body[data-meteor-mode][data-meteor-sky="on"]:has([data-meteor-home]) [data-status-bar-backdrop]` with `light-dark(#81bafa, #172755)` (matching `--mt-sky1`) and other Meteor routes with `light-dark(#eef5ff, #131926)`, while syncing `setSystemBars` to the same hex and locking top rubber-band pull on `[data-main-scroller]`, keeps `topEdge` green and eliminates the black strip both at rest and on pull-down.

4. **Default no-zoom in Meteor builds**:
   - `touchZoom.ts` checks `import.meta.env.VITE_METEOR_STABLE === '1' || import.meta.env.VITE_METEOR_PHONE === '1'` for its default when `localStorage` has no `opentodo.allowZoom` entry (`false` in Meteor builds, `true` in upstream OpenTodo builds so `touchZoom.test.tsx` passes unchanged). When zoom is disabled, `useTouchZoom` sets `VIEWPORT_NO_ZOOM`, marks `html[data-no-zoom]`, sets `touch-action: pan-x pan-y` on coarse pointers, and blocks iOS multi-touch `gesturestart`/`gesturechange` outside `[data-allow-pinch], .maplibregl-canvas, .notes-graph__canvas`.

5. **Responsive container-aware dot cells on desktop Calendar & 1-line phone selection bar**:
   - `MeteorCalendarView` observes `gridWrapRef` width via `ResizeObserver` and checks `!!usePanel()`. Whenever `!desktop || panelOpen || gridWidth < 680`, `MonthDayCell` renders compact dot indicators and displays `DayAgendaCard` below the month grid for the focused/selected day.
   - `SelectionSummaryBar` suppresses `.mt-agent-quick` and `.mt-agent-quick-picker` when `phone` (`!desktop`) is true, rendering a single-row compact pill bar (`已选 …` + `清空`).

6. **Atomic draft buffer & explicit `保存` button in `MeteorTaskDetail`**:
   - `MeteorTaskDetailInner` constructs a normalized `TaskDetailDraft` from `task` + `useReminderRows(task.id)` (re-initializing only when switching `task.id` or when `!isDirty` and remote sync updates the underlying task/reminders).
   - Child cards (`MeteorHeroCard`, `MeteorTaskScheduleCard`, `MeteorTaskReminderCard`, `MeteorTaskLocationCard`, `MeteorMoreOptionsCard`) become controlled views over `draft` + `patchDraft`, without calling `mutate`, `updateTask`, `setDueWithUndo`, `addReminder`, etc. during editing.
   - Clicking `保存` (`[data-testid="meteor-task-save-btn"]`, or pressing `⌘S` / `Ctrl+S`) diffs `draft` against the live `task` and `timeReminders` and commits only changed fields/reminders in sequence, then shows a Chinese confirmation toast. Closing/backing out without clicking `保存` simply unmounts and discards the draft.

7. **Startup & update progress bar**:
   - To avoid any flash or blank white/black screen while chunks download or reload after an update, `App.tsx` renders a clean Meteor sky-blue/night progress indicator (`MeteorBootProgress`) during `phase.kind === 'loading'` and `Shell.tsx` uses a matching lightweight loading bar for top-level Meteor views, while `ReleaseNotice`'s reload trigger immediately activates a top progress overlay (`正在加载新版界面…`) before `window.location.reload()`, paired with a minimal initial `#root` CSS progress bar in Meteor builds.
