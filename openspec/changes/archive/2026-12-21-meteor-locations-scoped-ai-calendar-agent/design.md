# Design: Meteor Smart Locations, Scoped AI Bar, and Zoomable Calendar Agent

## Context

- Entry chunk gzip is currently `364.1 KB` against a strict `365.0 KB` ceiling. Every new UI module and helper for R25 MUST live inside lazy-loaded chunks (`Footer`, `MeteorCapture`, `WaitlistView`, `MonthView` / `MeteorCalendarView`, `MapView`, `MapsSettings`) so entry chunk size stays unchanged or decreases.
- OpenTodo enforces `Content-Security-Policy: connect-src 'self'`. Any optional per-user Amap Web Service API call must be proxied through the Go server, and the user's API key must be stored encrypted at rest on the server (`settings.SecretsFile` wrapped by `meteorVault`'s AES-GCM key), never echoed in cleartext or written to sync op-logs.

## Decisions

### D1: Map Loading Resilience, Optional Per-User Amap Supplement & GCJ-02 Conversion

- `MapView.tsx` gains a visible loading overlay until `load` / `idle` or error, a retry button on style/tile error, and in Meteor mode defaults empty maps to `[104.066, 30.658]` at `zoom: 4.5` (or the user's most recent location coordinates) rather than `[0, 20], zoom: 1`.
- `internal/maps/geocode.go` adds `SearchWithBias(ctx, q, lang, limit, biasLat, biasLon)` forwarding `lat` & `lon` to Photon when valid.
- `internal/httpapi/meteor_maps.go` provides:
  - `GET / PUT / DELETE /api/meteor/maps-key` (session-only, storing each user's optional Amap Web Service Key encrypted per `uid` in `meteor-maps-keys`, returning `{ configured: bool, masked: string }`).
  - `GET /api/meteor/places/search` and `GET /api/meteor/places/reverse`: if the user configured an Amap key, queries `restapi.amap.com/v3/place/text` (or `/v3/geocode/regeo`) with optional `city` and `location` bias, converts GCJ-02 coordinates to WGS-84 (`gcj02ToWGS84`) so pins align on OpenStreetMap vector tiles, and falls back transparently to `s.maps.SearchWithBias` / `Reverse` when unconfigured or on upstream failure.

### D2: Context-Aware Location Disambiguation & Mandatory Review Confirmation

- Local helper `inferLocationContext(tasks, places, targetDate)` computes:
  1. **Recent trip anchor (`±3` days around `targetDate`)**: extracts city/place names and coordinates from tasks scheduled within 3 days of the draft (e.g. a trip to Wuhan the day before).
  2. **Frequent area (last 30 days + saved `places`)**: identifies the user's highest-frequency city/district and centroid coordinates (e.g. Chengdu Pidu District).
- `POST /api/meteor/parse` accepts optional `autoLocation` and bounded `locationContext` (`recentCities`, `frequentArea`, `savedPlaces`) and may emit `location` and `locationHint` on drafts; local parsing (`parse.ts`) extracts Chinese venue phrases when offline or local.
- When a draft has a detected location, `DraftLocationBar.tsx` displays `识别到地点，是否添加或修改？` with the highest-probability candidate pre-ranked, a badge explaining the context match, an alternative candidate dropdown, an interactive map picker dialog, a text-only option, and an explicit confirm / disable toggle. Unconfirmed auto-detected locations prompt confirmation before final save so ambiguous homonyms never bind silently.

### D3: Strict 4-Route AI Bar & Code-Level Scope Read-Only Enforcement

- `Footer.tsx` renders the bottom bar only on:
  1. `today` (`MeteorCapture` — personal + writable `@` projects);
  2. Calendar routes (`month`, `week`, `day`, `quarter`, `plan` — `CalendarAgentBar`);
  3. `assigned` (`MeteorCapture` in `collab` scope — writable shared projects only; personal tasks forced `readOnly` in matching and rejected on update in `applyCapturePlan`);
  4. `project` (`MeteorCapture` in `project` scope when writable — auto-binds `route.id`; all tasks with `project_id !== route.id` forced `readOnly` in matching and rejected on update in `applyCapturePlan`).
- `WaitlistView.tsx` adds `+ 新建待安排` in its header and empty state, opening a lightweight creation dialog.

### D4: Zoomable Year↔Month Calendar, Two-Tier Highlighting, Marquee Box-Select & Calendar Agent

- Clicking `日历` in Meteor navigation opens `month`, rendered by lazy-loaded `MeteorCalendarView.tsx` (with switcher for `年 · 月 · 周 · 日`, delegating `week` and `day` to `CalendarView` while keeping `CalendarAgentBar` active).
- **Smooth Year ↔ Month animation**: `MeteorCalendarView` supports a 12-month Year overview and expanded Month grid; clicking a month card animates smoothly into that Month (`scale`/`opacity` CSS transition with `prefers-reduced-motion` fallback), and clicking `收起至全年` smoothly animates back out.
- **Two-tier selection & desktop marquee**:
  - Whole-day selection (`selectedDays`) renders a solid accent border, soft tinted fill, and header check badge.
  - Partial-task selection (`selectedTaskIds` on unselected days) renders a dashed day border with `已选 k/n` badge while highlighting only the chosen task pills with a solid accent ring and left accent stripe.
  - Dragging from empty cell space on desktop draws a marquee rectangle selecting intersected days (or intersected task pills when `按事项框选` / `Alt` is active), while dragging a task pill directly reschedules it.
- **Stateless Calendar Agent (`POST /api/meteor/calendar-agent` + local fallback) & One-Step Short-Window Rollback**:
  - Accepts bounded selected/visible tasks (`t1`..`t40`, including `location` and `readOnly`), `selectedDays`, `writableProjects`, and `categories`.
  - Emits `workflow` (batch set project, add/set labels, reschedule/shift days, move to Waitlist, or delete -> rendered as a zero-fluff workflow confirmation card with shared-project visibility warnings and skipped read-only notices), `answer` (concise bullet points factoring in task locations and schedule), `create` (defaulting to the single selected day), or `clarify` (asking the user to pick a specific day/time when multiple days are selected or timing is unclear).
  - Executing a workflow stores pre-mutation task snapshots alongside the current `db.outbox` revision marker; any subsequent write anywhere in the database immediately invalidates the rollback offer.
