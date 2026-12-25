# Design: Meteor Location Fallback & Map Polish

## 1. Backend Chinese Compound Location Parsing & Fallback (`internal/httpapi/meteor_maps.go`)

- `parseChineseCompoundLocation(raw string)` inspects trailing parenthetical segments `（...）` or `(...)`:
  - Only splits a trailing parenthetical as an embedded address when its interior has at least 4 runes and contains Chinese address indicators (`省|市|区|县|路|街|道|巷|号|大道|广场|栋|层|弄|镇|乡|村`). This keeps branch suffixes like `(总店)` attached to `venueName` (`萍姐火锅·公路夜市(总店)`) while separating `四川省成都市成华区玉双路9号3栋1层` into `embeddedAddr`.
  - Extracts `city` (without trailing `市`), `district` (e.g. `成华区`), and `road` (e.g. `玉双路`, `红星路三段`) after stripping administrative prefixes so Photon receives clean street queries like `成都 玉双路`.
- Response item type `meteorPlaceResult` embeds `maps.Result` and adds `Approximate bool json:"approximate,omitempty"`.
- Zero overhead for landmarks that already hit on the primary query (`成都东站` returns identical results on the very first Photon call).
- When `explicitCity` is extracted from the query itself (e.g. `成都市`), fallback candidates are verified to match `explicitCity` (checking `Name`/`Address`) so chain stores in unrelated cities are filtered out.
- Synthesized road/district fallback candidate places clean `venueName` in `Name`, preserves the full `embeddedAddr` in `Address`, attaches the street/district `Lat`/`Lon`, and sets `Approximate: true`.

## 2. Frontend Text-Only Upgrade, Transparent Draft Confirmation, and Privacy-Preserving Lookup

- `meteorMapsSearchHref(query: string)` generates an HTTPS Amap search link (`https://uri.amap.com/search?keyword=...&callnative=0`) that works reliably across iOS Safari/WKWebView, Android, macOS, and Windows without dead `geo:` URIs on iOS.
- `MeteorTaskLocationCard.tsx`:
  - When `currentLoc` lacks coordinates (`!hasCoords`): renders a quiet `未关联地图坐标（仅文字地点）` hint, shows `补全地图定位` (which opens the search picker pre-filled with the current venue/address to fetch coordinates or pick on map), and keeps `在地图中打开` wired to `meteorMapsSearchHref`.
- `DraftLocationBar.tsx`:
  - Disables primary confirmation while `searching && !topCandidate` (showing `正在匹配地图坐标…`), preventing accidental premature text-only saves.
  - When `!searching && !topCandidate`, surfaces an explicit hint (`纯文字地点（无地图坐标）`) and changes the confirm chip text to `仅保存文字地点`.
  - When confirmed without coordinates, renders a compact `无地图坐标` badge next to the confirmed venue.
  - When `cand.approximate` is true, displays `附近道路定位 · 可点地图微调`.
- `MeteorCapture.tsx`:
  - Separates history-bias sharing (`allowBias = !encrypted && shareCandidates && !state.all`) from remote place lookup eligibility (`disableRemote: encrypted`). Encrypted accounts still never touch remote place endpoints; All Workspaces and local-capture non-encrypted users strip cross-workspace history bias while retaining explicit venue geocoding and map picking.

## 3. Mobile MapLibre Attribution Button Fix (`web/src/index.css`)

- Add `.ui-map .maplibregl-ctrl-attrib-button { min-height: 0; min-width: 0; }` inside `@media (pointer: coarse)` alongside the existing targeted exemptions (`[data-sidebar-edge]`, `.note-ref-check`, `.ot-learn-more`), and enforce `background-repeat: no-repeat; background-position: center;` on the unlayered `.ui-map .maplibregl-ctrl-attrib .maplibregl-ctrl-attrib-button.maplibregl-ctrl-attrib-button` rule.
