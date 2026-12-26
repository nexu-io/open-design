import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";

const core = "packages/desktop-core/src";
const adapters = "packages/desktop-adapters/src";
const shell = "apps/desktop/src";
const errors = "packages/bridge-contract/src/errors.ts";
const quarantine = "e2e/quarantine.json";
const baseline = [
  "scripts/guard.ts", "package.json", ".node-version", "mise.toml", "AGENTS.md",
  "pnpm-workspace.yaml", quarantine, errors, "packages/bridge-contract/package.json",
  "packages/desktop-core/package.json", "packages/desktop-adapters/package.json", "apps/desktop/package.json",
];
const read = (file: string) => readFileSync(join(import.meta.dirname, "..", file), "utf8");

function guard(changes: Record<string, string | null>, setup?: (cwd: string) => void) {
  using temp = mkdtempDisposableSync(join(tmpdir(), "guard-"));
  const cwd = temp.path;
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"), "junction");
  for (const [file, content] of Object.entries({
    ...Object.fromEntries(baseline.map(file => [file, read(file)])), ...changes,
  })) {
    if (content === null) continue;
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), content);
  }
  setup?.(cwd);
  const run = spawnSync(process.execPath, ["scripts/guard.ts", "--json"], { cwd, encoding: "utf8" });
  assert.ok(run.stdout, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(run.status, report.ok ? 0 : 1);
  return report.violations.map((v: {ruleId: string; file: string}) => v.ruleId.slice(0, 2) + " " + v.file);
}

it("passes closed exports, fresh quarantine, downward edges, valid entrypoints and actual tests", () => {
  assert.deepEqual(guard({
    [core + "/ok.mts"]: 'import "crypto"; /* import "fs" */ const text = "ipcMain";',
    [core + "/reducer/boot.ts"]: 'import "./types.js"',
    [adapters + "/transfer/index.ts"]: 'import "../storage/index.js"',
    [adapters + "/storage/index.ts"]: 'import "sqlite"; import "../os-security/foo.js"',
    [adapters + "/os-security/foo.ts"]: 'safeStorage.encryptStringAsync("ok")',
    [shell + "/ipc-transport.ts"]: 'import {ipcMain} from "electron"',
    [core + "/auth/authorize.ts"]: 'declare const AUTHORIZED_BRAND: unique symbol;',
    [shell + "/ok.js"]: 'protocol.handle("app", handler); const env = {MODE:process.env.MODE};',
    "apps/desktop/tests/x.test.ts": 'import(variable); import "node:sqlite"',
    [shell + "/x.real.test.cts"]: 'mock.module("node:path")',
    [quarantine]: JSON.stringify({ ...JSON.parse(read(quarantine)), entries: [{
      firstQuarantinedAt: new Date().toISOString(), expiresAt: new Date(Date.now()+60000).toISOString(),
    }] }),
  }), []);
});

const cases: Record<string, Record<string, string>> = {
  F1: {
    "contracts/x.mts": "", "plugins/l2a-packs/code.cjs": "",
    "packages/bridge-contract/src/a.js": 'import "crypto"',
    [core + "/worker.mjs"]: 'import "worker_threads"',
    [core + "/a.mjs"]: 'export * from "fs/promises"',
    [core + "/b.cts"]: 'require(`node:net`)',
    [core + "/c.mts"]: 'import(`fs`)',
    [core + "/d.ts"]: 'process.getBuiltinModule("node:child_process")',
    [core + "/e.js"]: 'import("node:" + "fs")',
    [core + "/f.ts"]: 'import(moduleName)',
    [core + "/g.ts"]: 'const a="/*"; import "fs"; const b="*/"',
    [core + "/h.ts"]: 'import "../../desktop-adapters/src/storage/store.js"',
    [core + "/reducer/boot.ts"]: 'import "../reducer/quit.js"',
    "packages/desktop-core/tests/helper.ts": 'import "@open-design/desktop-adapters"',
    [adapters + "/storage/sub/file.ts"]: 'export * from "../../telemetry/index.js"',
    [adapters + "/storage/barrel.ts"]: 'import "../index.js"',
    [adapters + "/transfer/index.ts"]: 'import "@open-design/desktop-adapters"',
    [adapters + "/os-security/a.ts"]: 'import "../redaction/redact.js"',
    [adapters + "/updater/index.ts"]: 'import "@open-design/desktop-shell"',
    "apps/studio/src/index.ts": 'import "../../desktop/src/main.js"',
    "apps/studio/src/b.ts": 'import "@open-design/desktop-shell"',
    "packages/desktop-core/package.json": '{"name":"@open-design/desktop-core","exports":null}',
    "apps/desktop/package.json": '{"name":"@open-design/desktop-shell","exports":{"./*":"./src/*"}}',
    "pnpm-workspace.yaml": 'packages: ["products/*"]',
  },
  F2: {
    [shell + "/downloads.ts"]: 'import {rm as cleanup} from "node:fs/promises"',
    [shell + "/download-worker.ts"]: 'fs.promises.unlink(path)',
    [adapters + "/updater/feed.ts"]: 'const { rmdir: clean } = await import("node:fs/promises")',
    [adapters + "/storage/safe-json-file.ts"]: 'import {unlinkSync} from "node:fs"',
    [adapters + "/legacy/offline.ts"]: 'import {rmSync} from "node:fs"',
    [adapters + "/storage/sqlite-store.ts"]: 'fs["rm" + "Sync"](dir, {recursive:true})',
    [shell + "/tests/foo.mts"]: 'import {ipcMain as bus} from "electron"',
    [shell + "/ipc-transport.ts"]: 'export {ipcMain as bus} from "electron"',
    [shell + "/a.cjs"]: 'el["ipc"+"Main"]',
    [shell + "/b.ts"]: 'el["safe"+"Storage"]',
    [shell + "/c.ts"]: 'const AUTHORIZED_BRAND = Symbol()',
    [shell + "/d.ts"]: 'const f = x as unknown as AuthorizedCall<Input>',
    [shell + "/e.cts"]: 'import(`sqlite`)',
    [adapters + "/os-security/s.ts"]: 's["encryptString"]("x")',
    [adapters + "/storage/b.ts"]: 'export {DatabaseSync} from "node:sqlite"',
  },
  F3: {
    [shell + "/a.js"]: 'require("vm")',
    [shell + "/b.cts"]: 'export * from "node:wasi"',
    [shell + "/c.ts"]: 'protocol["handle"](`https`, handler)',
    [shell + "/d.ts"]: 'const scheme="https"; protocol.handle(scheme, handler)',
    [shell + "/e.ts"]: 'spawn("cmd", {env:process.env})',
    [shell + "/f.ts"]: 'Object.assign({}, process.env)',
    [shell + "/g.ts"]: 'const env = process.env; spawn("cmd", {...env})',
    [shell + "/h.ts"]: 'fetch(url)',
    [shell + "/i.ts"]: 'globalThis.fetch(url)',
    [shell + "/j.ts"]: 'const options = {...process.env}',
    [shell + "/d.real.test.ts"]: 'import fs from "fs"; t.mock.method(fs, "readFileSync")',
    [shell + "/a.real.test.mts"]: 'mock.module("fs/promises")',
    [shell + "/b.real.test.cts"]: 'vi.mock(`node:sqlite`)',
    [shell + "/c.real.test.ts"]: 't.mock.module("node:child_process")',
    ".github/workflows/test.yaml": "CLOUDFLARE_R2_RELEASES_EXAMPLE",
    "scripts/publish.mjs": "process.env.CLOUDFLARE_R2_RELEASES_EXAMPLE",
  },
  F4: { "AGENTS.md": "line\n".repeat(151), "mise.toml": "" },
  F5: { [errors]: read(errors).replace('"clock_skew"', '"drift"') },
};
for (const [rule, changes] of Object.entries(cases)) {
  it(rule + " reports every violating fixture by path", () => {
    const actual = guard(changes);
    assert.deepEqual(Object.keys(changes).filter(file => !actual.includes(rule + " " + file)), []);
  });
}
it("rejects missing, malformed, overflowing and expired quarantine records", () => {
  const expired = {firstQuarantinedAt:"2020-01-01", expiresAt:"2020-01-02"};
  for (const content of [null, "{", ...[[expired], Array(4).fill(expired), [{}]].map(entries =>
    JSON.stringify({...JSON.parse(read(quarantine)), entries}))]) {
    assert.ok(guard({[quarantine]:content}).includes("F3 " + quarantine));
  }
});
it("rejects a missing catalog translation", () => {
  assert.ok(guard({[errors]:read(errors).replace(/zh: "[^"]+"/, 'zh: ""')}).includes("F5 " + errors));
});

it("distinguishes harnesses, local names, selected keys and workspace exclusions", () => {
  assert.deepEqual(guard({
    "scripts/check.ts": 'import(path); fetch(url)',
    "e2e/smoke.spec.ts": 'fetch(url)',
    "apps/desktop/tests/http.test.ts": 'fetch(url)',
    "packages/desktop-adapters/tests/db-helper.ts": 'import "node:sqlite"',
    "packages/desktop-adapters/tests/local.real.test.ts": 'mock.method(clock, "now")',
    [core + "/local.ts"]: 'const rules={require(s:string){return s}}; rules.require("fs")',
    [shell + "/local.ts"]: `
      interface Status {ipcMain:boolean; safeStorage:boolean}
      const codec = {encryptString(s:string){return s}};
      const flags = {fetch:true, safeStorage:false, ipcMain:false};
      function fetch(n:number){return n+1} fetch(1);
      function run(fetch: Function) { fetch() }
      const {K}=process.env; "K" in process.env; (process.env).KEY; child.process.env;
      import {env} from "node:process"; env.KEY;
      const value = x as Parameters<typeof normal>[0];
    `,
    "pnpm-workspace.yaml": 'packages:\n  - "!products/**" # products/foo',
  }), []);
});

const regressions = {
  F1: {
    [core + "/module.cjs"]: 'module.require("node:fs")',
    "packages/desktop-core/tests/up.test.ts": 'import "@open-design/desktop-adapters"',
    [core + "/p.test.ts"]: 'import "fs"',
    [core + "/dist/a.ts"]: 'import "fs"',
    [core + "/a.tsx"]: 'import "node:fs"',
    [core + "/type.ts"]: 'type S=import("node:fs").Stats',
    [core + "/edge.ts"]: 'import "../tests/x.js"',
    [core + "/reducer/boot.ts"]: 'import "./coordinate-kernel.js"',
    [core + "/reducer/session.ts"]: 'import "./index.js"',
    [adapters + "/unknown/p.ts"]: 'export const x=1',
    [adapters + "/storage/edge.ts"]: 'import "#telemetry"',
    "contracts/x.tsx": "", "plugins/l2a-packs/x.jsx": "",
    "scripts/error.ts": "const x = ;", "packaging/error.js": "export const = ;",
    "pnpm-workspace.yaml": 'packages:\n - "products"',
    "apps/desktop/package.json": '{"name":"@open-design/desktop-shell","exports":{".":"./x.js","./*":"./x.js"}}',
    [shell + "/other.ts"]: 'import "@demo/other"',
  },
  F2: {
    [shell + "/io.test.ts"]: 'import "node:sqlite"',
    [shell + "/bus.tsx"]: 'import {ipcMain} from "electron"',
    [shell + "/all.ts"]: 'export * from "electron"',
    [shell + "/type.ts"]: 'type A=AuthorizedCall<string>; const a=x as A',
    [shell + "/readonly.ts"]: 'const a=x as Readonly<AuthorizedCall<string>>',
    [shell + "/param.ts"]: 'cap.handle(x as Parameters<typeof cap.handle>[0])',
    [shell + "/alias.ts"]: 'import type {AuthorizedCall as Call} from "pkg"; const a=x as Call<string>',
    [shell + "/cast.ts"]: 'const a:AuthorizedCall<string>=x as any',
    [shell + "/any.ts"]: 'const f=(x:unknown):AuthorizedCall<string>=>x as any',
    [shell + "/ipc-transport.ts"]: 'import {ipcMain as bus} from "electron"; export default bus',
    [adapters + "/storage/a.ts"]: 'import {DatabaseSync as DB} from "node:sqlite"; export default DB',
    [adapters + "/storage/b.ts"]: 'import {DatabaseSync} from "node:sqlite"; export const Leak=DatabaseSync',
    [adapters + "/os-security/a.ts"]: 'export function leak(el){return el.safeStorage}',
    [adapters + "/os-security/b.ts"]: 'const method="encryptString"; safeStorage[method]("x")',
    "packages/desktop-adapters/tests/x.test.ts": 's.encryptString("x")',
  },
  F3: {
    [shell + "/a.jsx"]: 'import "node:vm"',
    [shell + "/b.ts"]: 'global.fetch(url)',
    [shell + "/c.ts"]: 'const get=globalThis.fetch; get(url)',
    [shell + "/d.ts"]: 'fetch.call(null,url)',
    [shell + "/e.ts"]: 'const get=fetch; get(url)',
    [shell + "/f.ts"]: 'import {env as vars} from "node:process"; const opts={...vars}',
    [shell + "/g.ts"]: 'const {env}=process; const opts={...env}',
    [shell + "/h.ts"]: 'const p=session.protocol; p.handle("https",h)',
    [shell + "/i.ts"]: 'import {protocol as p} from "electron"; p.handle("https",h)',
    "apps/desktop/tests/x.test.ts": 'import("node:"+"vm")',
    "apps/desktop/tests/a.real.test.ts": 'const m=mock; m.module("node:fs")',
    "apps/desktop/tests/b.real.test.ts": 'import fs from "fs"; vi.spyOn(fs,"readFileSync")',
    "apps/desktop/tests/promises.real.test.ts": 'import fs from "node:fs"; mock.method(fs.promises, "readFile")',
    "apps/desktop/tests/c.real.test.ts": 'import fs from "fs"; const m=mock; m.method(fs,"readFileSync")',
    "scripts/release.sh": "CLOUDFLARE_R2_RELEASES_EXAMPLE",
    "packaging/release.ps1": "CLOUDFLARE_R2_RELEASES_EXAMPLE",
    "apps/desktop/scripts/release.ts": "process.env.CLOUDFLARE_R2_RELEASES_EXAMPLE",
  },
};
for (const [rule, changes] of Object.entries(regressions)) {
  it(rule + " covers production and alias regressions", () => {
    const actual = guard({
      [core + "/index.ts"]: 'import "./p.test.js"',
      "apps/other/package.json": '{"name":"@demo/other"}',
      "packages/desktop-adapters/package.json": JSON.stringify({
        ...JSON.parse(read("packages/desktop-adapters/package.json")), imports: {"#telemetry":"./dist/telemetry/index.js"},
      }),
      ...changes,
    });
    assert.deepEqual(Object.keys(changes).filter(file => !actual.includes(rule + " " + file)), []);
  });
}
it("rejects an additional package even without imports", () => {
  assert.ok(guard({"packages/fifth/src/index.ts":""}).includes("F1 packages/fifth"));
});

it("checks independent quarantine limits against otherwise valid records", () => {
  const fresh = {firstQuarantinedAt:new Date().toISOString(), expiresAt:new Date(Date.now()+600000).toISOString()};
  const check = (change: object) => guard({[quarantine]:JSON.stringify({...JSON.parse(read(quarantine)), ...change})});
  assert.deepEqual(check({entries:Array(3).fill(fresh)}), []);
  for (const change of [{entries:Array(4).fill(fresh)}, {maxEntries:4}, {blocksStableRelease:false},
    {entries:[{...fresh, expiresAt:new Date(Date.now()+15*86400000).toISOString()}]},
    {entries:[{...fresh, firstQuarantinedAt:new Date(Date.now()+300000).toISOString()}]}]) {
    assert.deepEqual(check(change), ["F3 " + quarantine], JSON.stringify(change));
  }
});
it("checks missing catalog, families, brake exclusions, translations and code independently", () => {
  const source = read(errors);
  for (const content of [null, source.replace('"FORBIDDEN"', '"INVALID"'),
    source.replace(/(BRAKE_EXCLUDED_SUBCODES[^;]+)"network_offline"/, '$1"clock_skew"'),
    source.replace(/en: "[^"]+"/, 'en: ""'), source.replace('code: "UNAUTHORIZED"', 'code: "FORBIDDEN"')]) {
    assert.ok(guard({[errors]:content}).includes("F5 " + errors));
  }
});

it("checks test files included by the compiler and rejects links without following them", () => {
  const file = "packages/desktop-core/tests/p.test.ts";
  const config = "packages/desktop-core/tsconfig.json";
  const fixtures = {[file]:'import "fs"', [config]:'{"include":["tests/**/*.ts"]}'};
  assert.deepEqual(guard(fixtures), ["F1 " + file]);
  assert.deepEqual(guard({...fixtures, [config]:'{"include":["src/**/*.ts"]}', [core+"/ok.ts"]:""}), []);
  const link = core + "/linked.ts";
  const root = "plugins/l2a-packs";
  assert.deepEqual(guard({[core+"/ok.ts"]:""}, cwd => {
    mkdirSync(join(cwd, "plugins"));
    symlinkSync("missing", join(cwd, root), "dir");
    symlinkSync("ok.ts", join(cwd, link));
  }).sort(), ["F1 " + link, "F1 " + root]);
});

it("accepts downward NodeNext package imports and rejects unresolved aliases", () => {
  const manifest = "packages/desktop-adapters/package.json";
  const file = adapters + "/transfer/from.ts";
  const fixtures = {
    [manifest]:JSON.stringify({...JSON.parse(read(manifest)), imports:{"#db":"./src/storage/db.js"}}),
    [adapters+"/storage/db.ts"]:"export const db=1",
  };
  assert.deepEqual(guard({...fixtures,[file]:'import "#db"'}), []);
  assert.deepEqual(guard({...fixtures,[file]:'import "#missing"'}), ["F1 " + file]);
});

it("keeps large JSON reports intact and rejects merged catalog values", () => {
  assert.equal(guard({[core+"/many.ts"]:'import "fs";\n'.repeat(1000)}).length, 1000);
  assert.deepEqual(guard({[errors]:read(errors).replace(/"account_switching",\s*"active_cloud_job"/,
    '"account_switching active_cloud_job"')}), ["F5 " + errors]);
  assert.deepEqual(guard({[errors]:read(errors).replace("= [", "= ([").replace("] as const;", "] as const);")}), []);
});

it("checks sensitive returns, shadowing, and environment selection independently", () => {
  const file = shell + "/ipc-transport.ts";
  for (const text of ['export function leak(el){return el.ipcMain}',
    'import {ipcMain as bus} from "electron"; const alias=bus; export {alias}',
    'const {ipcMain: bus}=electron; export default bus',
    'import {ipcMain} from "electron"; export const leak=()=>ipcMain']) {
    assert.deepEqual(guard({[file]:text}), ["F2 " + file]);
  }
  assert.deepEqual(guard({[file]:`
    const [,second]=items;
    function local(fetch:Function) { fetch(url) }
    function select(process:Config){return process.env}
    const opts = {ipcMain:false, safeStorage:false}; console.log(opts.ipcMain, opts.safeStorage);
    const codec = {encryptString(x:string){return x}}; codec.encryptString("ok");
    const a = x as Wrapper<string>;
  `}), []);
  for (const text of ['function local(fetch:Function){fetch(url)} fetch(url)',
    'const {K,...rest}=process.env', 'const {fetch:get}=globalThis; get(url)']) {
    assert.deepEqual(guard({[file]:text}), ["F3 " + file]);
  }
});

it("accepts valid declarations and JSX and fails closed on parser errors", () => {
  const file = "scripts/parse.ts";
  assert.deepEqual(guard({
    "scripts/types.d.ts": "declare const setting: string",
    [shell + "/view.tsx"]: "export const view = <div/>",
    [shell + "/view.jsx"]: "export const view = <div/>",
  }), []);
  const injected = read("scripts/guard.ts").replace("api.createSourceFile(path, text)",
    '(() => { throw new Error("parser unavailable") })()');
  assert.ok(guard({"scripts/guard.ts":injected, [file]:""}).includes("F1 " + file));
});

it("applies module rules to Node loader factories and builtin aliases", () => {
  const factory = 'import {createRequire as make} from "node:module";';
  const files = {
    [core + "/alias.ts"]: 'const load=process.getBuiltinModule; load("node:fs")',
    [core + "/destruct.ts"]: 'const {getBuiltinModule:load}=process; load("fs")',
    [adapters + "/storage/band.ts"]: factory + 'const req=make(import.meta.url); req("../telemetry/index.js")',
    [shell + "/db.ts"]: factory + 'const req=make(import.meta.url); req("node:sqlite")',
    [shell + "/direct.ts"]: factory + 'make(import.meta.url)("node:sqlite")',
    [shell + "/vm.ts"]: factory + 'const require=make(import.meta.url); require("node:vm")',
    [shell + "/wasi.ts"]: 'import mod from "node:module"; const {createRequire:r}=mod; r(import.meta.url)("node:wasi")',
  };
  const [alias, destruct, band, db, direct, vm, wasi] = Object.keys(files);
  assert.deepEqual(guard(files).sort(), [
    "F1 " + alias, "F1 " + destruct, "F1 " + band, "F2 " + db, "F2 " + direct, "F3 " + vm, "F3 " + wasi,
  ].sort());
  assert.deepEqual(guard({
    [core + "/ok.ts"]: 'const {getBuiltinModule:load}=process; load("node:crypto")',
    [shell + "/ok.ts"]: factory + 'const req=make(import.meta.url); req("node:path")',
    [core + "/local.ts"]: 'function createRequire(){return (s:string)=>s} createRequire()("node:fs")',
  }), []);
});

it("recognizes test context mocks, destructured methods and IO prototypes", () => {
  const tests = "packages/desktop-adapters/tests/";
  const setup = 'import test from "node:test"; import fs from "node:fs";';
  const files = {
    [tests + "context.real.test.ts"]: setup + 'test("x",({mock})=>mock.method(fs,"existsSync"))',
    [tests + "module.real.test.ts"]: setup + 'test("x",({mock:m})=>m.module("node:fs",{}))',
    [tests + "method.real.test.ts"]: setup + 'import {mock} from "node:test"; const {module:stub}=mock; stub("fs",{})',
    [tests + "child.real.test.ts"]: 'import {ChildProcess} from "node:child_process"; mock.method(ChildProcess.prototype,"kill")',
    [tests + "stream.real.test.ts"]: setup + 'mock.method(fs.ReadStream.prototype,"close")',
    [tests + "vi.real.test.ts"]: 'import {vi} from "vitest"; vi.doMock("node:sqlite")',
  };
  assert.deepEqual(guard(files).sort(), Object.keys(files).map(file => "F3 " + file).sort());
  assert.deepEqual(guard({
    [tests + "ok.real.test.ts"]: setup + 'test("x",({mock})=>mock.method(Clock.prototype,"now")); vi.doMock("path")',
    [tests + "unit.test.ts"]: setup + 'test("x",({mock})=>mock.method(fs,"existsSync"))',
  }), []);
});

it("checks exported containers and subclasses without treating instances as constructors", () => {
  const db = 'import {DatabaseSync as DB} from "node:sqlite";';
  const files = {
    [adapters + "/storage/arrow.ts"]: db + 'export const leak=()=>({db:DB})',
    [adapters + "/storage/default.ts"]: db + 'export default ({db:DB} as const)',
    [adapters + "/storage/array.ts"]: db + 'export const leak=[DB] satisfies unknown[]',
    [adapters + "/storage/class.ts"]: db + 'export class MyDb extends DB {}',
    [shell + "/ipc-transport.ts"]: 'import {ipcMain} from "electron"; export const leak=()=>({ipcMain})',
    [adapters + "/os-security/list.ts"]: 'import {safeStorage} from "electron"; export default [{safeStorage}]',
  };
  assert.deepEqual(guard(files).sort(), Object.keys(files).map(file => "F2 " + file).sort());
  assert.deepEqual(guard({
    [adapters + "/storage/ok.ts"]: db + 'export class Store extends Base {} export const info=()=>({keys:["db"],db:new DB(":memory:")})',
  }), []);
});

it("checks inherited authorization, never assertions and extracted handler parameters", () => {
  const files = {
    [shell + "/extends.ts"]: 'interface Forged extends AuthorizedCall<string> {} const a=x as Forged',
    [shell + "/never.ts"]: 'const a:AuthorizedCall<string>=x as unknown as never',
    [shell + "/alias.ts"]: 'const h=cap.handle; const a=x as Parameters<typeof h>[0]',
    [shell + "/destruct.ts"]: 'const {handle:h}=cap; const a=x as Parameters<typeof h>[0]',
  };
  assert.deepEqual(guard(files).sort(), Object.keys(files).map(file => "F2 " + file).sort());
  assert.deepEqual(guard({[shell + "/ok.ts"]:`
    interface Status extends Base {} const s=x as Status;
    const n:number=x as never; const {parse:p}=parser; const a=x as Parameters<typeof p>[0];
  `}), []);
});

it("uses the referenced build config, including transitive file references", () => {
  const file = "packages/desktop-core/tests/p.test.ts";
  const config = "packages/desktop-core/tsconfig.build.json";
  const files = {
    "tsconfig.json": '{"files":[],"references":[{"path":"./build"}]}',
    "build/tsconfig.json": '{"files":[],"references":[{"path":"../packages/desktop-core/tsconfig.build.json"}]}',
    [config]: '{"include":["tests/**/*.ts"]}',
    "packages/desktop-core/tsconfig.json": '{"include":["src/**/*.ts"]}',
    [core + "/ok.ts"]: "",
    [file]: 'import "node:fs"',
  };
  assert.deepEqual(guard(files), ["F1 " + file]);
  assert.deepEqual(guard({...files, [config]:'{"include":["src/**/*.ts"]}',
    "packages/desktop-core/tsconfig.json":'{"include":["tests/**/*.ts"]}'}), []);
});

it("detects mismatched package names and reverse imports", () => {
  const manifest = "packages/desktop-adapters/package.json";
  const file = core + "/up.ts";
  const renamed = JSON.stringify({...JSON.parse(read(manifest)), name:"@acme/adapters"});
  assert.deepEqual(guard({[manifest]:renamed, [file]:'import "@acme/adapters"'}).sort(),
    ["F1 " + manifest, "F1 " + file]);
});

it("detects workspace globs that include products", () => {
  const workspace = "pnpm-workspace.yaml";
  assert.deepEqual(guard({[workspace]:'packages:\n  - "products*"'}), ["F1 " + workspace]);
  assert.deepEqual(guard({[workspace]:'packages: ["!products*", "products-demo"]'}), []);
});

it("guards packaging network and environment use while allowing selected keys", () => {
  assert.deepEqual(guard({
    "packaging/internal/net.mjs": "fetch(url)",
    "packaging/internal/env.ts": "const options={...process.env}",
  }).sort(), ["F3 packaging/internal/env.ts", "F3 packaging/internal/net.mjs"]);
  assert.deepEqual(guard({
    "packaging/internal/ok.mjs": "const options={MODE:process.env.MODE}; client.fetch(url)",
    "scripts/check.mjs": "fetch(url)",
  }), []);
});
