#!/usr/bin/env bash
set -eu
target=$1
OD_INTERNAL_OUT=$(node packaging/internal/output.mjs)
export OD_INTERNAL_OUT
# Keep raw subprocess output on the ephemeral runner, even on failure.
checked() {
  local result=0
  "$@" > "$OD_INTERNAL_OUT/build.log" 2>&1 || result=$?
  node packaging/internal/public-scan.mjs "$OD_INTERNAL_OUT/build.log"
  cat "$OD_INTERNAL_OUT/build.log"
  return "$result"
}
checked pnpm install --frozen-lockfile --ignore-scripts
checked pnpm run build
checked pnpm run guard -- --json
checked node packaging/internal/guard-packaging.mjs
checked node --test packaging/internal/*.test.mjs
checked node packaging/internal/build.mjs "$target"
checked node packaging/internal/smoke.mjs
if [[ "$target" == darwin-* ]]; then
  checked node --test packaging/release/beta.test.mjs
  checked node packaging/rehearsal/dmg.mjs
fi
