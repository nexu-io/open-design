#!/usr/bin/env bash
set -eu
target=$1
source_root=$2
# Keep raw subprocess output on the ephemeral runner, even on failure.
checked() {
  local result=0
  "$@" > internal-build.log 2>&1 || result=$?
  node packaging/internal/public-scan.mjs internal-build.log
  cat internal-build.log
  return "$result"
}
checked pnpm --dir "$source_root" install --frozen-lockfile --ignore-scripts
checked pnpm --dir "$source_root" run build
checked pnpm --dir "$source_root" run guard -- --json
checked node --test packaging/internal/check.test.mjs
checked node packaging/internal/build.mjs "$target" "$source_root"
checked node packaging/internal/smoke.mjs
node packaging/internal/public-scan.mjs installed.png
