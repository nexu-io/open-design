#!/usr/bin/env bash
# Run from the repository root with the target commit available locally.
set -euo pipefail
target=$(git rev-parse --verify "${1:?supply the product revision}^{commit}")
out=${2:?supply a fresh output directory}
if [[ "$out" != /* ]]; then out="$PWD/$out"; fi
mkdir "$out"
work=$(mktemp -d "${TMPDIR:?}/od-leave.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
suite=apps/desktop/tests/regression/chaos
git archive "$target" | tar -x -C "$work"
mkdir -p "$work/$suite"
cp "$suite"/*.mjs "$suite/sheets.m" "$work/$suite/"
cd "$work"
pnpm install --frozen-lockfile
pnpm run typecheck
node "$suite/run.mjs" --commit "$target" --out "$out" --only quota,late-switch,late-close,cancel-quit,cancel-update,cancel-switch
