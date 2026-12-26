import assert from "node:assert/strict";
import { domains, generate, seed } from "./matrix.mjs";
import { readFileSync } from "node:fs";

// Reverse lookup directly in rows. No generator keys, pair iterator or scoring.
export function verify(rows) {
  const witnesses = [];
  for (const row of rows) {
    assert.equal(Object.keys(row).length, Object.keys(domains).length);
    for (const [field, values] of Object.entries(domains)) assert.ok(values.includes(row[field]));
  }
  for (const a in domains) for (const b in domains) if (a < b) {
    for (const x of domains[a]) for (const y of domains[b]) {
      const index = rows.findIndex(row => row[a] === x && row[b] === y);
      assert.notEqual(index, -1, `missing ${a}=${x}, ${b}=${y}`);
      witnesses.push({ [a]: x, [b]: y, row: index + 1 });
    }
  }
  return { seed, count: rows.length, pairs: witnesses.length, exclusions: [], witnesses };
}

if (import.meta.main) {
  const rows = generate();
  assert.deepEqual(generate(), rows);
  assert.throws(() => verify(rows.filter(r => r.network !== "proxy" || r.directory !== "full")), /missing/);
  if (process.argv.length > 2) {
    const results = process.argv.slice(2).flatMap(path => readFileSync(path, "utf8").trim().split("\n").map(JSON.parse));
    const names = ["login","project","generate","menu","settings","download","update","link","network","crash","restart"];
    const suffix = "." + results[0].platform;
    const indexed = new Map(results.map(r => [r.id, r]));
    assert.equal(indexed.size, results.length, "duplicate result id");
    const actual = rows.map((row, i) => {
      const prefix = "pairs-" + String(i + 1).padStart(3,"0") + "-";
      for (const name of names) {
        const result = indexed.get(prefix + name + suffix);
        assert.deepEqual(result?.axes, row, prefix + name);
        assert.ok(["pass","fail"].includes(result.status), prefix + name + " did not execute");
        assert.ok(result.steps.some(s => s.shot), prefix + name + " missing evidence");
      }
      return indexed.get(prefix + "project" + suffix).axes;
    });
    console.log(JSON.stringify(verify(actual)));
  } else console.log(JSON.stringify(verify(rows)));
}
