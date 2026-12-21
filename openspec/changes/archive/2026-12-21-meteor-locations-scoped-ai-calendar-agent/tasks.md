## 1. Repaired Built-in Map, Optional User Amap Key & Smart Location Capture

- [x] 1.1 Add Nginx `/api/v1/maps/` buffering in `deploy/meteor/nginx.conf.tmpl`, add `SearchWithBias` (`lat`/`lon`) in `internal/maps/geocode.go`, and implement encrypted per-user Amap Web Service Key management (`GET/PUT/DELETE /api/meteor/maps-key`) plus proxied GCJ-02→WGS-84 search/reverse (`/api/meteor/places/search`, `/api/meteor/places/reverse`) with automatic built-in fallback in `internal/httpapi/meteor_maps.go`.
- [x] 1.2 Improve `MapView.tsx` & `locations.ts` with loading/retry feedback, China default center/zoom on empty Meteor maps, and domestic desktop external-map links; add per-user Amap Key & `autoLocation` switch UI in `MapsSettings.tsx` / `PlacesView.tsx`.
- [x] 1.3 Extend `internal/httpapi/meteor.go`, `web/src/meteor/parse.ts`, `meteorLocations.ts`, `DraftLocationBar.tsx`, and `MeteorCapture.tsx` for history-aware (`±3`-day trip anchor + 30-day frequent area + saved places) location extraction, candidate ranking, map picker fallback, and explicit review-card confirmation.

## 2. 4-Route Scoped AI Bar, Hard Read-Only Scope Guards & Waitlist Quick-Create

- [x] 2.1 Restrict `Footer.tsx` AI composer strictly to `today`, Calendar views, `assigned`, and writable `project`, mounting `CalendarAgentBar` on Calendar views and `MeteorCapture` on the other three.
- [x] 2.2 Enforce code-level scope isolation in `MeteorCapture.tsx`, `meteorMatch.ts`, and `meteorCapture.ts` so `project` routes auto-bind `route.id` and treat outside tasks as read-only, and `assigned` routes restrict writes strictly to editable shared collaborative projects while treating personal tasks as read-only.
- [x] 2.3 Add `+ 新建待安排` quick-create button and dialog in `WaitlistView.tsx` header and empty state.

## 3. Zoomable Year↔Month Calendar, Multi-Select/Marquee & Calendar Workflow Agent

- [x] 3.1 Build lazy-loaded `MeteorCalendarView.tsx` (defaulting Meteor `日历` nav to `month`) with smooth animated 12-month Year ↔ Month expand/exit transitions, distinct whole-day vs partial-task selection highlighting, desktop empty-space marquee box-selection, and mobile multi-select mode.
- [x] 3.2 Add `POST /api/meteor/calendar-agent` in `internal/httpapi/meteor_calendar_agent.go` and client/offline engine `meteorCalendarAgent.ts` + `CalendarAgentBar.tsx` with grouped-by-day selection drawer, concise location-aware preparation/help Q&A, selected-day task creation + ambiguity clarification, confirmed batch workflow execution, and single-step rollback invalidated on any subsequent edit.

## 4. Tests, Visual Verification, OpenSpec Archive & Branch Push

- [x] 4.1 Add Go tests (`meteor_maps_test.go`, `meteor_calendar_agent_test.go`) and Vitest unit/UI suites covering GCJ-02→WGS-84 conversion, history-based location disambiguation & confirmation, 4-route scope guards, Waitlist quick-create, calendar multi-select/workflow execution, and auto-expiring rollback.
- [x] 4.2 Run all repository checks (`typecheck`, `lint`, `ui-lint`, `i18n-check`, `openspec-validate`, `docs-check`, `bundle-budget <= 365 KB`, Vitest, Go tests) and Playwright desktop (`1280×860`) & phone (`390×844`, light/dark) visual verification, archive OpenSpec, and push `meteor/main` without triggering a production release.
