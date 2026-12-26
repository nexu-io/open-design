# Desktop boundary audit

Run from the repository root with the pinned Node and pnpm. Use a disposable graphical session, with Xvfb on Linux. The runner starts one Electron at a time with a fresh profile, loopback-only fixture pages and a synthetic account. On Linux this isolated fixture uses Electron's no-sandbox flag. It never opens user files, runs Setup, signs packages or submits work to a service.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
audit=apps/desktop/tests/regression/audit
node --test "$audit/checks.test.mjs"
node "$audit/inventory.mjs" --out "$OUT/inventory"
node "$audit/run.mjs" --out "$OUT/results" --shard 1/1 --commit "$(git rev-parse HEAD)" --seed 20261226 --cases 32
```

Use a fresh output directory for each shard and attempt. The commit identifies the product under test. Build that checkout before running. Supply one-based shards such as 1/2 and 2/2. The runner writes expected.json first, then one results.jsonl row per case, with the failed assertion and a sanitized location or exit code. A failed assertion sets exit code 1 after the whole plan completes. Pass all attempts to the report merger with consecutive attempt numbers. Never overwrite the first failure.

The [review table](risk.md) ranks the first 40 hypotheses. Two additional controls test a remounted editor protected by beforeunload and a concurrent file restore. Four checks run on every platform. The default 32 generated sequences give 78 Linux cases, 80 per Mac architecture and 81 Windows cases. The optional cases argument counts generated sequences only. Identities include the platform and, for generated sequences, the seed and index. To replay one case use its one-based position in expected.json over the full count as the shard, with the same seed, cases and platform.

## Scope of the evidence

- Electron exercises the real shell hooks and a local renderer. Codes 11–14 cover navigation, remount, Shadow DOM and profile recovery. Codes 90–93 and 99 indicate setup, timeout or observation problems. The conversation control supplies its own beforeunload handler. A successful control says nothing about which production pages register one.
- The other rows are simulated. They may exercise real local SQLite, files, ZIP bytes, PowerShell or macOS renamex_np, with fake clocks, callbacks, storage errors, job events, update feeds or folders. A completed outbox entry proves local idempotence only. No row claims a signed, packaged or live-network result.
- Windows evaluates the link-selection fragment of registration.ps1 in PowerShell with synthetic known folders. Exit 11 is a thrown error, 12 a wrong link set, and 90 or 91 a changed source boundary. The probe stops before shortcuts, COM or registry writes. Mac runs the updater exchange script against two disposable directories and checks both payloads, including at expiry.
- Random tests derive 4–7 operations from the seed and case index. They inject write, flush and rename errors, busy files and concurrent restores. Each operation reopens the file and compares contents with the last acknowledged value. A failure saves the sequence and a shortest subsequence of the same failure class in replay.jsonl. The restore control is a permanent one-operation replay.
- inventory.mjs records candidate sites by module, line, column, operation and potential user impact. It traverses TypeScript and JavaScript syntax, with lexical rules for native scripts. grouped.tsv collapses identical hypotheses in a scope and retains the locations. The file and operation supply an initial likelihood and impact estimate for review. The top 40 combine related sites into user scenarios and use the more specific scores in risk.md. Catch rows list up to three calls and a possible handling path. A return or rethrow can be conditional. modules.json includes files with zero matches. Entries can include internal callbacks and deliberate recovery. Dynamic dispatch, aliases, embedded code and generated files can escape the inventory. Review findings before adding checks.
- The automatic checks target same-turn loading queries after preventDefault, empty save handlers, existence-only installation checks and ANSI file APIs. They match narrow syntax to limit noise. The labeled fixtures cover 9 bad examples and 14 negative controls. No negative control triggered on the audited revision. Keep new syntax paired with a legitimate counterexample.
