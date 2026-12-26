# Desktop release regression

Run from the repository root with the pinned Node and pnpm versions and workspace dependencies installed. Keep both Git commits available. No Electron or service is required to aggregate evidence.

## Adding a feature

1. Run `node apps/desktop/tests/regression/report/run.mjs features --out "$TMPDIR/scan"` to check the working tree, including new source files. Register each reported key once in [features.json](../model/features.json). Remove obsolete keys when deleting an entry. Include source paths for behavior that has no static key.
2. Implement a case in the owning runner. Register its exact ID or family once in the same feature record. For example, the existing theme record uses `flow: native`, normal risk, language and theme axes, a simulated evidence minimum, and `apps/desktop/src/window-theme.ts`. Its `pairs:login` case checks the renderer color scheme after login. Four language/theme pairs must have evidence. The registry also supports `risk:<state>`, `smoke:<fixture>[:<mode>]`, platform-suffixed IDs and unique variants such as `grid@zh-dark` for family `grid`.
3. Emit the actual axes, evidence level and a real assertion result, for example `"assertions":[{"name":"Renderer follows dark theme after login","status":"pass"}]`. Alternatively put a nonempty `assertion` description on a step with its own pass/fail status. Only write it after checking the user-visible outcome. A fixture name, feature tag or screenshot alone gives no credit. A failed assertion counts as execution and still fails the gate.

```sh
R=apps/desktop/tests/regression
node --test "$R"/report/*.test.ts
node "$R/report/run.mjs" features --commit "$SHA" --out summary
node "$R/report/run.mjs" report --previous "$PREVIOUS" --commit "$SHA" --out summary --expected plan.json --results evidence
node "$R/report/run.mjs" gate --previous "$PREVIOUS" --commit "$SHA" --out summary --expected plan.json --results evidence
```

The workflow runs every suite. `feature-plan.json` lists obligations, not test results. Implement the missing scenarios in the producer when a new obligation appears. High risk enumerates the selected dimensions (512 raw combinations maximum). Normal risk uses deterministic pairwise generation (256 rows per feature maximum). The total cap is 4,096. The generator fails on overflow. A model exclusion needs an exact `when` assignment and a reason. Excluded combinations are listed separately. Runtime skips cannot create exclusions.

`feature-coverage.json` links satisfied requirements to actual IDs and lists missing evidence. `--previous` adds a first-screen comparison and `changes.json`. Omitting it still checks every requirement. Older releases without a machine-readable registry use current mappings for historical attribution. Unmapped entries are shown separately. Static inspection covers direct TS declarations, known menu helpers, preference schemas, bridge calls, desktop JSON keys and entry points. Arbitrary wrappers, computed runtime values, OS-generated menus, server-rendered Studio, inline strings without keys and third-party code need manual review. Unknown impact never narrows the run.

## Inputs and outputs

Supply the full tested SHA. Use a fresh output folder per run. Repeat `--results` for multiple files or directories. Directories are searched recursively for `results.jsonl`. With no input paths, the search starts at `--out`. Aggregate every producer shard together with `--shard 1/1` (default). Case IDs must be globally unique across suites and platforms. Include architecture in the producer ID when testing multiple architectures. An attempt series starts at 1 with no gaps and has a fixed suite, flow, platform and axes.

Generate the expected list independently before running tests. A JSON array of IDs, an array of objects, or a `{"cases":[...]}` wrapper is accepted. Repeat `--expected` for disjoint lists. Prefer objects to locate missing cases in the matrix and check identity.

```json
[{"id":"draft-01","suite":"risk","flow":"project","platform":"linux-x64","features":["draft"]}]
```

The result contract lives in `results.ts`. Use string axis values. Every non-pass row needs a reason. Use relative PNG, JPEG or WebP paths below each input file's directory, or null. Producers must redact text and images before upload and label simulated inputs. The aggregator cannot authenticate producer claims. The feature inventory covers desktop behavior and the 14 rows of [desktop parity](../../../../../docs/qa/desktop-parity.md). Review the actual evidence for each parity row and shipping platform before acceptance.

Open `index.html` directly offline. `features.json` links features to IDs, execution and package evidence gaps. `merged.jsonl` preserves all attempts with rebased screenshots in `merged-shots/`. Missing results only appear in the report and summary counts. Without an expected list, report mode cannot detect omissions. Gate mode requires a nonempty list.

* Exit 2 indicates invalid input, including duplicate IDs or bad screenshots. Discard any prior output.
* Report exits 0 for valid input even on a red gate. Gate exits 1 for SHA mismatch, missing cases, fail, blocked, not-run, unmodeled invalid cases, missing functional evidence, surface drift or expired exceptions. A retry cannot erase a failure. See `report.json` and `gate.json`.
* Optional `--exceptions exceptions.json` takes an array like `[{"id":"draft-01","status":"blocked","reason":"Test rig repair","expires":"2026-12-27"}]`. The expiry date is inclusive in UTC. Specify status to restrict the exception, otherwise it covers every non-pass outcome for that ID. Exceptions preserve counts and cannot override SHA, schema or feature evidence checks.

## Model

```sh
node --input-type=module <<'JS'
import { desktop, riskModel, combinations, pairwise, coverage } from "./apps/desktop/tests/regression/model/index.ts";
const rows = pairwise(desktop, 20261226);
console.log(JSON.stringify({ fullRisk: [...combinations(riskModel)].length, rows, ...coverage(desktop, rows) }));
JS
```

Use lazy enumeration for selected high-risk dimensions only. A pair needs a complete feasible assignment. Coverage returns missing pairs and one-based witness row numbers. This measures the supplied rows only. For execution coverage use actual completed rows against the matching suite model, including any suite-specific axis extensions. The desktop baseline describes simultaneous conditions. An offline transition after successful login belongs in a sequence. Linux is a harness platform only.
