#!/usr/bin/env bash
# Build the PyPI package for the Acme Enterprise Mock Suite (wheel + sdist).
#
# Steps:
#   1. Build the Next.js app in standalone mode (.next/standalone = minimal Node server + traced deps)
#   2. Copy static assets, bundle the DB seed script (CJS), schema.sql + schema.sqlite.sql and the stdio bridge
#   3. Assemble the Python package data directory (python/src/mock_mcp_suite/_app)
#   4. Build wheel + sdist with hatchling via `python -m build`
#
# Usage:
#   bash packaging/build-python.sh                # uses python3 (needs `pip install build`)
#   PYTHON=/path/to/venv/bin/python bash packaging/build-python.sh
#   SKIP_PYTHON_BUILD=1 bash packaging/build-python.sh   # only assemble _app (no wheel)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
PYTHON_BIN="${PYTHON:-python3}"
PY_DIR="$ROOT/python"
APP_DIR="$PY_DIR/src/mock_mcp_suite/_app"
STANDALONE="$ROOT/.next/standalone"

echo "[1/5] Building Next.js standalone bundle (NEXT_OUTPUT=standalone)…"
node scripts/gen-sqlite-schema.mjs
rm -rf "$ROOT/.next"
NEXT_OUTPUT=standalone npx next build

echo "[2/5] Copying static assets, schema and MCP stdio bridge…"
cp -a "$ROOT/.next/static" "$STANDALONE/.next/static"
if [ -d "$ROOT/public" ] && [ -n "$(ls -A "$ROOT/public" 2>/dev/null || true)" ]; then
  cp -a "$ROOT/public" "$STANDALONE/public"
else
  mkdir -p "$STANDALONE/public"
fi
cp "$ROOT/src/lib/schema.sql" "$STANDALONE/schema.sql"
cp "$ROOT/src/lib/schema.sqlite.sql" "$STANDALONE/schema.sqlite.sql"
cp "$ROOT/mcp/stdio-bridge.mjs" "$STANDALONE/stdio-bridge.mjs"
# Never ship local secrets/config: the CLI injects DATABASE_URL, NEXT_PUBLIC_APP_URL, … at runtime.
rm -f "$STANDALONE/.env" "$STANDALONE/.env.local" "$STANDALONE/.env.production" "$STANDALONE/.env.development"

echo "[3/5] Bundling the database seed script (self-contained CJS bundle)…"
npx esbuild scripts/seed.ts \
  --bundle --platform=node --format=cjs --target=node20 \
  --outfile="$STANDALONE/seed.cjs" --log-level=warning

echo "[4/5] Assembling Python package data (python/src/mock_mcp_suite/_app)…"
mkdir -p "$APP_DIR"
find "$APP_DIR" -mindepth 1 -maxdepth 1 ! -name README.md -exec rm -rf {} +
cp -a "$STANDALONE/." "$APP_DIR/"
# Next.js standalone links external packages from .next/node_modules/<name>-<hash> to ../../node_modules/<name>.
# Python packaging dereferences directory symlinks while walking and dedupes directories by inode, which would
# silently drop node_modules/<name> from the wheel. Materialise real copies so both paths ship in the wheel.
if [ -d "$STANDALONE/.next/node_modules" ]; then
  rm -rf "$APP_DIR/.next/node_modules"
  mkdir -p "$APP_DIR/.next/node_modules"
  cp -rL "$STANDALONE/.next/node_modules/." "$APP_DIR/.next/node_modules/"
fi
# Smoke-check the bundle layout before packaging
for f in server.js seed.cjs schema.sql schema.sqlite.sql stdio-bridge.mjs .next/static .next/server node_modules/next node_modules/pg; do
  if [ ! -e "$APP_DIR/$f" ]; then echo "ERROR: missing $f in $APP_DIR" >&2; exit 1; fi
done
echo "      bundle size: $(du -sh "$APP_DIR" | cut -f1)"

if [ "${SKIP_PYTHON_BUILD:-0}" = "1" ]; then
  echo "[5/5] Skipping python -m build (SKIP_PYTHON_BUILD=1)"
  exit 0
fi

echo "[5/5] Building wheel + sdist with $PYTHON_BIN -m build…"
cd "$PY_DIR"
rm -rf dist build
"$PYTHON_BIN" -m build
echo "✓ Done. Artifacts in $PY_DIR/dist:"
ls -lh "$PY_DIR/dist"
