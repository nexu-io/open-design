# Desktop stability reporting

Both OS packages share an application name across channels. The packaging
step selects one input and writes the channel alongside the approved public
ingest address in the staged app before signing.

| Protected packaging step | Input scoped to the build process | Channel |
| --- | --- | --- |
| Beta signing jobs, “Package the selected architecture” on the publish ref | `OD_BETA_DESKTOP_SENTRY_DSN` | beta |
| Isolated test build of the same architecture, before signing | `OD_TEST_DESKTOP_SENTRY_DSN` | test |

The release operator supplies the corresponding **public ingest address**
through the protected build environment only. Use distinct client keys with
a receiver-side ceiling of 10 items per hour per key. The local rolling cap
applies per channel and profile. It cannot enforce a shared provider quota.
The ingest address is recoverable from the delivered client. Never pass an
API token, signing credential or upload credential to this step. Keep the
input out of command arguments, logs, repository files and build summaries.

Reporting is off by default. Enabling a protected step requires separate
release approval. Leave repository and organization settings unset for all
reporting inputs. There is no runtime override or fallback between channels.
Missing or invalid inputs leave the menu item, worker and transport disabled.
Rebuild without the input to disable that channel.

Crash events and version 2 log payloads set `infer_ip` to `never` to prevent
Sentry from adding the source IP, and crash events also set `user.geo.region`
to `withheld` to prevent location enrichment.

## Reading the results

All four logs share the existing opt-in journal, transport and daily budget.
Count distinct event IDs. A terminal envelope spends two items for its
session and log. The rolling hourly cap delays queued items until capacity
returns. They can still expire or be evicted by queue or daily limits. The same version, target version and update outcome are
admitted once per UTC day.

* `desktop_launch_finished` requires the first window to be shown and loaded.
* `desktop_session_ended` distinguishes clean exit, confirmed crash and
  interruption of a running session.
* `desktop_download_finished` measures admitted update packages. Success
  requires verified bytes and a synced, closed file. Manifest checks,
  ordinary user downloads and ineligible releases are excluded.
* `desktop_upgrade_finished` records success only when the first subsequent
  reporting-capable start within 24 hours runs the handed-off version. An unchanged version
  means failure and an unrelated version means `different`. A missing or
  expired handoff supplies no result. Revocation removes it.

Only `success` and `failure` belong in update success rates. Keep `later`,
`cancelled`, `offline` and `different` separate. An unreachable update
service can yield an offline result while reporting remains reachable.
HTTP refusals and server errors count as failures. A reporting disconnect
or receiver timeout discards pending records and can cause missing samples.

## Protected build integration

Use environment secrets and variables only. PR builds, internal builds and
the rehearsal dry run have no reporting bindings.

* In `next-beta-publish.yml`, only “Package the selected architecture” in
  the two `next-beta-publish-signing` jobs receives the environment secret
  `OD_BETA_DESKTOP_SENTRY_DSN`.
* In `next-signing.yml`, use `next-beta-apple` or `next-beta-certum` for an
  approved isolated rehearsal. Set the environment secret
  `OD_TEST_DESKTOP_SENTRY_DSN` and enable the environment variable
  `OD_TEST_DESKTOP_REPORTING` with value `true` only for that rehearsal.
  Clear the switch afterwards. Only “Package the isolated rehearsal” receives
  this address. Dependency installation and tests run before this step.
* In each participating environment, supply the secret `SENTRY_AUTH_TOKEN`
  and variables `SENTRY_ORG` and `SENTRY_PROJECT` for the matching destination.
  Only “Upload private source maps” receives these inputs. Use a token scoped
  to private source map upload.

Each selected Mac architecture and Windows x64 exports from its own staged
app before release signing. Disabled builds skip export and upload. A mismatch
stops the job before signing. A missing token records a skip in the step
summary without downloading tools. Otherwise the uploader verifies the pinned
native CLI archive before extraction and suppresses CLI output. Upload errors
produce a warning and a failed step outcome with continued signing. Check the
step summary and timeout annotations for each target. Never rerun signing to
recover maps. For recovery use the reviewed commit, identical build inputs and
the original staged app if available, verify the Debug IDs below and retry
only the private upload. If verification is impossible, leave the frames
unresolved.

## Private source maps

Upload the matching source maps before the first event arrives because
Sentry caches failed lookups.

Run `pnpm run build` before staging. Configured staging stamps each first-party
script with a deterministic Debug ID derived from its package path, JS,
compiler map and source. The generated lookup table contains only script names,
IDs and static identifiers. A new consent grant is required for this format.
The journal stores only numeric positions, name indexes and IDs. If a build
no longer recognizes an ID, that frame is omitted. Native failures without
a JS exception carry the fixed category only.

After staging, in the same clean checkout, set `APP` to the staged
`Contents/Resources/app` on macOS or `resources/app` on Windows. Set
`PRIVATE` to a fresh private directory outside all package, installer and
artifact trees. Run from the repository root in Bash or PowerShell with
these shell variables set.

```sh
node packaging/internal/symbols.mjs "$APP" "$PRIVATE"
```

A mismatch fails the export. Discard partial output. The resulting
`desktop-symbols` directory contains matched JS and maps with embedded
TypeScript sources. It excludes routing configuration. Never attach this
directory to a release. To verify locally, run
`node --test packaging/internal/symbols.test.mjs`. This resolves a known
frame to its original TS line and column and checks the public package gate.

The protected upload step runs the following command. It removes the export
afterwards, including on skip or failure. Runner disposal covers interrupted
jobs. Keep the private directory outside all artifact paths during recovery.

```sh
sentry-cli sourcemaps upload --validate "$PRIVATE/desktop-symbols"
```

## Signed crash acceptance

Use an isolated desktop session and a disposable **QA-only** copy of the
same pinned Electron runtime per architecture. Use a separate identity,
remove the default Electron app and leave the resources/app directory absent.
Set `APP` to that new directory and `EXE` to the absolute path of the test
runtime executable (inside Contents/MacOS on macOS). Build on the target
host from the same checkout. Never modify an installed app or release payload.

```sh
pnpm run build
node packaging/acceptance/crashes.mjs prepare "$APP"
```

Have the approved signing operator seal the disposable test bundle using
the private QA process. Keep the checkout and compiled files unchanged.
Then run the following on that host with codesign available on Mac or
signtool.exe on the Windows PATH.

```sh
node packaging/acceptance/crashes.mjs run "$EXE"
```

The runner verifies the OS signature and compares the complete JS app
inventory against a fresh test staging. It uses temporary profiles, an
in-memory receiver and a local blank page. Expect three passes for controls,
renderer and main. Controls exercise opt-in, disconnection, restart and
withdrawal with zero requests. The renderer is terminated once. The main
probe raises an uncaught exception in packaged code, checks its envelope
and then crashes the process once. Only the expected abnormal exit after the
validated marker passes. The OS may display a crash dialog. Keep dumps
private and discard the test package and profile after the run.

The public staging gate rejects the probe, crash triggers and private maps.
The probe is never selected by a flag on a shipping binary.
