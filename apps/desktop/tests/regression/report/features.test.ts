import assert from "node:assert/strict";
import { it } from "node:test";
import { audit, inspect } from "../model/audit.ts";
import { compare } from "../model/changes.ts";
import { buildPlan, parseRegistry, product } from "../model/features.ts";
import { discover, catalogPath, type Snapshot } from "../model/surfaces.ts";
import { merge, result, verifyFeatures } from "./results.ts";

const commit = "a".repeat(40);
const source = "apps/desktop/src/preferences.ts";
const example = {
  name: "Show grid", flow: "native", risk: "high", axes: ["language","theme","windows"],
  cases: ["grid"], evidence: "electron", surfaces: ["menu:preferences:label.Show grid"],
};
const file = (body: string): Snapshot => new Map([[source,body]]);
const spec = parseRegistry({ grid: example });
const row = result.parse({
  v: 1, id: "grid", suite: "smoke", flow: "native", axes: {}, status: "pass", evidence: "electron",
  platform: "linux-x64", commit, ms: 5, attempt: 1, steps: [{ name: "toggle", status: "pass", shot: null }],
  assertions: [{ name: "grid is visible after reopening", status: "pass" }],
});

it("keeps the checked-out desktop catalog synchronized with product code", () => {
  const scan = inspect();
  assert.deepEqual(scan.errors, []);
  assert.ok(scan.surfaces > 250);
  assert.ok(scan.rows.length > Object.keys(product).length);
});

it("fails additions until menu, capability and preference each have a registered case", () => {
  const before = audit(new Map(), {}).rows.length;
  for (const [body, surface] of [
    ['const menu = [{ label: "Show grid", click() {} }]', "menu:preferences:label.Show grid"],
    ['defineCapability<T>({ name: "grid.show" }, consume)', "capability:preferences:grid.show"],
    ['const schema = z.object({ grid: z.boolean().default(false) })', "setting:preferences:grid"],
  ] as const) {
    const input = file(body);
    const errors = audit(input, {}).errors;
    assert.ok(errors.some(e => e.includes(surface)));
    assert.ok(errors.some(e => e.includes(catalogPath)));
    const record = { ...example, surfaces: [surface] };
    assert.throws(() => parseRegistry({ grid: { ...record, cases: [] } }), /grid.cases/);
    const registered = parseRegistry({ grid: record });
    const scan = audit(input, registered);
    assert.deepEqual(scan.errors, []);
    assert.equal(scan.rows.length - before, 12);
    const rows = scan.rows.map(({ axes }, i) => ({ ...row, axes, id: "grid@" + i }));
    const verified = verifyFeatures(merge(rows, rows, [], commit), registered);
    assert.equal(verified.missing.length, 0);
    assert.equal(verified.witnesses.length, 12);
    assert.equal(verifyFeatures(merge(rows, rows.slice(1), [], commit), registered).missing.length, 1);
    assert.ok(audit(new Map(), registered).errors.some(e => e.includes("Removed surface")));
  }
});

it("recognizes alias imports, IPC, pages, links, downloads and copy without executing the source", () => {
  const input = file(`
    import { defineCapability as define } from "bridge";
    // defineCapability({ name: "ignored" })
    const channel = "grid";
    define({name:"alias"});
    ipcRenderer.invoke(channel);
    new BrowserWindow({});
    view.loadFile("page.html");
    app.on("open-url", run);
    view.downloadURL("asset");
    throw Error("must not execute");
  `);
  input.set("apps/desktop/src/i18n/messages.json", '{"en":{"title":"Grid"}}');
  const scan = discover(input);
  for (const kind of ["capability","ipc","window","page","link","download","copy"])
    assert.ok([...scan.surfaces.keys()].some(key => key.startsWith(kind + ":")));
  assert.ok(scan.surfaces.has("ipc:preferences:invoke.grid"));
  assert.equal(scan.surfaces.size, 7);
  assert.ok(audit(file("defineCapability(dynamic)"), {}).errors.length);
});

it("includes all ordinary pairs, bounds growth and lists declarative exclusions", () => {
  const ordinary = buildPlan(parseRegistry({ grid: { ...example, risk: "normal" } }));
  assert.ok(ordinary.rows.length < 12);
  for (const a of example.axes) for (const b of example.axes) if (a !== b) {
    for (const {axes} of buildPlan(spec).rows)
      assert.ok(ordinary.rows.some(r => r.axes[a] === axes[a] && r.axes[b] === axes[b]));
  }
  assert.throws(() => buildPlan(parseRegistry({ grid: {
    ...example, axes: ["network","platform","activity","login","windows"],
  } })), /1152 combinations exceed 512/);
  const auth = buildPlan(parseRegistry({ grid: { ...example, axes: ["login","network"] } }));
  assert.equal(auth.rows.length, 12);
  assert.equal(auth.exclusions.length, 4);
  const incompatible = { ...row, axes: { login: "reauth", network: "offline" } };
  const report = merge([incompatible], [], [], commit);
  assert.deepEqual(report.errors, []);
  assert.equal(report.excluded.length, 1);
  assert.equal(report.total, 0);
  const osPlan = [{ id: "windows.install-cjk", platform: "linux-x64" as const }];
  assert.equal(merge(osPlan, [], [], commit).excluded.length, 1);
  assert.ok(merge([row], [{ ...row, status: "invalid", reason: "runtime skip" }], [], commit).errors.length);
});

it("rejects absent, empty, weak, wrong-axis, mismatched and falsely tagged evidence", () => {
  const definitions = parseRegistry({ grid: { ...example, axes: ["theme"] } });
  const dark = { ...row, axes: {theme:"dark"} };
  const light = { ...row, id:"grid.linux-x64", axes: {theme:"light"} };
  const missing = (rows: typeof row[]) => verifyFeatures(merge([], rows, [], commit), definitions).missing.length;
  assert.equal(missing([]), 2);
  assert.equal(missing([dark,light]), 0);
  assert.equal(missing([{ ...dark, axes: { ...dark.axes, source: "b".repeat(40) } }]), 2);
  assert.equal(missing([{ ...dark, platform: "darwin-arm64", evidence: "packaged",
    axes: { ...dark.axes, host: "stock-electron" } }]), 2);
  for (const bad of [{ assertions: [] }, { evidence: "simulated" }, { axes: {} }, { id: "wrong" },
    { status: "not-run", reason: "not executed" }, { commit: "b".repeat(40) }])
    assert.equal(missing([result.parse({ ...dark, ...bad })]), 2);
  assert.throws(() => result.parse({ ...dark, assertions: [{ name: "lost", status: "fail" }] }));
  assert.equal(missing([result.parse({ ...dark, assertions: [], steps: [
    {name:"reopen", status:"pass", shot:null, assertion:"grid remains visible"},
  ] })]), 1);
});

it("reports additions, handler edits, removals, and uncertain impact without narrowing scope", () => {
  const before = file('const menu = [{label:"Show grid", click:oldAction}]');
  before.set(catalogPath, JSON.stringify(spec));
  const after = file('const menu = [{label:"Show grid", click:newAction}]');
  after.set(catalogPath, JSON.stringify(spec));
  after.set("apps/desktop/src/other.ts","export const enabled = true");
  const empty = new Map([[catalogPath, "{}"]]);
  assert.equal(compare(empty,before).changes[0]?.kind,"added");
  assert.equal(compare(after,empty).changes[0]?.kind,"removed");
  const delta = compare(before,after);
  assert.equal(delta.scope, "full");
  assert.equal(delta.changes[0]?.kind,"changed");
  assert.deepEqual(delta.changes[0]?.cases, ["grid"]);
  assert.equal(delta.uncertain.length,1);
});
