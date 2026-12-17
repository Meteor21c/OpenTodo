#!/usr/bin/env bash
# Build on the workstation. Never compile on the production host.
set -euo pipefail
cd "$(dirname "$0")/../.."
export OPENTODO_VERSION="${1:?Pass a new release build number}"
node deploy/meteor/release.mjs "$OPENTODO_VERSION"
export VITE_METEOR_STABLE=1
export VITE_METEOR_PHONE=1 VITE_METEOR_DESKTOP=1
[[ "$OPENTODO_VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+-meteor\.[0-9]+$ ]]
: "${WEB_SIGNING_KEY:?Path to the private web signing key, outside the repository}"
test -f "$WEB_SIGNING_KEY"
out="$PWD/../releases/$OPENTODO_VERSION"
test ! -e "$out"
test ! -e "bin/$OPENTODO_VERSION"
mkdir -p "$out" bin
# Keep previous assets intact and never mix chunks from different releases.
if test -e internal/web/dist/index.html; then
    dest=$(mktemp -d "$PWD/bin/previous-web.XXXXXX")
    mv internal/web/dist "$dest/dist"
    mkdir -p internal/web/dist
    cp "$dest/dist/.gitkeep" internal/web/dist/.gitkeep
fi
(
    cd web
    npm run typecheck
    ./node_modules/.bin/vite build --emptyOutDir false
    node scripts/app-manifest.mjs
    # Archive this build's uncompressed files outside the embedded distribution.
    node scripts/compress-dist.mjs --keep-originals "$(mktemp -d "$PWD/../bin/original-assets.XXXXXX")"
)
go run ./cmd/websign sign internal/web/dist
node deploy/meteor/verify.mjs
node scripts/bundle-budget.mjs
flags="-s -w -X main.version=$OPENTODO_VERSION"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="$flags" -o "$out/opentodo" ./cmd/opentodo
go build -trimpath -ldflags="$flags" -o "bin/$OPENTODO_VERSION" ./cmd/opentodo
(cd "$out" && shasum -a 256 opentodo > SHA256SUMS && gzip -c opentodo > opentodo-linux-amd64.gz)
