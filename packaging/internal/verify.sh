#!/usr/bin/env bash
set -eu
target=$1
build=$target
if [[ "${2:-}" == --team ]]; then
  build=team-$target
elif [[ $# != 1 ]]; then
  echo "Expected a target and optional --team" >&2
  exit 1
fi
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
# Keep full-app copies from overlapping the journal's short lock deadline.
checked node --test --test-concurrency=1 packaging/internal/*.test.mjs
checked node packaging/internal/build.mjs "$build"
checked node packaging/internal/smoke.mjs "$build"
if [[ "$target" == darwin-* ]]; then
  checked node --test packaging/release/beta.test.mjs
  checked node packaging/rehearsal/dmg.mjs
fi
if [[ "$build" == team-* ]]; then
  for archive in "$OD_INTERNAL_OUT"/*.zip; do
    private="$OD_INTERNAL_OUT/TEAM-ONLY-${archive##*/}"
    mv "$archive" "$private"
    echo "Private team installer: $private"
  done
fi
