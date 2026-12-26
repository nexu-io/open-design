# Desktop file regression

Build with the checked-out next toolchain. Run from the repository root with Node 26 and pnpm 12.

```sh
pnpm typecheck
dir=apps/desktop/tests/regression/edge/files
node "$dir/run.mjs" --out "$TMPDIR/edge-results" --shard 1/1 --commit "$(git rev-parse HEAD)" --seed 20261226 --cases 5
node "$dir/mutations.mjs"
```

Use 5 samples on PRs and 1000 for releases. Omitting the seed derives one from the candidate SHA. Each sample runs one disk scenario and 100 pure checks. The baseline seed 20261226 also runs five samples on fresh seeds. The platform and architecture come from the executing process. Use separate disposable hosted jobs for macOS arm64, macOS x64 and Windows x64. Linux Electron needs a display, libraries and a working Chromium sandbox. No installer or signed release is exercised here.

Use distinct output directories and the same seed, case count, commit, corpus and timing profile for all shards. Shards are one-based. Each case is assigned to the lightest estimated shard, with Electron restricted to the first three shards. To balance using observed costs, set OD_EDGE_TIMINGS to the same previous unsharded timings.json on each runner. Run one process per shard. For a retry preserve the original results and use another output directory. The shared report merges attempts after the orchestrator assigns the next attempt number.

## Evidence

- expected.json is written before the first test. results.jsonl includes every selected case, including unavailable equipment. The runner exits nonzero on failures. The common CI gate also rejects blocked results.
- The Node host uses the built shell through attachDownloads, local dialog and worker substitutes, real links and deletes. The completion callback changes the directory or file after publication and before cleanup. Electron samples use local HTTP, scripted dialogs, download-smoke, login-smoke and account-switch-smoke. No real accounts are needed.
- Each disk scenario creates an isolated root and verifies sentinel identities, permissions, timestamps and content. The pure checks have no filesystem side effects. Recursive cases repeat the Node deletion primitive with a nested symlink or junction for each registered site. These cases do not exercise the macOS bundle exchange or simulate a signature. The SQLite and update sweep cases also call the product sweep directly.
- advisory.json records the disposition of deliberately forged internal names independently of the gate. The two replacement races are failing regression tests until product cleanup is fixed.
- Generated failures are minimized by deleting progressively smaller Unicode code point runs while preserving the error. This gives a local minimum. Each failure has its own JSON. failures/replay.json keeps a short input per failure family. Reusing an output directory replays this corpus, but replaces the results file. To keep a failure across clean checkouts, commit that JSON under this directory's failures/ with a distinct filename. Fixed races, startup and recovery cases always run. Never promote real account data or paths.

## Ownership review

ownership.json groups operation fingerprints by source file, owner rule and executable case. Review every differing operation and exercise its behavior before updating the registry. To inspect current fingerprints, run the following from this directory.

```sh
node --input-type=module -e 'import {scan} from "./audit.mjs"; console.log(JSON.stringify(scan(),null,2))'
```

The scanner covers direct calls, member calls and named import aliases in the four product source trees. It is a lexical inventory. Dynamic method construction, external tools and new wrappers need reviewer attention. An unchanged call line can also change behavior through a different argument definition. mutations.mjs verifies an unregistered alias and three isolated in-memory product changes. No mutation persists after the child exits.

For base e85e7b1f add selectors to the corresponding model/features.json cases arrays. Use edge.files.name and edge.files.same for download, edge.files.disk and edge.files.ownership for storage, edge.files.switch for switch, edge.files.legacy for legacy and edge.files.diagnostics for diagnostics. The model strips platform suffixes and recognizes the family before @. Results also carry existing feature keys. Schedule edge-files on all four hosts in the CI matrix and collect each plan separately. Keep missing runners for env, upgrade, chaos, input and audit in the aggregator's not-run inventory until their independent plans arrive.
