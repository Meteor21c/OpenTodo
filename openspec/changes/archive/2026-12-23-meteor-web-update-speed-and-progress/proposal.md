# Speed up signed web updates and show download progress

## Why

Web updates over the Korea server (`todo.meteor21c.fun`) transfer uncompressed manifests and service worker scripts and, when a new `sw.js` installs during startup, both the active and installing workers can download the same changed assets concurrently. Meanwhile, manual checks time out after 25 seconds without showing download progress, making active downloads look stuck.

## What changes

- Enable scoped gzip compression for `/app-manifest.json` and `/sw.js` in the Meteor nginx template while keeping `no-store, no-transform` and `Vary: Accept-Encoding`.
- Serialize concurrent service worker update checks using the Web Locks API (with graceful fallback when unavailable) so active and installing workers do not download the same release assets twice.
- Emit throttled update download progress (`phase`, `version`, `done`, `total`) from `appInstall.ts` through `sw.ts` to open windows.
- Display a determinate progress bar and file count in the Meteor version card during active downloads, and switch manual update checks from a fixed 25-second timeout to an activity-resetting stall timeout (45s idle, 5m max).

The signed-web-app trust checks, manifest verification, cache promotion rules, and API/SSE routes remain unchanged.
