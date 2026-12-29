#!/usr/bin/env bash
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
scratch="$(mktemp -d)"
project="chromium-sandbox-${RANDOM}-${RANDOM}"
export OPENMOTION_IMAGE="${OPENMOTION_IMAGE:-$project}"
export SANDBOX_SMOKE_PROJECT="$project"
compose=(docker compose -p "$project" -f "$repo/deploy/docker-compose.yml" -f "$scratch/isolated.yml")

cat > "$scratch/isolated.yml" <<'YAML'
services:
  openmotion:
    container_name: ${SANDBOX_SMOKE_PROJECT:?}
    network_mode: none
    ports: !reset []
    environment:
      PORT: '4173'
      APP_HEADLESS: '1'
      APP_FEEDS_OFFLINE: '1'
      DO_NOT_TRACK: '1'
YAML
cat > "$scratch/stock-seccomp.yml" <<'YAML'
services:
  openmotion:
    security_opt: !override
      - no-new-privileges:true
YAML
cat > "$scratch/disabled-sandbox.yml" <<'YAML'
services:
  openmotion:
    environment:
      HYPERFRAMES_BROWSER_PATH: /tmp/chromium-without-sandbox
    volumes:
      - type: bind
        source: ${SANDBOX_SMOKE_WRAPPER:?}
        target: /tmp/chromium-without-sandbox
        read_only: true
YAML
export SANDBOX_SMOKE_WRAPPER="$scratch/chromium-without-sandbox"
cat > "$SANDBOX_SMOKE_WRAPPER" <<'SH'
#!/bin/sh
exec /usr/bin/chromium --no-sandbox "$@"
SH
chmod 755 "$SANDBOX_SMOKE_WRAPPER"
printf 'OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT=1\n' > "$scratch/legacy.env"

unset OPENDESIGN_ALLOW_UNSANDBOXED_EXPORT
cleanup() {
  "${compose[@]}" --env-file /dev/null down --volumes
  rm -rf "$scratch"
}
trap cleanup EXIT

smoke() {
  local mode="$1"
  shift
  "${compose[@]}" "$@" up --detach --no-build --pull never --wait --wait-timeout 90
  "${compose[@]}" "$@" exec -T openmotion node --input-type=module - "$mode" < "$repo/tests/compose-chromium-sandbox.mjs"
  local id
  id="$("${compose[@]}" "$@" ps --quiet openmotion)"
  test "$(docker inspect --format '{{.RestartCount}}' "$id")" = 0
}

if [[ "${SANDBOX_SMOKE_SKIP_BUILD:-0}" != 1 ]]; then
  "${compose[@]}" --env-file /dev/null build
fi
docker version --format 'Docker Engine {{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}}'
docker compose version
smoke enabled --env-file /dev/null
smoke unavailable --env-file /dev/null -f "$scratch/stock-seccomp.yml"
smoke disabled --env-file /dev/null -f "$scratch/disabled-sandbox.yml"
smoke legacy --env-file "$scratch/legacy.env" -f "$scratch/stock-seccomp.yml"
"${compose[@]}" --env-file "$scratch/legacy.env" logs openmotion | grep -F 'WARNING: Chromium sandbox disabled for local Design Studio visual exports.'
smoke enabled --env-file /dev/null
