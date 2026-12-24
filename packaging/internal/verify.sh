#!/usr/bin/env bash
set -eu
target=$1
# Keep raw subprocess output on the ephemeral runner, even on failure.
checked() {
  local result=0
  "$@" > internal-build.log 2>&1 || result=$?
  node packaging/internal/public-scan.mjs internal-build.log
  cat internal-build.log
  return "$result"
}
checked pnpm install --frozen-lockfile --ignore-scripts
checked pnpm run build
checked pnpm run guard -- --json
checked node packaging/internal/guard-packaging.mjs
checked node --test packaging/internal/*.test.mjs
checked node packaging/internal/build.mjs "$target"
checked node packaging/internal/smoke.mjs
node packaging/internal/public-scan.mjs installed.png
