# Windows in-place takeover PoC (unsigned, isolated)

This is a second, independent platform fixture on the old migration-demo line.
It exercises the Windows install transaction, **not** the real Electron/cloud
migration. Nothing enters the normal desktop build, updater or release system.

## Build from macOS/Linux

Use the repository's pinned Node and pnpm, an existing Docker engine and a
local compiler image (Debian bookworm, NSIS 3.08 in the initial run):

```sh
docker build -t od-inplace-windows-nsis:local - <<'DOCKER'
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends nsis && rm -rf /var/lib/apt/lists/*
DOCKER
pnpm --filter @open-design/desktop exec tsc -p tsconfig.migration-demo.json
node apps/desktop/.tmp/migration-demo/windows/build-nsis.js \
  apps/desktop/src/migration-demo/windows /absolute/fresh/output \
  od-inplace-windows-nsis:local
pnpm --filter @open-design/desktop test tests/migration-demo/windows.test.ts
```

The output contains six unsigned PE32 (x86, Unicode NSIS) fixtures, an
`artifacts.json` SHA512 manifest and the independent `helper/` Node/PowerShell
program. The Win32 installer stubs are intended to run on x64 Windows via WOW64;
they are not full x64 Electron application packages. The compiler containers
are network-disabled and consume only local source plus the output folder.

## Native test entry (not yet exercised on Windows)

**Only on a clean, disposable Windows x64 test VM** with a snapshot, standard
user, Node 24 x64 and an approved local PowerShell script execution policy.
Never use a user's installed app, real project, or browser profile. No elevation,
security-policy bypass, feed access or IdP login. Copy the complete build output
as one directory; pin/verify its local manifest before executing it. Keep the
helper outside the application's active slot.

From that directory:

```powershell
node .\helper\native.js init . --disposable-windows-vm
# Record the temporary fixture path printed by init; ensure "Old fixture ready."
$root = '<printed fixture root>'
node .\helper\native.js takeover "$root" --disposable-windows-vm --confirm-upgrade-only
Get-Content -LiteralPath "$root\transaction.json"
Get-Content -LiteralPath "$root\last-launch.txt"
# Independent offline restore, with the fixture app closed:
node .\helper\native.js restore "$root" --disposable-windows-vm
```

Pass `--no-desktop` to init to exercise an originally absent desktop link.
Only an explicitly acknowledged **upgrade-only** operation exists here; no
network or uploads, no real account. If any fixture registration already exists,
init refuses; no concurrent fixtures in the same user. The real spelling
`openmotion://` is used only when there is no existing registration, machine
handler or UserChoice. The old protocol is deliberately `od-inplace-poc://`.
Real old app keys/protocols are never modified. The stub apps write only their
variant and actual executable path, not the launched URL or its parameters.

The NSIS stage installer writes exactly the pinned two-file payload to a fresh
staging directory (marker required), **without** changing entrances or
starting an app. The helper snapshots the original per-user registry trees and
exact shortcut bytes, verifies staging, renames the old active slot to backup
and the staged payload into the same slot, and records an intent and readback
for every registry/link mutation. Existing Start menu and desktop links are
rewritten at their original names; absent links remain absent. Old App Paths
and old fixture protocol redirect to the new executable. One active ARP
registration replaces the other; both fixture uninstallers intentionally refuse
removal (NoRemove), not a production uninstaller implementation. The new stub
must emit a fresh readiness receipt from the original active slot before commit.

Restore reads the external journal, verifies the old backup, preserves the
new slot outside the active directory, reverses the recorded entrance writes
and verifies original link bytes and registry values before reopening old.
It can resume a partial restore or a rename completed just before its phase
write. It does not delete any local project or contact a cloud service.
The helper uses a fail-closed directory lock: after a hard helper kill,
verify that **both** helper and child installer/native bridge are stopped
before manually removing only the fixture's `helper.lock` and invoking restore.
Do not steal a live lock or use this procedure against a real install.

## Evidence boundary

Local tests run the same TypeScript transaction against file-backed synthetic
registry trees and shortcut snapshots, with actual temporary-directory renames
and injected partial writes, missing readiness, foreign ownership, corrupt
payloads, and interruption/recovery. The native Windows adapter and NSIS
execution require a real test VM. In particular, Windows filesystem locking/
power-loss durability, registry views/ACLs and concurrent ownership, actual
Shell link tracking/pins/association resolution, signed installer trust,
SmartScreen/MOTW, uninstall/repair, custom installation paths and N→N+1
updates are not established by compilation or simulated tests. The journal is
file-synced and atomically renamed; Win32 directory flush and OS-wide updater/
installer arbitration are production work. The PoC deliberately stops on
unknown HKCU ownership or a protected choice during forward takeover. Restore
compensates only our own entries even if external machine/default registrations
appear later; it never modifies UserChoice, UserChoiceLatest, or HKLM.
