# Proposal: Meteor Smart Locations, 4-Scope AI Bar, and Zoomable Calendar Agent

## Why

1. **Map loading feedback & context-aware Chinese location capture**: On first load, `MapView` gives no loading or retry state while tiles and CJK glyphs fetch through the proxy, defaults to `[0, 20], zoom: 1` when no pins exist, and lacks coordinate proximity bias in built-in geocoding. Furthermore, Meteor smart capture does not yet extract task locations or disambiguate homonym venues using the user's recent trips (e.g. yesterday's trip to Wuhan) and frequent areas (e.g. Chengdu Pidu District), nor let users optionally supply their own Amap (高德) Web Service API Key to supplement domestic POI search.
2. **Focused 4-entry AI bar & strict write-scope isolation**: Showing the bottom AI composer on list-browsing views (Lists hub, Waitlist, Upcoming, Labels) clutters the viewport and overlaps with Today/Calendar. The AI composer should appear strictly on Today, Calendar, Collaboration/Assigned (where non-shared items are read-only), and inside a specific writable Project (auto-binding that project, with items outside that project read-only), while Waitlist gets a dedicated `+ 新建待安排` button.
3. **Calendar core upgrade with zoomable Year↔Month view, multi-select, and workflow Agent**: Meteor Calendar needs to evolve from a passive viewer into a primary planning and batch-management workspace: defaulting to Month view with smooth animated Year↔Month expansion/collapse, distinct visual highlighting for whole-day selection versus partial-task selection, desktop marquee box-selection, a grouped-by-day selection bar, and a concise, low-context Calendar Agent supporting location-aware preparation Q&A, selected-day task creation (with ambiguity clarification), confirmed batch workflow execution, and a single-step rollback that auto-expires as soon as any other edit occurs.

## What Changes

- **Repaired built-in map + optional per-user Amap Web Service Key + smart location capture**:
  - Add loading skeleton, retry feedback, China-centered default viewport (when no pins exist in Meteor), domestic external-map jump link on desktop, Nginx buffering for `/api/v1/maps/`, and coordinate proximity bias (`lat`/`lon`) in built-in geocoding.
  - Add encrypted per-user Amap Web Service Key storage (`GET/PUT/DELETE /api/meteor/maps-key`) and proxied search/reverse endpoints (`/api/meteor/places/search`, `/api/meteor/places/reverse`) with GCJ-02 to WGS-84 coordinate conversion and automatic fallback to built-in geocoding.
  - Add toggleable automatic location recognition in AI and local capture, ranking candidates using `±3`-day trip anchors, 30-day frequent areas, and saved places, with an explicit review-card confirmation prompt (`识别到地点，是否添加或修改？`), alternative candidate switcher, map point picker, and manual disable toggle.
- **4-route AI bar whitelist, code-level scope read-only boundaries, and Waitlist quick-create**:
  - Restrict Meteor's bottom AI bar strictly to `today`, Calendar (`month`/`week`/`day`/`quarter`/`plan`), `assigned` (Collaboration hub & list), and writable `project` (`route.id`).
  - Enforce code-level read-only guards in candidate matching and plan execution so Collaboration AI actions can only write to editable shared projects and Project AI actions auto-bind `route.id` and treat all tasks outside `route.id` as read-only.
  - Add `+ 新建待安排` dialog in `WaitlistView` header and empty state.
- **Upgraded Meteor Calendar workspace & Calendar Agent**:
  - Default Meteor Calendar navigation to Month view with smooth animated Year (12-month overview) ↔ Month expand/exit transitions, distinct whole-day vs partial-task selection highlighting, desktop empty-space marquee box-selection, mobile multi-select toggle, and a grouped-by-day selection summary bar.
  - Add `POST /api/meteor/calendar-agent` (plus offline local fallback) and `CalendarAgentBar` supporting concise preparation/help answers (factoring in locations and schedules), selected-day task creation with clarification prompts when multi-day or time is ambiguous, zero-fluff confirmed batch workflow cards (move project, change labels, reschedule/shift days, move to Waitlist, delete, with shared-visibility and read-only warnings), and a one-step rollback snapshot invalidated upon any subsequent edit.

## Impact

- Go backend: `internal/maps/geocode.go`, `internal/httpapi/meteor.go`, new `internal/httpapi/meteor_maps.go`, new `internal/httpapi/meteor_calendar_agent.go`, and `deploy/meteor/nginx.conf.tmpl`.
- Frontend (lazy-loaded chunks keeping entry gzip `<= 365 KB`): `MapView.tsx`, `MapsSettings.tsx`, `PlacesView.tsx`, `Footer.tsx`, `navigation.ts`, `WaitlistView.tsx`, `MeteorCapture.tsx`, and new lazy modules for smart location confirmation, Meteor zoomable Month/Year calendar + marquee selection, and Calendar Agent workflow & rollback.
