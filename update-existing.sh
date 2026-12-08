#!/usr/bin/env bash
set -euo pipefail

release=${1:-}
if [[ ! $release =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Supply the Comfort Skin release commit.' >&2
  exit 1
fi

app=${COMFORT_SKIN_APP_DIR:-"$HOME/websites/comfortskinbd.com/comfort-skin-live"}
database=${COMFORT_SKIN_DATABASE_PATH:-"$HOME/comfort-skin-data/comfort-skin.sqlite"}
if [[ ! -f $app/passenger.cjs || ! -f $database ]]; then
  echo 'The Comfort Skin app or its database was not found. Check the app path and DATABASE_PATH.' >&2
  exit 1
fi

stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
curl -fsSL "https://codeload.github.com/Hossain-sakib/comfort-skin-server/tar.gz/$release" -o "$stage/release.tar.gz"
mkdir "$stage/release"
tar -xzf "$stage/release.tar.gz" -C "$stage/release" --strip-components=1
build=$stage/release
test -f "$build/dist/src/server.js"
test -f "$build/storefront/index.html"
cmp "$build/package-lock.json" "$app/package-lock.json"

cp -a "$build/dist/." "$app/dist/"
cp -a "$build/migrations/." "$app/migrations/"
cp -a "$build/storefront/assets/." "$app/storefront/assets/"
cp -a "$build/storefront/brand/." "$app/storefront/brand/"

cd "$app"
export NODE_ENV=production DATABASE_PATH="$database"
if command -v node >/dev/null && [[ $(node -p 'Number(process.versions.node.split(".")[0]) >= 24') == true ]]; then
  node dist/src/seed-catalog-drafts.js --publish-preview
else
  npx --yes node@24 dist/src/seed-catalog-drafts.js --publish-preview
fi

install -m 644 "$build/storefront/index.html" "$app/storefront/index.html.update"
mv "$app/storefront/index.html.update" "$app/storefront/index.html"
echo 'Comfort Skin update copied. Restart the comfortskinbd.com Node.js app in Hostnin.'
