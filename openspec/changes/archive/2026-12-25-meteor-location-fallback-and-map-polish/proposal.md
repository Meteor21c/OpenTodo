# Change: Meteor Chinese Compound Address Fallback, Text-Only Location Upgrade, Transparent Draft Confirmation, and Mobile Map Attribution Fix

## Why

Real mobile screenshots from Meteor 2.3.12 surfaced four linked location-card and map-preview usability gaps when users do not configure a personal Amap Web Service API Key (relying on the built-in Photon / OpenStreetMap geocoder):

1. **Compound Chinese shop/address strings return zero coordinates**: Major landmarks such as `成都东站` hit Photon directly and save coordinates (rendering an embedded map preview and `在地图中打开`), whereas restaurant/venue strings with parenthetical full addresses such as `萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）` return `0` hits on Photon, silently falling back to a text-only location without coordinates, map preview, or external map button.
2. **Existing text-only locations have no external map link or quick coordinate completion**: `MeteorTaskLocationCard` hides `在地图中打开` whenever `lat`/`lon` are absent and offers no one-tap `补全地图定位` workflow for existing text-only tasks.
3. **Silent text-only fallback & overly broad remote search blocking on capture drafts**: Clicking `确认添加` in `DraftLocationBar` while geocoding is still in flight—or when zero results return—silently saves a text-only location without telling the user it lacks map coordinates. Furthermore, `MeteorCapture` previously passed `disableRemote: !mayShare`, which blocked place coordinate lookup even for non-encrypted users in All Workspaces or local capture mode.
4. **Tiled 2×2 MapLibre attribution icon on mobile**: Under `@media (pointer: coarse)`, the global `44px` minimum button size in `index.css` stretches MapLibre's `24×24px` `.maplibregl-ctrl-attrib-button` without `background-repeat: no-repeat`, tiling the black `i` SVG icon into a 2×2 grid in the corner of every mobile map.

## What Changes

- **Backend (`internal/httpapi/meteor_maps.go`)**:
  - Parse Chinese compound location strings (`店名（省市区路号栋层）` and standalone Chinese street addresses) into clean venue name, embedded address, city, district, and street components.
  - When Amap returns zero hits on a compound string, retry with the extracted venue name and city before falling back.
  - When built-in Photon returns zero hits, run a bounded progressive fallback cascade (city + venue name → city + street/road → city + district, enforcing explicit city consistency so wrong-city chain stores are never returned) and synthesize an approximate candidate preserving the clean `name` and full `address` with `approximate: true`.
- **Frontend (`web/src/lib/meteorLocations.ts`, `DraftLocationBar.tsx`, `MeteorCapture.tsx`, `MeteorTaskLocationCard.tsx`, `r25Copy.ts`, `meteorTaskDetailCopy.ts`)**:
  - Extend `MeteorMapResult` and `RankedLocationCandidate` with optional `approximate?: boolean` and display clear Chinese reason labeling (`附近道路定位 · 可点地图微调`).
  - Add `meteorMapsSearchHref(query)` so text-only locations in `MeteorTaskLocationCard` still offer `在地图中打开`, display an unobtrusive `未关联地图坐标（仅文字地点）` hint, and provide a one-tap `补全地图定位` trigger that opens the location picker pre-populated to resolve coordinates.
  - Prevent premature text-only confirmation in `DraftLocationBar` while geocoding is in flight, distinguish `仅保存文字地点` vs `确认添加` when no coordinates matched, badge text-only confirmed pills with `无地图坐标`, and scope `MeteorCapture`'s `safeLocationContext` so only encrypted accounts disable remote place lookup (while stripping cross-workspace history bias whenever `!allowBias`).
- **Map CSS (`web/src/index.css`, `web/src/app/meteor/meteor.css`)**:
  - Exempt `.ui-map .maplibregl-ctrl-attrib-button` from the coarse-pointer `44px` button clamp and enforce `background-repeat: no-repeat; background-position: center;` so the mobile map corner displays a single crisp `i` icon.

## Impact

- No op-log schema changes, no new dependencies, no new mandatory environment variables, no change to encrypted-account privacy guarantees.
- Web/server change only; desktop installers remain on `2.3.9`.
