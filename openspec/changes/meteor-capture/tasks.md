## Build and verify

- [x] Implement the owner-only parsing endpoint and verify authorization, input bounds and fake-provider behavior with go test ./internal/httpapi -run TestMeteor.
- [x] Implement local Chinese parsing, validation and fallback, then run npm test -- src/meteor/parse.test.ts from web/.
- [x] Add the capture panel and verify editing, cancellation and confirmed writes on desktop and narrow layouts.
- [ ] Verify the integrated application with go test ./..., npm test and npm run build from web/, then make check before upstream submission.
