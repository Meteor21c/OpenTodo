# Design

## Compression

Scoped `location = /app-manifest.json` and `location = /sw.js` blocks enable `gzip on`, `gzip_proxied any`, and `gzip_vary on` without affecting API, sync, or SSE routes. Signed payload bytes decoded by `fetch()` are unchanged.

## Update serialization

`sw.ts` wraps `checkForUpdate(env)` in `navigator.locks.request('opentodo-app-update', ...)` when Web Locks are available. When an installing worker waits on the active worker, it subsequently reads the committed `payloadHash` and exits without re-downloading staged assets.

## Progress and timeout

`stage()` separates cache-reused files from network downloads up front so `total` counts only files fetched from the server. Throttled progress updates (`~150 ms`) flow directly via `clients.matchAll({ includeUncontrolled: true, type: 'window' })`. `release.ts` tracks active progress in a store and resets its 45-second stall timer on every progress event (capped at 5 minutes).
