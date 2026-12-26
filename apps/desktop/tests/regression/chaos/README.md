# Desktop chaos

Ranked hypotheses before execution (frequency × consequence, highest first)

1. A second close, refresh or switch races a dirty editor and loses text. Check the actual DOM, window count and active profile after each transition. See close.ts and account-windows.ts.
2. Concurrent projects or account handoff reuse another editor's storage. Check project ownership, partition identity and restart isolation.
3. Duplicate submission or reordered completions bind the wrong account or submit twice. Count accepted outbox writes by request and compare each intermediate phase with an independent protocol model.
4. Network interruption loses downloaded bytes or publishes partial output. Check worker and Chromium resume results and changed content.
5. An update races quit, or storage pressure destroys a live editor. Verify update exclusion, SQLite failure recovery and retry.
6. A crashed child or main process prevents reopening. Check durable draft recovery and lock reacquisition.
7. Repeated use retains window registrations or deadlines. Sample one continuing Electron process including idle resources after sibling destruction.

Only loopback, local editor and login fixtures. No packaged or signing evidence.

## Reproduction

Build once from the root with the pinned Node and pnpm. Run under a desktop session (Xvfb on Linux). Use a fresh output directory. The host process starts at most two Electron instances, including the concurrent launch check. Separate shards must respect the same machine budget.

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
C=apps/desktop/tests/regression/chaos
node --test "$C/model.test.mjs"
node "$C/run.mjs" --out evidence --commit "$(git rev-parse HEAD)" --shard 1/1 --seed 20261226 --cases 8
node "$C/run.mjs" --out release --soak release --only soak-900
node "$C/run.mjs" --out endurance --soak long --only soak-7200
node "$C/run.mjs" --out targeted --only late-refresh,late-switch,late-menu,late-close
```

- The default quick run includes fixed scenarios plus one 27-action Electron session and one outbox case per seed. The seed increments by one for each pair. Shards are one-based and partition the full manifest before applying the optional comma-separated scenario filter. Use identical seed, case count and soak mode on all shards. Run isolated soak jobs once. The two soak presets use real elapsed seconds.
- Rows use the shared smoke suite and a chaos ID prefix. The runner writes expected.json before launch, streams results.jsonl and exits nonzero on any failure. A rerun requires a separate directory. When merging retries, keep the first manifest, increment attempt for repeated IDs and retain the first failure. Keep control commits in a separate report.
- Reproduce with the recorded seed, `--only sequence --cases 1` or append `--replay path/to/minimal-SEED.json`. Each tuple gives the action, target/fault selector and delay in milliseconds. A non-timeout failure saves the original trace and reduces it by deleting chunks and then individual actions while keeping the failure signature. The search stops after 90 seconds plus one in-flight attempt. It is not a proof of global minimality. Timeouts preserve the full trace. Reduced outbox traces are inputs to verifyGeneration.
- Use `--only late-duplicate` to exercise the committed duplicate fallback. A programmatic navigation reaches this fallback, while normal open requests focus the existing owner. The fallback scenario explicitly discards the earlier document, then observes a **new** edit during the return navigation. The switch and close scenarios delay delivery of a real clean IPC result without changing its value. The refresh and settings scenarios only hold the replacement document response. The retry and resume scenarios type in the live sibling because the recovery page has no editor.
- Login verification and Studio responses are local fixtures. Native dialogs are controlled. Network failures use loopback HTTP, an injected online state and resume events. Sleep is an event simulation. Disk exhaustion and slow storage are injected at the WAL checkpoint. Generations count accepted outbox transitions, without contacting a model. The crash fixtures use real Electron children and a strictly committed IndexedDB draft in the local editor. A renderer crash cannot demonstrate recovery of edits never durably saved.
- The soak samples main-process RSS and JS heap, active libuv resources (not OS-wide handles), Timeout resources, listener counts on the app, power monitor and persistent editor, live windows and Chromium process count. Timing and memory depend on the host. Samples are taken after each 30-second interval once a sibling has closed. The final sample precedes owner shutdown.

## Shared report contract

At regress-base `85ca18b96a30d7ed963a9966f345f0a0e1756c20` the registry matches
`chaos-<platform>-<scenario>-<seed>` in suite `smoke` to `chaos:<scenario>`.
Both timed presets map to `chaos:soak`. Each completed row records a nonempty
`steps[].assertion` and its own status. Use the product SHA for `--commit` when
overlaying these fixtures on a separate build. Keep runner revisions in the run notes.

| Registered families | Checks |
| --- | --- |
| refresh, switch, download-switch, handoff | Account ownership and retained drafts |
| project, sequence, soak | Editor ownership, repeated actions and resource growth |
| late-refresh, late-menu, late-switch, late-close, late-retry, late-auto, late-duplicate, late-update | Edits during transitions |
| generate, resume, offline | Outbox, transfer and reconnect |
| dual, gpu, network, renderer, main | Single instance and process recovery |
| update, feed, flush, quota | Install exclusion, update failures and quit recovery |

Run all eight transition probes against the same build with
`--only late-refresh,late-switch,late-menu,late-retry,late-auto,late-duplicate,late-update,late-close`.
The navigation probes click the current textarea before typing because a committed
duplicate replaces the original document. Only a witnessed trusted edit followed
by loss receives `trusted-edit-lost`. Missing input evidence fails separately.
The quota probe shows both editors before quit and waits seven seconds
after cancellation for both windows to become enabled.

Sequence and process probes sample Electron child PIDs before exit. The parent
allows five seconds for those processes to stop, including after a main-process
crash, before reopening the profile. This detects surviving sampled processes
only. The check never terminates them and cannot detect a child absent from the
snapshot. Linux zombie entries are already exited.

## Recheck a leave-protection change

From this branch at the repo root with the new product commit available locally,
use the pinned Node and pnpm, an interactive display and a writable TMPDIR.
On macOS install the command line developer tools and use a Node distribution
with headers under `../include/node` relative to its binary directory.

```sh
bash apps/desktop/tests/regression/chaos/recheck.sh "$NEW_SHA" "$PWD/leave-$NEW_SHA"
```

The script builds an isolated archive of the requested commit, copies only the
fixtures into it and removes the build on exit. The output must be new. Inspect
`results.jsonl` and `quota.jsonl` even on failure. The latter records phase
changes and both windows in creation order. After Keep editing, the probe types
in both visible editors within seven seconds and checks both again at seven seconds. A successful DOM write
alone cannot prove usability. Both windows must be enabled and focusable, and
on macOS both native sheet queues must be empty. The local read-only AppKit
helper builds inside the disposable profile. Other platforms report null for
sheet counts. The dialog response is simulated. The two leave probes delay the
second clean reply, before final revision validation. They do not claim to cover
the interval between the final validation and irreversible commit.

The recheck also opts into three diagnostic cases outside the default manifest.
`cancel-quit` and `cancel-switch` keep the second editor's draft when prompted.
`cancel-update` cancels at the update recheck with both editors locked.
Each case writes its own JSONL timeline, checks both editors and verifies
the edited document before clearing it for teardown.
