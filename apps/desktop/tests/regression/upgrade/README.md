# Desktop upgrade regression

Run from the workspace root with the repository Node and pnpm versions.

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
node apps/desktop/tests/regression/upgrade/run.mjs --out evidence --shard 1/1 --commit "$(git rev-parse HEAD)" --seed 20261226 --cases 16
```

Use a fresh output directory per shard. `--cases` controls additional random sequences, including zero for permanent cases only. The manifest is written before execution. A nonzero exit leaves evidence for aggregation. Keep uploading both files even on failure. Every ID includes the actual platform. All evidence uses simulated login. Neither fixture credentials nor user profiles are needed.

The runner downloads public release payloads anonymously. It checks SHA256SUMS against pinned values and hashes the entire download before extracting application modules. An optional `UPGRADE_ARCHIVES` directory accepts pre-downloaded release assets by their original names, checked against the same pins. macOS needs unzip and hdiutil. Windows and Linux need 7z with NSIS and HFS support. Windows beta.3 uses the native installer payload. Mac uses its matching architecture. Linux and the two releases without Windows builds use the Mac arm64 payloads. The Windows reader follows the installer’s length-prefixed payload format and never runs the installer. The suite does not establish installation or signing evidence.

## Risk order and oracles

1. Routine upgrade and rollback. Run each old release's bootstrap, preferences and SQLite writers. Supply synthetic profile registration with two distinct accounts. Confirm the same data root, last account, isolated draft payloads, preferences, download directory and beta consent scope. Beta.1 and beta.2 have no desktop options or health journal. All three lack recent-project code. Write those fields at their first supported version, restart and reopen both projects through local identity and catalog responses. Beta.3’s shared consent must not authorize a beta.4 channel-specific upload.
2. Copy, restore, migration, concurrent open and old-client coexistence. Exercise a relocated profile, an in-place restored backup, overlapping stores, and the repository's 0.27.4 project fixture. On the desktop hosts launch a real workspace Electron separately per version using the verified app modules. Check visibility, DOM, account and two local cookie partitions. To represent a missing Keychain or unreadable DPAPI state, transfer application data without Chromium session state and inject an HTTP 401 navigation event. Check the reauthentication page and draft. This tests the observable consequence of key loss. It does not access real keys or operate Migration Assistant.
3. Interrupted writes. Exit a child after committing a WAL record or during additive schema DDL. Inject SQLITE_FULL after the ALTER statement. Check rollback, version metadata, the last acknowledged edit and an interrupted update marker. Remove the uncheckpointed WAL in a separate case. These are process and file faults, not physical power cuts or a real installer swap.
4. Startup and adjacent local records. Run truncation, empty, binary garbage, incompatible version and read-only mode independently. Check unaffected database and profile bytes, backup or retention of damaged input, recovery notices, and preservation of newer data. Account databases use adapter reads. Recent projects are menu reads. Update cohort and checkpoint probes test versioned file envelopes without a live V2 feed. The agent backup acknowledgement is an unversioned array, so its future-format probe is an artificial incompatible object. SHA or download failures are harness failures and remain visible.
5. Three-action random sequences. Generate deterministic combinations and replay shorter subsequences in increasing length against new profiles. Keep the shortest matching failure in the reason. All single-action faults are permanent cases. A missing notice can fail many cases. Count failed scenarios separately from independent defects.

Each data case runs in a separate process with a 25 second timeout. Each desktop launch has 45 seconds. Only one Electron launch runs at a time. The production bootstrap and storage adapters are exercised directly. Node uses a local Electron facade and stops at the window factory. Desktop tests use local content. No remote Studio, update feed or telemetry submission is needed.
