#!/bin/sh
# Regenerates blood/i18n/*.blood from the TypeScript sources in app/src/i18n (needs bun and python3).
# Usage: regenerate.sh WORKDIR [OUTDIR]   (WORKDIR gets the intermediate JSON; OUTDIR defaults to blood/i18n)
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
W=${1:?usage: regenerate.sh WORKDIR [OUTDIR]}
mkdir -p "$W"
bun "$HERE/dump.ts" "$W/catalog.json"
bun "$HERE/oracle_engine.ts" "$W/engine_expect.json"
bun "$HERE/oracle_units.ts" "$W/units_expect.json"
python3 "$HERE/gen.py" "$W" ${2:-}
