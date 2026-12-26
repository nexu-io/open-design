# Mac installation and update edge tests

Build the beta.4 workspace with the pinned Node 26 and pnpm versions. Run from the repository root.

```sh
d=apps/desktop/tests/regression/edge/mac
pnpm typecheck
node --test "$d/edge.test.mjs"
node "$d/run.mjs" --out "$OUT" --shard 1/1 --commit "$GITHUB_SHA" --seed "$GITHUB_RUN_ID" --cases 1000
```

Use separate output directories per architecture and shard. Run on GitHub-hosted macos-15 and macos-15-intel. Only the unoccupied default bundle can be created outside the per-case sandbox, with exclusive creation and an inode check before removal. No sudo, external feed or signing step. Each invocation runs one app at a time. Native commands time out after 120 seconds, app launches after 90 seconds and staging after 12 seconds for small fixtures. Signed rehearsal uses a ten-minute abort signal and the product helper deadlines.

The integrated tree needs journey/mac/checks.mjs from heggria/regress-mac. Provide the trusted internal image in OD_MAC_DMG. Supply public same-architecture 1.0.0-beta.2 and beta.3 artifacts using OD_MAC_BETA2_DMG, OD_MAC_BETA2_SHA256, OD_MAC_NEW_ZIP and OD_MAC_NEW_SHA256. Use independently verified digests. Keep the normal package source unchanged. The loopback server only serves the local fixture or supplied ZIP. No production login, notification, generation or publishing is exercised.

Each run includes the baseline seed, checked-in corpus and fresh samples. Restore the previous run's failures directory as OD_EDGE_HISTORY on every shard, or copy reviewed JSON fixtures into this directory's failures folder. The runner records seed counts and replays prior failures automatically. Keep the union across shards. Each failure is retried in a fresh sandbox and minimized over all ordered subsequences of its path components, retaining the action and failure category. The original attempt remains in results.jsonl. Upload expected.json, results.jsonl, failures and advisory.json even on failure. The advisory deliberately imitates the application's exact internal cache layout and stays outside the user-path gate.

## Evidence limits

- Linux exercises real local staging, digest rejection, interruption, diagnostic ZIP name collisions, link protection and read-only preservation. Its Darwin target and update bytes are simulated. Mac path-only probes use actual filesystem checks with empty bundles and also report simulated evidence.
- Native installation uses ditto and the reviewed offline entry. It checks the window and guest partition across launches. Drafts and legacy files are sentinels. The image cases test APFS disk images, including a small volume below the updater's free-space reserve. An image is detached and remounted to exercise disappearing paths. A separate quarantine probe observes the signed app process and reports blocked when Gatekeeper does not translocate it.
- Signed replacement uses the production adapter with its signature, notarization and backup checks. It exercises a dropped download, corrupt bytes, cancellation during extraction, expiry and a separate process exit after journal persistence immediately before atomic exchange, an interrupted restart and manual recovery from the verified backup. Neither a power cut inside the atomic syscall nor automatic rollback is claimed.
- The failure checks cover error classification, localized copy and paths in captured output. Set OD_MAC_ELECTRON to the stock executable from the pinned runtime ZIP for the modal sheet test. The test checks the native dialog call and message, then dismisses the sheet by aborting the request. The runner returns nonzero on failures and leaves blocked cases visible to the report gate.

Release runs use 1,000 fresh samples and 100,000 deterministic pure policy checks. The small PR batch still accepts `--cases 5`. New samples after the first 100 emphasize real path preflight and staging on the native filesystem. Reuse timings.json as OD_EDGE_TIMINGS for longest-first shard assignment. Pass the same timing map to every shard and keep per-platform files separate. Use OD_EDGE_ONLY with comma-separated actions or case IDs for targeted comparisons. The remaining suites (env, upgrade, chaos, input, audit) have independent plans and results. This runner does not claim their coverage.

### Short runs and recovery

Split each architecture into independent `--shard 1/10` through `--shard 10/10` invocations, with identical input histories and distinct output paths. Start with OD_EDGE_BUDGET=480 seconds, then tune from merged timings. Schedule within the shared Mac limit. Upload each completed shard immediately with an always-run artifact step before starting another. Keep the full expected manifest and use missing IDs as not-run. A line prefixed EDGE_RESULT in the Actions log contains the same JSON as results.jsonl if a job stops before upload. Deduplicate recovered lines by id and attempt. Failure files are written before retry so interrupted minimization retains the reproducible original.

For the next arm64 investigation run just one short group at a time, with distinct output paths. Use the same verified inputs as the full run. Upload after each group even on failure.

```sh
OD_EDGE_ONLY=plain-control,only-install,only-home,only-cwd OD_EDGE_BUDGET=480 node "$d/run.mjs" --out "$OUT/paths" --shard 1/1 --commit "$GITHUB_SHA" --seed 20261227 --cases 5
OD_EDGE_ONLY=pre-swap,unpack,replace OD_EDGE_MINIMAL=1 OD_EDGE_BUDGET=480 node "$d/run.mjs" --out "$OUT/retry" --shard 1/1 --commit "$GITHUB_SHA" --seed 20261227 --cases 5
```

The path group keeps OpenDesign.app unchanged and varies a single parent, HOME or cwd against an ASCII control. The smoke entry derives its profile from cwd. Only process-matched, sanitized crash frames and the redacted tail of output are retained. EDGE_PHASE reports whether the beta.2 restart removed the original staging file. A new retry downloads and verifies a new archive.

The isolated set also includes the single-character backslash and caret repros. Matching upstream signatures retain their failure status and receive a knownLimitation annotation. A passing result emits an Actions notice for review. The long cwd variant uses one 275-byte suffix because the smoke entry also places its SQLite profile there. The install and HOME probes still use two long suffixes. Set OD_EDGE_ONCE=1 for fixed one-attempt triage. OD_EDGE_ONLY suppresses unrelated policy and advisory runs.
