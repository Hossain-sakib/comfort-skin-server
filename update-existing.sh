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
archive=${2:-}
if [[ -z $archive ]]; then
  archive=$stage/release.tar.gz
  curl -fsSL "https://api.github.com/repos/Hossain-sakib/comfort-skin-server/tarball/$release" -o "$archive"
fi
mkdir "$stage/release"
tar -xzf "$archive" -C "$stage/release" --strip-components=1
build=$stage/release
test -f "$build/dist/src/server.js"
test -f "$build/storefront/index.html"
test -f "$build/catalog-media.json"
test -d "$build/storefront/catalog"
cmp "$build/package-lock.json" "$app/package-lock.json"

cp -a "$build/dist/." "$app/dist/"
cp -a "$build/migrations/." "$app/migrations/"
cp -a "$build/storefront/assets/." "$app/storefront/assets/"
cp -a "$build/storefront/brand/." "$app/storefront/brand/"
mkdir -p "$app/storefront/catalog"
cp -a "$build/storefront/catalog/." "$app/storefront/catalog/"
install -m 644 "$build/catalog-media.json" "$app/catalog-media.json"

if [[ ${COMFORT_SKIN_PUBLISH_CATALOG:-0} == 1 ]]; then
  cd "$app"
  export NODE_ENV=production DATABASE_PATH="$database"
  if command -v node >/dev/null && [[ $(node -p 'Number(process.versions.node.split(".")[0]) >= 24') == true ]]; then
    node dist/src/seed-catalog-drafts.js --publish-grouped
  else
    npx --yes node@24 dist/src/seed-catalog-drafts.js --publish-grouped
  fi
fi

install -m 644 "$build/storefront/index.html" "$app/storefront/index.html.update"
mv "$app/storefront/index.html.update" "$app/storefront/index.html"
echo 'Comfort Skin update copied. Restart the comfortskinbd.com Node.js app in Hostnin.'
