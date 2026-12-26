# Desktop regression aggregation

Run in the repository root with the pinned Node and pnpm versions after installing workspace dependencies. No Electron or service is needed for aggregation.

```sh
R=apps/desktop/tests/regression
node --test "$R/report/base.test.ts"
node "$R/report/run.mjs" report --commit "$SHA" --out summary --expected plan.json --results evidence
node "$R/report/run.mjs" gate --commit "$SHA" --out summary --expected plan.json --results evidence
```

Supply the full tested SHA. Use a fresh output folder per run. Repeat `--results` for multiple files or directories. Directories are searched recursively for `results.jsonl`. With no input paths, the search starts at `--out`. Aggregate every producer shard together with `--shard 1/1` (default). Case IDs must be globally unique across suites and platforms. Include architecture in the producer ID when testing multiple architectures. An attempt series starts at 1 with no gaps and has a fixed suite, flow, platform and axes.

Generate the expected list independently before running tests. A JSON array of IDs, an array of objects, or a `{"cases":[...]}` wrapper is accepted. Repeat `--expected` for disjoint lists. Prefer objects to locate missing cases in the matrix and check identity.

```json
[{"id":"draft-01","suite":"risk","flow":"project","platform":"linux-x64","features":["draft"]}]
```

The result contract lives in `results.ts`. Use string axis values. Every non-pass row needs a reason. Use relative PNG, JPEG or WebP paths below each input file's directory, or null. Producers must redact text and images before upload and label simulated inputs. The aggregator cannot authenticate producer claims. The feature inventory covers desktop behavior and the 14 rows of [desktop parity](../../../../../docs/qa/desktop-parity.md). Update `../model/features.json` and `features.ts` when fixtures change. Supply feature keys in the plan or result for new cases. A reference script alone gives no coverage. Failed cases count as executed. Review the actual evidence for each parity row and shipping platform before acceptance.

Open `index.html` directly offline. `features.json` links features to IDs, execution and package evidence gaps. `merged.jsonl` preserves all attempts with rebased screenshots in `merged-shots/`. Missing results only appear in the report and summary counts. Without an expected list, report mode cannot detect omissions. Gate mode requires a nonempty list.

* Exit 2 indicates invalid input, including duplicate IDs or bad screenshots. Discard any prior output.
* Report exits 0 for valid input even on a red gate. Gate exits 1 for SHA mismatch, missing cases, fail, blocked, not-run, invalid or expired exceptions. A retry cannot erase a failure. See `report.json` and `gate.json`.
* Optional `--exceptions exceptions.json` takes an array like `[{"id":"draft-01","status":"blocked","reason":"Test rig repair","expires":"2026-12-27"}]`. The expiry date is inclusive in UTC. Specify status to restrict the exception, otherwise it covers every non-pass outcome for that ID. Exceptions preserve counts and cannot override SHA or schema checks.

## Model

```sh
node --input-type=module <<'JS'
import { desktop, riskModel, combinations, pairwise, coverage } from "./apps/desktop/tests/regression/model/index.ts";
const rows = pairwise(desktop, 20261226);
console.log(JSON.stringify({ fullRisk: [...combinations(riskModel)].length, rows, ...coverage(desktop, rows) }));
JS
```

Use lazy enumeration for selected high-risk dimensions only. A pair needs a complete feasible assignment. Coverage returns missing pairs and one-based witness row numbers. This measures the supplied rows only. For execution coverage use actual completed rows against the matching suite model, including any suite-specific axis extensions. The desktop baseline describes simultaneous conditions. An offline transition after successful login belongs in a sequence. Linux is a harness platform only.
