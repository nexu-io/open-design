# Desktop pairwise regression

Build with Node 26 and the pinned pnpm, then run from the repository root.
Use a fresh output directory for each shard. Each shard runs one Electron at a
time and needs a display with a window manager (tested with Xvfb and Openbox).
A display shared with other jobs can steal focus. Use one display per shard.

```sh
pnpm typecheck
pairs=apps/desktop/tests/regression/pairs
node "$pairs/run.mjs" --commit "$(git rev-parse HEAD)" --out "$TMPDIR/pairs" --shard 1/1
node "$pairs/verify.mjs" "$TMPDIR/pairs/results.jsonl"
```

Shard numbers start at one. For a split run, pass all shards' results files to
verify.mjs together. Run verification even after a failing exit. The runner exits
1 after recording failures or blockers. It refuses to overwrite previous results
and never retries. The Linux integration machine explicitly opts into a test-only
unsandboxed GPU-disabled launch with OD_PAIRS_ISOLATED_LINUX=1 on a private
display. Leave this unset on sandbox-capable machines. Never point at live data.

## Coverage semantics

One row is a sequence of 11 observations in one fresh profile across two processes.
Axes describe conditions encountered in the journey. They can change during the
journey, e.g. browser login restores a minimized window and a failed network
can recover. All 247 two-axis values are compatible. No exclusions. Every row
runs every flow. Entries use cold start, on-disk recent project lookup with
account revalidation, or queued activation. An additional warm link is exercised
for every row. Three OS-only observations are recorded separately on shard 1.

The deterministic generator uses seed 20261226. To use the shared model, adapt
its ordered rows to the eight named string fields in matrix.mjs and replace
generate() there. Keep verify.mjs independent. It checks each pair by searching
the rows and checks every expected flow result against the plan. A failed
assertion counts as an execution, never as a pass. Blockers cannot certify
coverage. plan.json stores the complete row order and one witness per pair.

## Evidence boundaries

- Electron runs the desktop modules, renderer, native menu actions, SQLite,
  local HTTP, blob save, renderer crash and process restart. All rows are marked
  simulated because Studio, account, system browser, generation and update feed
  use local fixtures. Generation counts HTTP submissions across navigation.
- Origin translation follows project-windows-smoke and download-feedback-smoke.
  The real callback loads in a separate WebContentsView. The account lookup
  fixture changes identity to test denial. No real provider, installer or OS
  registration runs. The update-source smoke helper supplies a local test feed.
- Offline probes close the loopback server. Reconnect uses a real refused load.
  Other recovery causes use Chromium error events. The system clock is unchanged.
  Directory tests use local permissions, delayed folder metadata and oversized
  capacity preflight. Save As selects a separate path and verifies actual bytes.
- Crash recovery kills a real renderer. Incomplete boot markers simulate a
  startup loop. The next process checks safe mode, exits the recovery page and
  reads the saved draft. Studio draft editing and rehydration use the fixture.
- Screenshots use capturePage. The menu and dialog labels shown in the renderer
  are mirrors of actual intercepted labels. Native geometry requires a packaged
  run. DOM checks cover language, overflow and contrast on editor and recovery
  pages. The browser callback is intentionally bilingual and outside that audit.
  macOS accessibility crashes, Dock/taskbar and notification center require
  separate packaged coverage.

Each shard writes expected.json before launching any case. Supply all disjoint
expected.json files to the shared report and gate with repeated --expected flags.
IDs end in the platform and architecture. exclusions.json is empty because
authentication completes before any simulated loss of connectivity. No gate
waivers are supplied. To switch to the shared generator call
`pairwise({ axes: domains, exclusions: [] }, seed)` from ../model/index.ts
instead of generate(), and regenerate both manifests and witnesses together.
