## Tasks

- [x] 1.1 Implement Chinese compound venue/address parsing, Amap compound retry, and city-guarded Photon progressive street/district fallback with `approximate` metadata in `internal/httpapi/meteor_maps.go`, plus unit tests in `internal/httpapi/meteor_r25_test.go`.
- [x] 1.2 Extend `web/src/lib/meteorLocations.ts`, `r25Copy.ts`, and `meteorTaskDetailCopy.ts` with `MeteorMapResult.approximate`, `meteorMapsSearchHref`, approximate candidate ranking metadata, and pure-Chinese labels.
- [x] 1.3 Update `DraftLocationBar.tsx`, `MeteorCapture.tsx`, and `MeteorTaskLocationCard.tsx` for transparent coordinate/text-only status, in-flight confirm guard, non-encrypted All Workspaces / local-mode lookup without history-bias leakage, and text-only `补全地图定位` + `在地图中打开`.
- [x] 1.4 Fix `.maplibregl-ctrl-attrib-button` coarse-pointer sizing and `background-repeat: no-repeat` in `web/src/index.css` and wrap/overflow/flex-shrink safety in `web/src/app/meteor/meteor.css`.
- [x] 1.5 Add unit and UI tests covering compound address fallback, text-only location detail card, transparent draft confirmation, and attribution CSS contract.
- [x] 1.6 Run `make openspec-validate`, Go tests, Vitest, lint/typecheck/knip/ui-lint/i18n-check, `bundle-budget`, and capture desktop (`1280px`) & mobile (`390px`) light/dark Playwright verification screenshots.
