## 1. Safe capture
- [x] 1.1 Verify versioned question, format repair and deduplicated job contracts with HTTP API tests.
- [x] 1.2 Verify missing source, continuation, errors, recovery and reminder-only changes with web tests.
## 2. Context and review
- [x] 2.1 Exercise automatic and locked modes, scope limits and actual sharing in both entry points.
- [x] 2.2 Test interval, recurrence, conflict, local scheduling and reversible plan previews.
- [x] 2.3 Test authenticated provider calls, location reuse, failure and travel recalculation with mock data.
## 3. Verification
- [x] 3.1 Exercise desktop and phone review in light and dark, run npm test and npm run build in web/ and go test ./... .
- [x] 3.2 Update help and changelog, run make docs, make docs-check, make openspec-validate and make check.

### Separate field verification (3.3, pending)

Real-channel image quality and latency, live map coverage and physical-device resume have not been measured. The release checks use simulated providers and browser viewports. Field verification requires a separate authorized session and remains open after this release.
