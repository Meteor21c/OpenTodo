## 1. Return to the same desktop
- [x] 1.1 Test start, browser return and session-only completion including failure and cancellation with go test ./internal/httpapi and go test ./....
- [x] 1.2 Test the loopback listener, cancellation, timeouts, provider allowlist and isolated fallback with cargo test and desktop npm test.

## 2. Interface
- [x] 2.1 Cover the default browser action, return, cancellation, retry, in-app alternative and older hosts with web npm test and npm run build.
- [x] 2.2 Exercise the desktop with an isolated issuer, review light and dark layouts, and confirm no calendar navigation or loss of drafts.

## 3. Verification
- [x] 3.1 Document the user experience, deployment and API, add a changelog fragment and run make docs and make docs-check.
- [x] 3.2 Run make check and validate the archived OpenSpec tree with make openspec-validate.
- [x] 3.3 Verify initial workspace sync during a draft with the calendar capture UI suite and the isolated desktop.
