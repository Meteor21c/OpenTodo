## ADDED Requirements

### Requirement: Chinese compound address fallback, text-only location navigation, and clean mobile map attribution

Meteor place search (`/api/meteor/places/search`) SHALL fall back cleanly for Chinese compound venue strings and full street addresses when the built-in geocoder returns zero exact hits, task detail location cards SHALL keep external map search and coordinate completion available for text-only locations, draft location confirmation SHALL clearly distinguish matched coordinates from text-only saves, and mobile embedded maps SHALL render a single non-tiled attribution icon.

#### Scenario: Compound Chinese venue and street address resolves to road-level coordinates without Amap key
- **WHEN** a user without a personal Amap key searches `萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）` and Photon returns zero hits for the full string
- **THEN** `/api/meteor/places/search` parses the venue name and embedded Chengdu address, falls back to the city and street (`成都 玉双路`), filters out wrong-city hits, and returns an approximate candidate with `name: "萍姐火锅·公路夜市(总店)"`, `address: "四川省成都市成华区玉双路9号3栋1层"`, valid `lat`/`lon`, and `approximate: true`

#### Scenario: Text-only location in task detail offers external map search and one-tap coordinate completion
- **WHEN** a user opens `MeteorTaskLocationCard` for a task whose saved location has text only (`lat`/`lon` absent)
- **THEN** the card indicates that no map coordinates are attached, provides `补全地图定位` to open the pre-filled location picker, and keeps `在地图中打开` available via a search link

#### Scenario: Draft confirmation avoids premature text-only saves and badges coordinate status
- **WHEN** a detected location is still resolving or returns zero remote candidates on `DraftLocationBar`
- **THEN** the confirm button waits while geocoding is in flight, explicitly labels text-only fallback when no coordinates match, displays `附近道路定位 · 可点地图微调` for approximate fallback candidates, and keeps remote place lookup enabled for non-encrypted All Workspaces / local capture while omitting cross-workspace history bias

#### Scenario: Mobile embedded map renders a single non-tiled attribution button
- **WHEN** an embedded `LocationMap` renders on a coarse-pointer mobile viewport (`390px`)
- **THEN** `.maplibregl-ctrl-attrib-button` stays `24×24px` with `background-repeat: no-repeat` instead of stretching to `44×44px` and tiling into a 2×2 icon grid
