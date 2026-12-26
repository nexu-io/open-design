# Desktop regression

On a PR to next the advisory matrix runs Linux smoke and the feature inventory,
risk shard 1/5, three small edge batches and one Linux static audit.
Every PR to next runs `node --test apps/desktop/tests/regression/audit/checks.test.mjs`
without a desktop build or display. The audit checks loading state after
navigation cancellation, ignored save failures, existence-only installation
checks and ANSI path APIs. Its artifact contains the redacted test log.
Full runs use audit/run.mjs on all platforms, including these four rules,
the runtime scenarios and the generated sequences. Environment tests also
run only in the full matrix. Each PR matrix job has a 15 minute limit.
The full matrix runs on next pushes, workflow calls and manual dispatches.
GitHub requires a workflow on the default branch for dispatch. Until then,
pushing the exact candidate to the dedicated next-regression-manual branch
is an alternate manual trigger. Only the reviewed release caller should pass
signed journey digests. See the proposed publish patch in the review report.

Use the repository Node and pnpm versions and run pnpm install --frozen-lockfile
and pnpm run typecheck first. From the root on a Linux host with Xvfb,
Openbox, Electron libraries and disposable REAL_CODEX and REAL_CLAUDE binaries
as provisioned in next-regression.yml, run

```sh
xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp" bash apps/desktop/tests/regression/ci/linux.sh scripts/regression/run.mjs smoke "$TMPDIR/evidence" 1/1 "$(git rev-parse HEAD)"
```

On macOS or Windows use node directly in place of the Xvfb and shell wrapper.
Use an empty output directory per shard. Linux smoke disables sandbox and GPU
only for isolated local fixtures. Intel macOS disables GPU. Register each new
smoke file, argument set, expected output and any platform exclusion in
smoke/registry.mjs. The capture hook saves only blurred app frames on failure.
No frame is available before paint or for some nested process failures.

All suites implement run.mjs --out DIR --shard i/n --commit SHA. Use
one-based shards, a static expected.json and the shared results.jsonl contract.
The edge/{mac,windows,files} runners also receive --seed N --cases N. Replay
historical failures in the runner before generated cases. Return the shortest
redacted failing sequence in reason. PRs use seed 20261226 and five cases.
Full runs use the first seven SHA hex digits plus one and 1,000 samples
per platform. The files suite expands every draw into 100 pure checks.
Mac policy checks run 100,000 draws. Additional env, upgrade, chaos, input
and audit producers receive the same seed and retain their own sample defaults. Missing entrypoints
are recorded as not-run. To replay
use the same runner, seed, count and commit on the failing host. Missing runners
and plans fail the gate. The three edge families run independently of smoke. Full file checks cover
Linux, Windows and both Mac architectures. Edge packages use local internal
fixtures, never a signed journey override.

The planner freezes a regression-plan artifact before starting any shard.
It contains jobs.json, per-host durations and prior minimized failure inputs.
Each shard receives the same seed, case count, timings and replay data.
The previous aggregate duration plus 25 percent headroom determines the
number of 30-minute shards, capped at 24 per runner and family. First runs
use estimates. Missing timing data from a failed run increases the estimate.
Only the next branch saves history. The reviewed in-tree failure corpus
remains available on cold cache starts. Keep long-lived reproducers in source
control because Actions caches expire and are scoped by branch.

Use the shared catalog's feature IDs and assertion text from real observations.

Download all regression-data-* artifacts into separate directories under a
common root. Download regression-plan into regression-history and run the
aggregator from a complete checkout with release tags.

```sh
tag=$(git describe --tags --abbrev=0 --match 'desktop-next-v*' HEAD^)
OD_PREVIOUS=$(git rev-parse "$tag^{commit}") node apps/desktop/tests/regression/ci/report.mjs evidence summary "$(git rev-parse HEAD)" regression-history
```

Open summary/index.html offline. A missing previous tag, incomplete evidence,
unregistered features or any failing gate must prevent publication.

The Mac workflow shares one concurrency group across refs. A newer allocation
cancels the old one. Before checkout, a Linux job uses read-only Actions access
to wait for queued or running Mac jobs on next-internal and fix/* branches.
Reusable callers must grant actions: read and contents: read. The queue check
takes at most two minutes on PRs and 55 minutes on full runs.

Only one job runs per Mac architecture. PRs use Apple Silicon for up to 12
minutes. Full runs use both architectures concurrently, at most two machines. Each
host has up to 210 minutes for serialized installer shards and the soak test. The shard
counts above describe logical work on Mac. Three queues share the same host
and serialize package consumers, with two minutes reserved for PR uploads and five for full runs.
The report expands each regression-data-macos-*-bundle using the frozen plan.
An unfinished batch leaves missing evidence and fails the full gate.

Open summary/overview.html for the Chinese, first-attempt overview. The
classification in triage.json is provisional. Review individual artifacts
before treating a finding as a confirmed product defect. A failed first
attempt remains red even after a successful retry. Unsupported attachment-only
drafts without a page guard and unsupported Shadow DOM cases remain blocked.
Full Windows runs include four installer recovery shards and eight moves shards.
Studio web builds and their evidence stay in the separate internal environment.
