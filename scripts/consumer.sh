#!/usr/bin/env bash
# Pack the package, install the tarball offline into an empty project outside the repository and use it from there.
# Needs `npm ci` in the repository first. Uses the `node` and `npm` found on PATH. Exit 0 = everything passed.
# `--overhead [n]` also times the package against the same source inlined, n runs per arm (default 60).
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
RUNS=0
if [ "${1:-}" = --overhead ]; then RUNS=${2:-60}; elif [ $# -gt 0 ]; then echo 'usage: consumer.sh [--overhead [n]]' >&2; exit 64; fi
TSC="$ROOT/node_modules/typescript/bin/tsc"
[ -f "$TSC" ] || { echo 'consumer: run `npm ci` in the repository first' >&2; exit 1; }

TMP=$(mktemp -d "${TMPDIR:-/tmp}/octopick-consumer.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
TMP=$(cd "$TMP" && pwd -P)
case "$TMP/" in "$ROOT"/*) echo 'consumer: the temporary directory is inside the repository' >&2; exit 1;; esac
# No user configuration and no cache: the install can only use the tarball.
export HOME="$TMP/home" npm_config_cache="$TMP/cache" npm_config_update_notifier=false
PROJECT="$TMP/project"
mkdir -p "$HOME" "$PROJECT"
echo "consumer: node $(node --version), npm $(npm --version)"

# A clean build: nothing left over from removed sources gets packed.
cd "$ROOT"
rm -rf "$ROOT/dist"
npm run --silent build
npm pack --ignore-scripts --json --pack-destination "$TMP" > "$TMP/pack.json"
node "$TSC" -p "$ROOT/tsconfig.json" --outDir "$TMP/emitted"
node "$ROOT/consumer/check-package.mjs" "$ROOT" "$TMP/pack.json" "$TMP/emitted"

cd "$PROJECT"
printf '{"name":"octopick-consumer","private":true,"type":"module"}\n' > package.json
npm install --offline --no-audit --no-fund --silent "$TMP"/octopick-*.tgz
[ "$(npm ls --all --parseable | wc -l | tr -d ' ')" = 2 ] || { echo 'consumer: more than the package was installed' >&2; exit 1; }

cp "$ROOT"/consumer/{app.mjs,app.ts,globals.d.ts,tsconfig.json} .
node app.mjs
node "$TSC" -p tsconfig.json
node out/app.js
node "$TSC" -p tsconfig.json --noEmit --module ESNext --moduleResolution bundler
echo 'consumer: strict TypeScript passed (NodeNext and bundler resolution)'

node "$ROOT/consumer/readme.mjs" "$ROOT/README.md" "$PROJECT" "$TSC"

if [ "$RUNS" != 0 ]; then node "$ROOT/consumer/overhead.mjs" "$ROOT" "$PROJECT" "$TSC" "$RUNS"; fi
echo 'consumer: passed'
