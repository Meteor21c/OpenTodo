## Decisions

1. A reviewed stable release file pairs a public SemVer with the strictly increasing OpenTodo build identifier. The existing operator signature covers the notes as part of the web manifest. Publish the same file to the workshop and GitHub. Never trust a remote action URL.
2. The existing service worker is responsible for staged installation. Check in the foreground, on reconnect and on request. Never show an unverified release as ready. Deduplicate notices by build, let people postpone them and keep the manual action available. The database and trust warnings take priority. Keep previews and upstream builds on their own paths.
3. Use a branded, installable web manifest for the same origin and start URL. Only the workshop carries public examples. The local launcher opens the live account and never starts an example server.
4. Publish immutable artifacts and a checksum from a clean tree. Preserve a rollback copy of the previous deployment and make the workshop manifest visible only after verifying the live build. No account data, operator configuration or private keys belong in the release.
