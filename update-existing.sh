#!/usr/bin/env bash
set -euo pipefail

source_build=false
if [[ ${1:-} == --source ]]; then
  source_build=true
  shift
fi

release=${1:-}
if [[ ! $release =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Supply the Comfort Skin server release commit.' >&2
  exit 1
fi
if $source_build && [[ ! ${2:-} =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Supply the Comfort Skin client release commit.' >&2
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
download() {
  local repo=$1 ref=$2 output=$3
  curl -fsSL --retry 3 "https://api.github.com/repos/Hossain-sakib/$repo/tarball/$ref" -o "$stage/$repo.tar.gz"
  mkdir "$output"
  tar -xzf "$stage/$repo.tar.gz" -C "$output" --strip-components=1
}

build=$stage/release
storefront=$build/storefront
if $source_build; then
  download comfort-skin-server "$release" "$build"
  download comfort-skin-client "$2" "$stage/client"
  (cd "$build" && npm ci --include=dev && npm run build)
  (cd "$stage/client" && npm ci --include=dev && VITE_API_BASE=/api npm run build)
  storefront=$stage/client/dist
elif [[ -n ${2:-} ]]; then
  mkdir "$build"
  tar -xzf "$2" -C "$build" --strip-components=1
else
  download comfort-skin-server "$release" "$build"
fi
test -f "$build/dist/src/server.js"
test -f "$storefront/index.html"
test -f "$build/catalog-media.json"
test -d "$storefront/catalog"
expected=$(grep -oE '/assets/index-[^"]+\.js' "$storefront/index.html")
test -f "$storefront$expected"
# Build tooling may change while the hosting app keeps the same installed runtime packages.
node --input-type=commonjs - "$build/package-lock.json" "$app/package-lock.json" <<'NODE'
const { readFileSync } = require('node:fs');
const { isDeepStrictEqual } = require('node:util');

function runtimeLock(file) {
  const lock = JSON.parse(readFileSync(file, 'utf8'));
  const root = lock.packages?.[''];
  if (![2, 3].includes(lock.lockfileVersion) || !root) {
    throw new Error('The server lockfile format is unsupported.');
  }

  return {
    dependencies: root.dependencies ?? {},
    optionalDependencies: root.optionalDependencies ?? {},
    peerDependencies: root.peerDependencies ?? {},
    packages: Object.fromEntries(Object.entries(lock.packages).filter(([path, entry]) => path && entry.dev !== true)),
  };
}

try {
  const [release, installed] = process.argv.slice(2).map(runtimeLock);
  if (!isDeepStrictEqual(release, installed)) {
    throw new Error('Production dependencies differ. Update the hosting app dependencies before publishing.');
  }
} catch (error) {
  console.error(error.message + ' Publish stopped before changing the app.');
  process.exitCode = 1;
}
NODE

backup_dir="$app/backups"
mkdir -p "$backup_dir"
backup="$backup_dir/release-$(date +%Y%m%d-%H%M%S).tar.gz"
backup_files=(dist migrations storefront/index.html)
if [[ -f $app/catalog-media.json ]]; then backup_files+=(catalog-media.json); fi
tar -czf "$backup" -C "$app" "${backup_files[@]}"

cp -a "$build/dist/." "$app/dist/"
cp -a "$build/migrations/." "$app/migrations/"
for directory in assets brand catalog media; do
  if [[ -d $storefront/$directory ]]; then
    mkdir -p "$app/storefront/$directory"
    cp -a "$storefront/$directory/." "$app/storefront/$directory/"
  fi
done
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

install -m 644 "$storefront/index.html" "$app/storefront/index.html.update"
mv "$app/storefront/index.html.update" "$app/storefront/index.html"
printf 'Previous release backup %s\n' "$backup"
printf 'Expected live bundle %s\n' "$expected"
echo 'Comfort Skin update copied. Restart the comfortskinbd.com Node.js app in Hostnin.'
