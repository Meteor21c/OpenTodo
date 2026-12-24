## 1. Model and client

- [x] 1.1 Remove semantic preflight gates and verify provider requests, prompt guidance, valid questions and invalid replies with `go test ./...`.
- [x] 1.2 Update all entry points and verify continuations, privacy, failure, manual mode and AI reminder refinements with `npm test` in web/.
- [x] 1.3 Check provenance and review controls in `make preview` and `make shots` at 390 and 1280 px in both themes.

## 2. Delivery

- [x] 2.1 Update help and changelog, run `make docs`, `make docs-check`, `npm run build` in web/ and `make bundle-budget`.
- [x] 2.2 Run `make check` and strict OpenSpec validation. Record any environmental limits separately.
