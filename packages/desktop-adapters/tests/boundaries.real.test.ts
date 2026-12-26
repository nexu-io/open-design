import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { it } from "node:test";
import { existsSync, mkdtempDisposableSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { DisposableScope, HANDLE_OPS } from "@open-design/desktop-core";
import { SafeJsonFile, HardenedSqliteStore, IncompatibleSqliteSchemaError, initializeDesktopDataLayout, resolveAccountDbPath, loadLegacyHandoffContract, resolveSafeFilePath, issueScopedFileHandle,
  readPinnedHandleBytes, parseExternalDeepLink, sanitizeProcessArgv, redactSensitiveText, redactError, parsePacProxyDirective,
  executeStorageEffects } from "@open-design/desktop-adapters";

const temp = () => mkdtempDisposableSync(join(tmpdir(),"desktop-boundary-"));
const json = (filePath: string) => new SafeJsonFile({filePath,currentReaderVersion:1,currentWriterVersion:1,schema:z.string()});
it("refuses dangling links for JSON, legacy and SQLite without creating targets", () => {
  using dir = temp();
  const file = join(dir.path,"link");
  symlinkSync(join(dir.path,"missing"),file);
  for (const fn of [()=>json(file).read(),()=>json(file).write("test"),()=>loadLegacyHandoffContract(file),()=>HardenedSqliteStore.open(file)]) {
    assert.throws(fn,/symlink/i);
  }
  assert.deepEqual(readdirSync(dir.path),["link"]);
});
it("never writes through a preexisting JSON temporary link", () => {
  using dir = temp();
  const file = join(dir.path,"settings"), other = join(dir.path,"other");
  writeFileSync(other,"original");
  symlinkSync(other,file+"."+process.pid+".tmp");
  json(file).write("test");
  assert.equal(readFileSync(other,"utf8"),"original");
  assert.equal(json(file).read()?.data,"test");
});
it("rejects intermediate links and sensitive roots while permitting dot-prefixed names", () => {
  using dir = temp();
  const real = join(dir.path,"real"), link = join(dir.path,"link");
  mkdirSync(real);
  symlinkSync(real,link,"dir");
  writeFileSync(join(real,"..draft.png"),"ok");
  assert.throws(()=>resolveSafeFilePath(join(link,"..draft.png"),dir.path),/symlink/i);
  assert.throws(()=>json(join(link,"settings")).write("test"),/symlink/i);
  assert.throws(()=>HardenedSqliteStore.open(join(link,"db")),/symlink/i);
  assert.ok(resolveSafeFilePath(join(real,"..draft.png"),real));
  if (process.platform==="linux") assert.throws(()=>resolveSafeFilePath("/etc/hosts","/etc"),/sensitive/i);
  if (process.platform==="darwin") assert.throws(()=>resolveSafeFilePath("/private/etc/hosts","/private/etc"),/sensitive/i);
});
it("checks the caller, scope, expiry and file metadata on every pinned read", () => {
  using dir = temp();
  const filePath = join(dir.path,"data");
  writeFileSync(filePath,"test");
  const binding = {accountId:"a",workspaceId:"w",origin:"https://apps.open-design.ai",docGeneration:1};
  const scope = new DisposableScope("view","v");
  const issue = () => issueScopedFileHandle({...binding,scope,opsMask:HANDLE_OPS.READ,filePath,allowedRootDir:dir.path,nowMs:1,ttlMs:10,exportable:false});
  const handle = issue();
  assert.equal(readPinnedHandleBytes(handle,2,binding).toString(),"test");
  assert.throws(()=>readPinnedHandleBytes(handle,2,{...binding,accountId:"b"}));
  assert.throws(()=>readPinnedHandleBytes(handle,NaN,binding));
  assert.throws(()=>readPinnedHandleBytes(handle,11,binding));
  writeFileSync(filePath,"new contents");
  assert.throws(()=>readPinnedHandleBytes(handle,3,binding));
  const second = issue();
  scope.dispose("closed");
  assert.throws(()=>readPinnedHandleBytes(second,4,binding));
});
it("leaves future and malformed schema files byte-identical on refusal", () => {
  using dir = temp();
  for (const version of ["2","bad","1.5","0","1e0",""]) {
    const path = join(dir.path,"db-"+version);
    const db = new DatabaseSync(path);
    db.exec("CREATE TABLE schema_meta(key TEXT PRIMARY KEY,value TEXT);");
    db.prepare("INSERT INTO schema_meta VALUES ('min_reader_version',?)").run(version);
    db.close();
    const original = readFileSync(path);
    assert.throws(()=>HardenedSqliteStore.open(path));
    assert.deepEqual(readFileSync(path),original);
  }
});
it("preserves a busy database and reports checkpoint contention", async () => {
  using dir = temp();
  const path = join(dir.path,"busy");
  const writer = new DatabaseSync(path);
  writer.exec("PRAGMA journal_mode=DELETE; CREATE TABLE marker(k TEXT); BEGIN EXCLUSIVE");
  try {
    assert.throws(()=>HardenedSqliteStore.open(path), /locked|busy/i);
    assert.ok(!readdirSync(dir.path).some(p=>p.startsWith("quarantine")));
  } finally { writer.close(); }
  const file = join(dir.path,"wal");
  const store = HardenedSqliteStore.open(file);
  const reader = new DatabaseSync(file);
  try {
    reader.exec("BEGIN; SELECT * FROM canvas_drafts");
    store.saveDraft({draftId:"d",revision:1,payloadJson:"{}",updatedAtMs:1});
    await assert.rejects(executeStorageEffects([{type:"FLUSH_SQLITE",ordering:"serial"}],store), /busy/i);
  } finally { reader.close(); store.close(); }
});
it("keeps draft timestamps and revisions monotone", () => {
  using dir = temp();
  const store = HardenedSqliteStore.open(join(dir.path,"draft"));
  try {
    const record = {draftId:"d",revision:5,payloadJson:"{}",updatedAtMs:100};
    store.saveDraft(record);
    store.saveDraft({...record,revision:2,updatedAtMs:50});
    assert.deepEqual(store.getDraft("d"),record);
  } finally {store.close();}
});
it("updates outbox bind_request_id on conflict and blocks cross-account overwrite", () => {
  using dir = temp();
  const store = HardenedSqliteStore.open(join(dir.path,"outbox"));
  try {
    const base = {outboxId:"ob_1",rowVersion:1,accountId:"acc_1",phase:"BINDING" as const,jobState:"RUNNING" as const,
      uploadId:null,bindRequestId:"req_1",expectedRevision:"rev_1",localArtifactRetained:true};
    store.upsertOutbox(base, 0, 100);
    store.upsertOutbox({...base,rowVersion:2,phase:"NEEDS_RESOLUTION"}, 1, 150);
    store.upsertOutbox({...base,rowVersion:3,bindRequestId:"req_2",expectedRevision:"rev_2"}, 2, 200);
    assert.equal(store.getOutbox("ob_1")?.bindRequestId, "req_2");
    assert.throws(()=>store.upsertOutbox({...base,rowVersion:4,accountId:"acc_2",bindRequestId:"req_3"}, 3, 300), /account mismatch/i);
  } finally {store.close();}
});
it("parses resolved proxy directives in order and rejects scripts and invalid ports", () => {
  assert.deepEqual(parsePacProxyDirective("DIRECT; PROXY example.test:80"),{kind:"DIRECT"});
  assert.deepEqual(parsePacProxyDirective("https example.test:443"),{kind:"HTTPS",host:"example.test",port:443});
  assert.deepEqual(parsePacProxyDirective("SOCKS5 proxy.internal:1080"),{kind:"SOCKS5",host:"proxy.internal",port:1080});
  for (const text of ["// PROXY example.test:80","// Legacy fallback: PROXY evil:8080\nfunction FindProxyForURL() { return \"DIRECT\"; }","PROXY host:0","PROXY host:65536","PROXY 127.0.0.1:99999",'if(false) return "PROXY host:3128"']) {
    assert.throws(()=>parsePacProxyDirective(text));
  }
});
it("checks nested encoding, queries, switches and paths containing spaces", () => {
  assert.equal(parseExternalDeepLink("od://studio/%252e%252e/x",["od"]).ok,false);
  assert.deepEqual(parseExternalDeepLink("od://studio/%2525252525252e%2525252525252e/secret",["od"]),{ok:false,reason:"path_traversal"});
  const literalPct = parseExternalDeepLink("od://studio/project/100%25",["od"]);
  assert.ok(literalPct.ok && literalPct.disposition === "focus-and-route");
  for (const raw of ["od://studio/open?action=switch-account","od://studio/open#reset-profile"]) {
    const result = parseExternalDeepLink(raw,["od"]);
    assert.ok(result.ok && result.disposition === "confirm-ui");
  }
  const flags = ["--proxy-server=x","--ignore-certificate-errors","--user-data-dir=x"];
  assert.deepEqual(sanitizeProcessArgv(flags,["od"]).rejectedFlags,flags);
  assert.doesNotMatch(redactSensitiveText(String.raw`c:\users\Alice Smith\docs\secret.od`),/secret|smith|alice/i);
  assert.equal(redactSensitiveText(String.raw`C:\Users\Alice Smith`),"[REDACTED_WIN_PATH]");
  assert.equal(redactSensitiveText(String.raw`Failed at "C:\Users\Alice Smith"`),'Failed at "[REDACTED_WIN_PATH]"');
  const deepErr = new Error("top", { cause: new Error("mid /Users/bob/secret.txt", { cause: new Error("Bearer tok123456") }) });
  const redacted = redactError(deepErr);
  assert.doesNotMatch(redacted.cause ?? "", /bob|secret\.txt|tok123456/i);
  assert.match(redacted.cause ?? "", /REDACTED_POSIX_PATH/);
  assert.match(redacted.cause ?? "", /REDACTED_TOKEN/);
});

function killWriterWithCommittedWal(dbPath: string, version: 1 | 2): void {
  const modUrl = new URL("../dist/index.js", import.meta.url).href;
  const opts = version === 2 ? { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 } : {};
  const res = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { HardenedSqliteStore } from ${JSON.stringify(modUrl)};
        const store = HardenedSqliteStore.open(process.argv[1], ${JSON.stringify(opts)});
        store.saveDraft({ draftId: "draft_wal", revision: 7, payloadJson: '{"text":"committed"}', updatedAtMs: 100 });
        process.kill(process.pid, "SIGKILL");
      `,
      dbPath,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  assert.equal(res.signal, "SIGKILL", res.stderr);
  assert.ok(readFileSync(`${dbPath}-wal`).length > 32);
}

it("rejects shallow-copied and forged handles fail-closed (arch P1-1)", () => {
  using dir = temp();
  const filePath = join(dir.path, "secret.txt");
  writeFileSync(filePath, "TOP_SECRET_DATA");
  const binding = { accountId: "a", workspaceId: "w", origin: "https://apps.open-design.ai", docGeneration: 1 };
  const scope = new DisposableScope("view", "v_clone");
  const uploadOnly = issueScopedFileHandle({
    ...binding,
    scope,
    opsMask: HANDLE_OPS.UPLOAD,
    filePath,
    allowedRootDir: dir.path,
    nowMs: 1,
    ttlMs: 100,
    exportable: false,
  });
  assert.throws(() => readPinnedHandleBytes(uploadOnly, 2, binding, HANDLE_OPS.READ), /forbidden/i);
  assert.throws(() => readPinnedHandleBytes({ ...uploadOnly }, 2, binding, HANDLE_OPS.READ), /unknown|unissued|revoked/i);
  scope.dispose("logout");
  assert.throws(() => readPinnedHandleBytes(uploadOnly, 2, binding, HANDLE_OPS.UPLOAD), /revoked/i);
  assert.throws(() => readPinnedHandleBytes({ ...uploadOnly }, 2, binding, HANDLE_OPS.UPLOAD), /unknown|unissued|revoked/i);

  const forged = { ...uploadOnly, canonicalPath: process.platform === "darwin" ? "/private/etc/hosts" : filePath };
  assert.throws(() => readPinnedHandleBytes(forged, 2, binding, HANDLE_OPS.READ), /unknown|unissued|revoked|sensitive/i);
});

it("refuses to initialize over a zero-byte main DB with a non-empty WAL and preserves WAL bytes (C2)", () => {
  using dir = temp();
  const dbPath = join(dir.path, "account.db");
  killWriterWithCommittedWal(dbPath, 1);
  const originalWal = readFileSync(`${dbPath}-wal`);
  writeFileSync(dbPath, Buffer.alloc(0));

  assert.throws(() => HardenedSqliteStore.open(dbPath), /wal|recover/i);
  assert.equal(readFileSync(dbPath).length, 0);
  assert.equal(existsSync(`${dbPath}-wal`), true);
  assert.deepEqual(readFileSync(`${dbPath}-wal`), originalWal);
});

it("refuses partial schema_meta without inferring v1 and keeps compatible min=1 writer=2 readable (V1)", () => {
  using dir = temp();
  const missingMin = join(dir.path, "missing-min.db");
  const v2 = HardenedSqliteStore.open(missingMin, { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 });
  v2.saveDraft({ draftId: "d1", revision: 1, payloadJson: "{}", updatedAtMs: 10 });
  v2.close();
  const raw1 = new DatabaseSync(missingMin);
  raw1.exec("DELETE FROM schema_meta WHERE key = 'min_reader_version'");
  raw1.close();
  const beforeMin = readFileSync(missingMin);
  assert.throws(() => HardenedSqliteStore.open(missingMin), /schema|version/i);
  assert.deepEqual(readFileSync(missingMin), beforeMin);

  const missingWriter = join(dir.path, "missing-writer.db");
  const v1 = HardenedSqliteStore.open(missingWriter);
  v1.close();
  const raw2 = new DatabaseSync(missingWriter);
  raw2.exec("DELETE FROM schema_meta WHERE key = 'writer_version'");
  raw2.close();
  const beforeWriter = readFileSync(missingWriter);
  assert.throws(() => HardenedSqliteStore.open(missingWriter), /schema|version/i);
  assert.deepEqual(readFileSync(missingWriter), beforeWriter);

  const compatPath = join(dir.path, "compat.db");
  const compatWriter = HardenedSqliteStore.open(compatPath, { readerVersion: 2, writerVersion: 2, minReaderVersion: 1 });
  compatWriter.saveDraft({ draftId: "compat", revision: 2, payloadJson: '{"ok":true}', updatedAtMs: 20 });
  compatWriter.close();
  const compatReader = HardenedSqliteStore.open(compatPath, { readerVersion: 1, writerVersion: 1, minReaderVersion: 1 });
  try {
    assert.equal(compatReader.openReport.minReaderVersion, 1);
    assert.equal(compatReader.openReport.writerVersion, 2);
    assert.equal(compatReader.getDraft("compat")?.payloadJson, '{"ok":true}');
  } finally {
    compatReader.close();
  }
});

it("re-checks dual versions under write lock so concurrent upgrade cannot be downgraded (V2)", async () => {
  using dir = temp();
  const dbPath = join(dir.path, "upgrade-race.db");
  const init = HardenedSqliteStore.open(dbPath);
  init.saveDraft({ draftId: "d", revision: 1, payloadJson: "{}", updatedAtMs: 1 });
  init.close();

  const writer = new DatabaseSync(dbPath);
  const modUrl = new URL("../dist/index.js", import.meta.url).href;
  writer.exec("BEGIN IMMEDIATE; UPDATE schema_meta SET value='2' WHERE key IN ('min_reader_version','writer_version')");
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { HardenedSqliteStore, IncompatibleSqliteSchemaError } from ${JSON.stringify(modUrl)};
        process.stdout.write("ready");
        try {
          const old = HardenedSqliteStore.open(process.argv[1]);
          old.close();
          process.exitCode = 10;
        } catch (err) {
          if (!(err instanceof IncompatibleSqliteSchemaError) && !/busy|locked/i.test(String(err))) throw err;
        }
      `,
      dbPath,
    ],
    { timeout: 12_000, stdio: ["ignore", "pipe", "inherit"] },
  );
  const closed = once(child, "close");
  try {
    const ready = await Promise.race([once(child.stdout, "data"), closed]);
    assert.equal(String(ready[0]), "ready");
    await new Promise((r) => setTimeout(r, 400));
    writer.exec("COMMIT");
    const [status] = await closed;
    const values = writer.prepare("SELECT value FROM schema_meta ORDER BY key").all().map((row) => row["value"]);
    assert.deepEqual([status, ...values], [0, "2", "2"]);
  } finally {
    writer.close();
  }
});

it("bounds FLUSH_SQLITE checkpoint wait to effect.budgetMs and restores busy_timeout (B1)", async () => {
  using dir = temp();
  const dbPath = join(dir.path, "flush-budget.db");
  const store = HardenedSqliteStore.open(dbPath);
  const reader = new DatabaseSync(dbPath);
  try {
    reader.exec("BEGIN; SELECT * FROM canvas_drafts");
    store.saveDraft({ draftId: "d_budget", revision: 3, payloadJson: '{"v":3}', updatedAtMs: 50 });

    const t0 = performance.now();
    await assert.rejects(
      executeStorageEffects([{ type: "FLUSH_SQLITE", accountId: null, budgetMs: 1_000, ordering: "serial" }], store),
      /busy/i,
    );
    const elapsed1s = performance.now() - t0;
    assert.ok(elapsed1s <= 1_000, `1s OS-quit flush exceeded budget: ${String(Math.round(elapsed1s))}ms`);
    assert.equal(store.queryPragma("busy_timeout"), "5000");

    const t1 = performance.now();
    await assert.rejects(
      executeStorageEffects([{ type: "FLUSH_SQLITE", accountId: null, budgetMs: 2_000, ordering: "serial" }], store),
      /busy/i,
    );
    const elapsed2s = performance.now() - t1;
    assert.ok(elapsed2s <= 2_000, `2s normal flush exceeded budget: ${String(Math.round(elapsed2s))}ms`);
    assert.equal(store.queryPragma("busy_timeout"), "5000");
  } finally {
    reader.close();
    store.close();
  }
  const reopened = HardenedSqliteStore.open(dbPath);
  try {
    assert.equal(reopened.getDraft("d_budget")?.payloadJson, '{"v":3}');
  } finally {
    reopened.close();
  }
});

function damagePage(path: string, version: 1 | 2, wal: boolean, name: string) {
  const inspect = new DatabaseSync(path);
  const rootPage = Number((inspect.prepare("SELECT rootpage FROM sqlite_schema WHERE name=?").get(name) as { rootpage?: number })?.rootpage);
  const pageSize = Number((inspect.prepare("PRAGMA page_size").get() as { page_size?: number })?.page_size);
  inspect.close();
  assert.ok(rootPage > 1 && pageSize > 0);
  if (wal) killWriterWithCommittedWal(path, version);
  const mainBytes = readFileSync(path);
  mainBytes[(rootPage - 1) * pageSize] = 0;
  writeFileSync(path, mainBytes);
  return mainBytes;
}

for (const name of ["telemetry_outbox", "sqlite_autoindex_schema_meta_1"])
for (const wal of [false, true]) it(`refuses a newer store with damaged ${name}, WAL=${wal}`, () => {
  using dir = temp();
  const path = join(dir.path, "future.db");
  const store = HardenedSqliteStore.open(path, { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 });
  store.saveDraft({ draftId: "keep", revision: 1, payloadJson: '"unsent"', updatedAtMs: 1 });
  store.close();
  damagePage(path, 2, wal, name);
  const snapshot = () => (wal ? ["", "-wal", "-shm"] : [""]).map(suffix => readFileSync(path + suffix));
  const before = snapshot();
  const names = readdirSync(dir.path);
  assert.throws(() => HardenedSqliteStore.open(path).close(), IncompatibleSqliteSchemaError);
  assert.deepEqual(readdirSync(dir.path), names);
  assert.deepEqual(snapshot(), before);
});

it("leaves main, WAL, and SHM byte-identical on incompatible refusal and preserves WAL on quarantine (W2, C3)", () => {
  using dir = temp();
  const w2Path = join(dir.path, "w2.db");
  killWriterWithCommittedWal(w2Path, 2);
  const snap = (p: string) => ["", "-wal", "-shm"].map((s) => (existsSync(`${p}${s}`) ? readFileSync(`${p}${s}`) : null));
  const before = snap(w2Path);
  assert.throws(() => HardenedSqliteStore.open(w2Path), IncompatibleSqliteSchemaError);
  const after = snap(w2Path);
  for (let i = 0; i < 3; i += 1) {
    assert.equal(before[i] === null, after[i] === null, `file presence changed at index ${String(i)}`);
    if (before[i] !== null && after[i] !== null) {
      assert.equal(before[i]!.equals(after[i]!), true, `bytes mutated at index ${String(i)}`);
    }
  }
  const v2Open = HardenedSqliteStore.open(w2Path, { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 });
  try {
    assert.equal(v2Open.getDraft("draft_wal")?.payloadJson, '{"text":"committed"}');
  } finally {
    v2Open.close();
  }

  const c3Path = join(dir.path, "c3.db");
  HardenedSqliteStore.open(c3Path).close();
  const mainBytes = damagePage(c3Path, 1, true, "telemetry_outbox");
  const walBytes = readFileSync(`${c3Path}-wal`);

  const quarantined = HardenedSqliteStore.open(c3Path);
  const movedMain = quarantined.openReport.quarantinedFromPath;
  quarantined.close();
  assert.ok(movedMain);
  assert.equal(readFileSync(movedMain).equals(mainBytes), true);
  assert.equal(existsSync(`${movedMain}-wal`), true);
  assert.equal(readFileSync(`${movedMain}-wal`).equals(walBytes), true);
});

it("refuses SafeJsonFile downgrade write when existing header has higher minReaderVersion (J1)", () => {
  using dir = temp();
  const filePath = join(dir.path, "data-layout.json");
  const make = (version: number) =>
    new SafeJsonFile({ filePath, currentReaderVersion: version, currentWriterVersion: version, schema: z.string() });
  make(2).write("v2 contents", 2);
  const original = readFileSync(filePath);
  assert.throws(() => make(1).read(), /Incompatible/i);
  assert.throws(() => make(1).write("v1 default"), /Incompatible|schema|version/i);
  assert.equal(readFileSync(filePath).equals(original), true);
  assert.equal(make(2).read()?.data, "v2 contents");
});

it("prevents concurrent SafeJsonFile and data-layout downgrade reversals across processes (J2, J3)", async () => {
  using dir = temp();
  const modUrl = new URL("../dist/index.js", import.meta.url).href;
  const workerScript = `
    import { createRequire } from "node:module";
    import { SafeJsonFile, initializeDesktopDataLayout } from ${JSON.stringify(modUrl)};
    const { z } = createRequire(${JSON.stringify(modUrl)})("zod");
    process.once("disconnect", () => process.exit(0));
    process.on("message", ({ mode, path, version }) => {
      try {
        if (mode === "json") {
          const f = new SafeJsonFile({ filePath: path, schema: z.string(), currentReaderVersion: version, currentWriterVersion: version });
          f.write("data" + version, version);
        } else {
          initializeDesktopDataLayout(path, version, version);
        }
        process.send({ ok: true });
      } catch (err) {
        process.send({ ok: false, message: String(err) });
      }
    });
    process.send("ready");
  `;
  const workers = [1, 2].map(() =>
    spawn(process.execPath, ["--input-type=module", "-e", workerScript], {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    }),
  );
  try {
    await Promise.all(workers.map((w) => once(w, "message")));
    for (let i = 0; i < 60; i += 1) {
      const filePath = join(dir.path, `state-${String(i)}.json`);
      new SafeJsonFile({ filePath, schema: z.string(), currentReaderVersion: 1, currentWriterVersion: 1 }).write("seed", 1);
      const [r1, r2] = await Promise.all(
        workers.map((w, idx) => {
          const p = once(w, "message").then((m) => m[0] as { ok: boolean; message?: string });
          w.send({ mode: "json", path: filePath, version: idx + 1 });
          return p;
        }),
      );
      assert.equal(r2.ok, true, `v2 write failed on iter ${String(i)}: ${String(r2.message)}`);
      const final = JSON.parse(readFileSync(filePath, "utf8")) as {
        minReaderVersion: number;
        writerVersion: number;
        data: string;
      };
      assert.equal(final.minReaderVersion, 2, `J2 reversal on iter ${String(i)} (r1=${JSON.stringify(r1)}): ${JSON.stringify(final)}`);
      assert.equal(final.writerVersion, 2);
      assert.equal(final.data, "data2");
    }

    // J3: concurrent initializeDesktopDataLayout creation must not overwrite v2 writerVersion with v1.
    for (let i = 0; i < 30; i += 1) {
      const rootDir = join(dir.path, `layout-${String(i)}`);
      mkdirSync(rootDir);
      const [r1, r2] = await Promise.all(
        workers.map((w, idx) => {
          const p = once(w, "message").then((m) => m[0] as { ok: boolean; message?: string });
          w.send({ mode: "layout", path: rootDir, version: idx + 1 });
          return p;
        }),
      );
      assert.equal(r1.ok, true, `v1 layout failed: ${String(r1.message)}`);
      assert.equal(r2.ok, true, `v2 layout failed: ${String(r2.message)}`);
      const layoutRaw = JSON.parse(readFileSync(join(rootDir, "data-layout.json"), "utf8")) as {
        minReaderVersion: number;
        writerVersion: number;
      };
      assert.ok(layoutRaw.writerVersion === 1 || layoutRaw.writerVersion === 2);
      assert.equal(layoutRaw.minReaderVersion, 1);
    }

    // J3 deterministic check: writeIfMissing never overwrites an existing v2 layout file.
    const detDir = join(dir.path, "layout-det");
    mkdirSync(detDir);
    initializeDesktopDataLayout(detDir, 2, 2);
    initializeDesktopDataLayout(detDir, 1, 1);
    const detRaw = JSON.parse(readFileSync(join(detDir, "data-layout.json"), "utf8")) as { writerVersion: number };
    assert.equal(detRaw.writerVersion, 2);
  } finally {
    for (const w of workers) w.disconnect();
  }
});

it("blocks already-open v1 SQLite connection after v2 upgrade and rejects same-revision draft payload conflicts (V3)", () => {
  using dir = temp();
  const dbPath = join(dir.path, "live-v3.db");
  const oldConn = HardenedSqliteStore.open(dbPath);
  oldConn.saveDraft({ draftId: "d", revision: 1, payloadJson: '"seed"', updatedAtMs: 100 });

  const modUrl = new URL("../dist/index.js", import.meta.url).href;
  const upRes = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { HardenedSqliteStore } from ${JSON.stringify(modUrl)};
        const s = HardenedSqliteStore.open(process.argv[1], { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 });
        s.saveDraft({ draftId: "d", revision: 8, payloadJson: '"new"', updatedAtMs: 800 });
        s.close();
      `,
      dbPath,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  assert.equal(upRes.status, 0, upRes.stderr);

  assert.throws(() => HardenedSqliteStore.open(dbPath), IncompatibleSqliteSchemaError);
  assert.throws(
    () => oldConn.saveDraft({ draftId: "d", revision: 7, payloadJson: '"lower"', updatedAtMs: 700 }),
    IncompatibleSqliteSchemaError,
  );
  assert.throws(() => oldConn.getDraft("d"), IncompatibleSqliteSchemaError);
  assert.throws(
    () => oldConn.saveDraft({ draftId: "d", revision: 8, payloadJson: '"stale"', updatedAtMs: 100 }),
    IncompatibleSqliteSchemaError,
  );
  oldConn.close();

  const v2Conn = HardenedSqliteStore.open(dbPath, { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 });
  try {
    assert.deepEqual(v2Conn.getDraft("d"), {
      draftId: "d",
      revision: 8,
      payloadJson: '"new"',
      updatedAtMs: 800,
    });
    // Same-revision idempotent retry succeeds; conflicting payload at same revision must throw.
    v2Conn.saveDraft({ draftId: "d", revision: 8, payloadJson: '"new"', updatedAtMs: 850 });
    assert.equal(v2Conn.getDraft("d")?.updatedAtMs, 850);
    assert.throws(
      () => v2Conn.saveDraft({ draftId: "d", revision: 8, payloadJson: '"conflicting"', updatedAtMs: 900 }),
      /conflict|revision/i,
    );
    assert.equal(v2Conn.getDraft("d")?.payloadJson, '"new"');
  } finally {
    v2Conn.close();
  }
});

it("serializes corrupt DB quarantine and rebuild across processes so healthy DB is never re-quarantined (Q1)", async () => {
  using dir = temp();
  const modUrl = new URL("../dist/index.js", import.meta.url).href;
  const workerScript = `
    import { HardenedSqliteStore } from ${JSON.stringify(modUrl)};
    const s = HardenedSqliteStore.open(process.argv[1]);
    s.saveDraft({ draftId: process.argv[2], revision: 9, payloadJson: JSON.stringify(process.argv[2]), updatedAtMs: 900 });
    const q = s.openReport.quarantinedFromPath;
    s.close();
    process.stdout.write(JSON.stringify({ quarantined: q !== null }));
  `;
  for (let i = 0; i < 10; i += 1) {
    const runDir = join(dir.path, `q1-${String(i)}`);
    mkdirSync(runDir);
    const dbPath = join(runDir, "account.db");
    const broken = Buffer.alloc(4096, 0x71);
    writeFileSync(dbPath, broken);

    const children = ["w1", "w2"].map((id) =>
      spawn(process.execPath, ["--input-type=module", "-e", workerScript, dbPath, id], {
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
    const results = await Promise.all(
      children.map(async (c) => {
        let out = "";
        let err = "";
        c.stdout.on("data", (d: Buffer) => { out += d.toString(); });
        c.stderr.on("data", (d: Buffer) => { err += d.toString(); });
        const [code] = await once(c, "close");
        assert.equal(code, 0, err);
        return JSON.parse(out) as { quarantined: boolean };
      }),
    );
    const quarantineCount = results.filter((r) => r.quarantined).length;
    assert.equal(quarantineCount, 1, `Expected exactly 1 quarantine on iter ${String(i)}, got ${String(quarantineCount)}`);
    const qDirs = readdirSync(runDir).filter((f) => f.startsWith("quarantine-"));
    assert.equal(qDirs.length, 1);
    assert.equal(readFileSync(join(runDir, qDirs[0]!, "account.db")).equals(broken), true);

    const check = HardenedSqliteStore.open(dbPath);
    try {
      assert.equal(check.openReport.quarantinedFromPath, null);
      assert.equal(check.getDraft("w1")?.payloadJson, '"w1"');
      assert.equal(check.getDraft("w2")?.payloadJson, '"w2"');
    } finally {
      check.close();
    }
  }

  // Q1 external-replacement defense-in-depth: if the corrupt file's (dev, ino) is replaced before quarantine,
  // re-verify and open the healthy replacement instead of quarantining it.
  const extDir = join(dir.path, "q1-ext-replace");
  mkdirSync(extDir);
  const extDb = join(extDir, "account.db");
  writeFileSync(extDb, Buffer.alloc(4096, 0x71));
  const distSqliteUrl = new URL("../dist/storage/sqlite-store.js", import.meta.url).href;
  const extRes = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import assert from "node:assert/strict";
        import { Session } from "node:inspector";
        import { readFileSync, renameSync } from "node:fs";
        import { fileURLToPath } from "node:url";
        import { HardenedSqliteStore } from ${JSON.stringify(modUrl)};
        const url = ${JSON.stringify(distSqliteUrl)};
        const lineNumber = readFileSync(fileURLToPath(url), "utf8").split("\\n").findIndex((s) => s.includes("quarantinedFromPath = quarantineCorruptDb"));
        assert(lineNumber >= 0);
        const s = new Session();
        s.connect();
        let hits = 0;
        s.post("Debugger.enable");
        s.post("Debugger.setBreakpointByUrl", { url, lineNumber });
        s.on("Debugger.paused", () => {
          if (++hits === 1) {
            const replacement = process.argv[1] + ".replacement";
            const fresh = HardenedSqliteStore.open(replacement);
            fresh.saveDraft({ draftId: "d", revision: 9, payloadJson: '"committed"', updatedAtMs: 900 });
            fresh.close();
            renameSync(replacement, process.argv[1]);
          }
          s.post("Debugger.resume");
        });
        const store = HardenedSqliteStore.open(process.argv[1]);
        assert.equal(store.openReport.quarantinedFromPath, null);
        assert.equal(store.getDraft("d")?.payloadJson, '"committed"');
        store.close();
        s.disconnect();
      `,
      extDb,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  assert.equal(extRes.status, 0, extRes.stderr);
  assert.deepEqual(
    readdirSync(extDir).filter((f) => f.startsWith("quarantine-")),
    [],
  );
});

it("avoids sidecar creation on incompatible WAL refusal (R1)", () => {
  using dir = temp();
  const r1Dir = join(dir.path, "r1");
  mkdirSync(r1Dir);
  const r1Db = join(r1Dir, "db");
  HardenedSqliteStore.open(r1Db, { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 }).close();
  const r1Before = readdirSync(r1Dir).sort();
  const r1MainBefore = readFileSync(r1Db);
  assert.throws(() => HardenedSqliteStore.open(r1Db), IncompatibleSqliteSchemaError);
  assert.deepEqual(readdirSync(r1Dir).sort(), r1Before);
  assert.equal(readFileSync(r1Db).equals(r1MainBefore), true);
});

it("recovers from hot rollback journals and still refuses incompatible v2 hot journals untouched (U4, U5)", () => {
  using dir = temp();
  // U4: hot rollback journal in TRUNCATE mode recovers cleanly on first Store.open() without 776.
  const u4Dir = join(dir.path, "u4");
  mkdirSync(u4Dir);
  const u4Db = join(u4Dir, "db");
  const u4Init = HardenedSqliteStore.open(u4Db);
  u4Init.saveDraft({ draftId: "d", revision: 4, payloadJson: '"original"', updatedAtMs: 400 });
  u4Init.close();
  const setTruncate = new DatabaseSync(u4Db);
  setTruncate.exec("PRAGMA journal_mode=TRUNCATE;");
  setTruncate.close();
  const hotRes = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { DatabaseSync } from "node:sqlite";
        const db = new DatabaseSync(process.argv[1]);
        db.exec("PRAGMA journal_mode=TRUNCATE; PRAGMA cache_size=5; BEGIN IMMEDIATE; ALTER TABLE canvas_drafts ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'; UPDATE schema_meta SET value='2'; INSERT INTO canvas_drafts VALUES ('scratch',1,zeroblob(1048576),0,'{}');");
        process.kill(process.pid, "SIGKILL");
      `,
      u4Db,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  assert.equal(hotRes.signal, "SIGKILL", hotRes.stderr);
  assert.equal(existsSync(`${u4Db}-journal`), true);
  assert.ok(readFileSync(`${u4Db}-journal`).length > 0);
  const u4Recovered = HardenedSqliteStore.open(u4Db);
  try {
    assert.equal(u4Recovered.openReport.quarantinedFromPath, null);
    assert.equal(u4Recovered.openReport.minReaderVersion, 1);
    assert.equal(u4Recovered.openReport.writerVersion, 1);
    assert.deepEqual(u4Recovered.getDraft("d"), {
      draftId: "d",
      revision: 4,
      payloadJson: '"original"',
      updatedAtMs: 400,
    });
  } finally {
    u4Recovered.close();
  }

  // U5 incompatible v2 with hot rollback journal: v1 must still refuse without modifying main or journal.
  const u5Dir = join(dir.path, "u5-incompat");
  mkdirSync(u5Dir);
  const u5Db = join(u5Dir, "db");
  const u5Init = HardenedSqliteStore.open(u5Db, { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 });
  u5Init.saveDraft({ draftId: "d", revision: 5, payloadJson: '"v2-orig"', updatedAtMs: 500 });
  u5Init.close();
  const u5SetTrunc = new DatabaseSync(u5Db);
  u5SetTrunc.exec("PRAGMA journal_mode=TRUNCATE;");
  u5SetTrunc.close();
  const u5Hot = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { DatabaseSync } from "node:sqlite";
        const db = new DatabaseSync(process.argv[1]);
        db.exec("PRAGMA journal_mode=TRUNCATE; PRAGMA cache_size=5; BEGIN IMMEDIATE; INSERT INTO canvas_drafts VALUES ('scratch',1,zeroblob(1048576),0,'{}');");
        process.kill(process.pid, "SIGKILL");
      `,
      u5Db,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  assert.equal(u5Hot.signal, "SIGKILL", u5Hot.stderr);
  const u5MainBefore = readFileSync(u5Db);
  const u5JournalBefore = readFileSync(`${u5Db}-journal`);
  assert.throws(() => HardenedSqliteStore.open(u5Db), IncompatibleSqliteSchemaError);
  assert.equal(readFileSync(u5Db).equals(u5MainBefore), true);
  assert.equal(readFileSync(`${u5Db}-journal`).equals(u5JournalBefore), true);
  const u5Reopen = HardenedSqliteStore.open(u5Db, { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 });
  try {
    assert.equal(u5Reopen.getDraft("d")?.payloadJson, '"v2-orig"');
  } finally {
    u5Reopen.close();
  }
});

it("reclaims orphaned probe dirs after SIGKILL and leaves zero probe leftovers on concurrent open/close (R2, R3)", () => {
  using dir = temp();
  // R3: orphaned probe dir from a crashed dead-PID process is reclaimed on next Store.open().
  const r3Dir = join(dir.path, "r3");
  mkdirSync(r3Dir);
  const r3Db = join(r3Dir, "db");
  killWriterWithCommittedWal(r3Db, 2);
  const modUrl = new URL("../dist/index.js", import.meta.url).href;
  const distSqliteUrl = new URL("../dist/storage/sqlite-store.js", import.meta.url).href;
  const orphanRes = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import { Session } from "node:inspector";
        import { readFileSync } from "node:fs";
        import { fileURLToPath } from "node:url";
        import { HardenedSqliteStore } from ${JSON.stringify(modUrl)};
        const url = ${JSON.stringify(distSqliteUrl)};
        const lineNumber = readFileSync(fileURLToPath(url), "utf8").split("\\n").findIndex((s) => s.includes("readAndValidateExistingSchemaMeta(probeDb"));
        if (lineNumber < 0) throw Error("Missing probe breakpoint");
        const s = new Session();
        s.connect();
        s.post("Debugger.enable");
        s.post("Debugger.setBreakpointByUrl", { url, lineNumber });
        s.on("Debugger.paused", () => process.kill(process.pid, "SIGKILL"));
        HardenedSqliteStore.open(process.argv[1], { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 });
      `,
      r3Db,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  assert.equal(orphanRes.signal, "SIGKILL", orphanRes.stderr);
  assert.ok(
    readdirSync(r3Dir).some((f) => f.startsWith(".od-sqlite-probe-")),
    "Expected orphaned probe dir right after SIGKILL",
  );
  const r3Recovered = HardenedSqliteStore.open(r3Db, { readerVersion: 2, writerVersion: 2, minReaderVersion: 2 });
  try {
    assert.equal(r3Recovered.getDraft("draft_wal")?.payloadJson, '{"text":"committed"}');
    r3Recovered.saveDraft({ draftId: "draft_wal", revision: 10, payloadJson: '"after restart"', updatedAtMs: 200 });
  } finally {
    r3Recovered.close();
  }
  assert.deepEqual(
    readdirSync(r3Dir).filter((f) => f.startsWith(".od-sqlite-probe-")),
    [],
    "Orphaned probe directory must be reclaimed on next open",
  );

  // R2 deterministic: -wal disappears right before linkSync (simulating another already-open connection closing);
  // preflight cleans up probe dir, retries cleanly, and leaves zero probe leftovers.
  const r2Dir = join(dir.path, "r2");
  mkdirSync(r2Dir);
  const r2Db = join(r2Dir, "db");
  killWriterWithCommittedWal(r2Db, 1);
  const r2Res = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
        import assert from "node:assert/strict";
        import { Session } from "node:inspector";
        import { readFileSync } from "node:fs";
        import { DatabaseSync } from "node:sqlite";
        import { fileURLToPath } from "node:url";
        import { HardenedSqliteStore } from ${JSON.stringify(modUrl)};
        const url = ${JSON.stringify(distSqliteUrl)};
        const lineNumber = readFileSync(fileURLToPath(url), "utf8").split("\\n").findIndex((s) => s.includes("linkSync(dbPath, targetPath)"));
        assert(lineNumber >= 0);
        const alreadyOpen = new DatabaseSync(process.argv[1]);
        const s = new Session();
        s.connect();
        let hits = 0;
        s.post("Debugger.enable");
        s.post("Debugger.setBreakpointByUrl", { url, lineNumber });
        s.on("Debugger.paused", () => {
          if (++hits === 1) {
            alreadyOpen.prepare("PRAGMA wal_checkpoint(TRUNCATE);").get();
            alreadyOpen.close();
          }
          s.post("Debugger.resume");
        });
        const store = HardenedSqliteStore.open(process.argv[1]);
        assert.equal(store.getDraft("draft_wal")?.payloadJson, '{"text":"committed"}');
        store.close();
        s.disconnect();
      `,
      r2Db,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
  assert.equal(r2Res.status, 0, r2Res.stderr);
  assert.deepEqual(
    readdirSync(r2Dir).filter((f) => f.startsWith(".od-sqlite-probe-") || f.startsWith("od-sqlite-probe-")),
    [],
    "Zero probe leftovers after concurrent WAL removal",
  );
});

it("prevents concurrent cross-account outbox field mixing on first insert (O1)", async () => {
  using dir = temp();
  const modUrl = new URL("../dist/index.js", import.meta.url).href;
  const workerScript = `
    import { HardenedSqliteStore } from ${JSON.stringify(modUrl)};
    process.once("disconnect", () => process.exit(0));
    process.on("message", ({ dbPath, idx }) => {
      const s = HardenedSqliteStore.open(dbPath);
      try {
        s.upsertOutbox({
          outboxId: "job",
          accountId: "account" + idx,
          phase: "EXECUTING",
          jobState: "RUNNING",
          uploadId: null,
          bindRequestId: "req" + idx,
          expectedRevision: "rev" + idx,
          localArtifactRetained: true,
          rowVersion: 1,
        }, 0);
        process.send({ ok: true });
      } catch (err) {
        process.send({ ok: false, message: String(err) });
      } finally {
        s.close();
      }
    });
    process.send("ready");
  `;
  const workers = [1, 2].map(() =>
    spawn(process.execPath, ["--input-type=module", "-e", workerScript], {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    }),
  );
  try {
    await Promise.all(workers.map((w) => once(w, "message")));
    for (let i = 0; i < 30; i += 1) {
      const dbPath = join(dir.path, `outbox-${String(i)}.db`);
      HardenedSqliteStore.open(dbPath).close();
      const [r1, r2] = await Promise.all(
        workers.map((w, idx) => {
          const p = once(w, "message").then((m) => m[0] as { ok: boolean; message?: string });
          w.send({ dbPath, idx: idx + 1 });
          return p;
        }),
      );
      assert.equal([r1.ok, r2.ok].filter(Boolean).length, 1, `Expected exactly 1 winner on iter ${String(i)}: ${JSON.stringify([r1, r2])}`);
      const loser = r1.ok ? r2 : r1;
      assert.match(loser.message ?? "", /account mismatch/i);
      const check = HardenedSqliteStore.open(dbPath);
      try {
        const row = check.getOutbox("job");
        assert.ok(row !== null);
        const winnerNum = row.accountId === "account1" ? "1" : "2";
        assert.equal(row.bindRequestId, `req${winnerNum}`, `Mixed outbox row: ${JSON.stringify(row)}`);
        assert.equal(row.expectedRevision, `rev${winnerNum}`, `Mixed outbox row: ${JSON.stringify(row)}`);
      } finally {
        check.close();
      }
    }
  } finally {
    for (const w of workers) w.disconnect();
  }
});

it("preserves unknown contents and links in orphaned SQLite probes", async () => {
  using dir = temp();
  const { createHash } = await import("node:crypto");
  const db = join(dir.path, "db");
  const tag = createHash("sha256").update(db).digest("hex").slice(0, 12);
  const dead = spawnSync(process.execPath, ["-e", "process.exit(0)"]);
  assert.equal(dead.status, 0);
  const prefix = join(dir.path, ".od-sqlite-probe-" + tag + "-" + dead.pid + "-");
  const mixed = prefix + "23456789", linked = prefix + "34567890";
  // A matching name with no receipt is not evidence. Leave an actual
  // four-file stage behind in a child and keep the original cleanup oracle.
  const url = new URL("../dist/storage/staging.js", import.meta.url).href;
  const orphan = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { createPrivateStage, fileId } from ${JSON.stringify(url)};
    import { lstatSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    const stage = createPrivateStage(process.argv[1]);
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      const name = "db" + suffix;
      const path = join(stage.dir, name);
      writeFileSync(path, "", { flag: "wx" });
      stage.add(name, fileId(lstatSync(path, { bigint: true })));
    }
    stage.seal();
    console.log(stage.dir);
  `, prefix], { encoding: "utf8", timeout: 10000 });
  assert.equal(orphan.status, 0, orphan.stderr);
  const known = orphan.stdout.trim();
  assert.ok(existsSync(known));
  mkdirSync(mixed);
  writeFileSync(join(mixed, "db"), "keep");
  mkdirSync(join(mixed, "other"));
  writeFileSync(join(mixed, "other", "notes"), "notes");
  symlinkSync(mixed, linked, "junction");
  HardenedSqliteStore.open(db).close();
  assert.ok(!existsSync(known));
  assert.equal(readFileSync(join(mixed, "other", "notes"), "utf8"), "notes");
  assert.equal(readFileSync(join(linked, "db"), "utf8"), "keep");
});

it("preserves an existing empty database before initializing its replacement", () => {
  using dir = temp();
  const path = join(dir.path, "shell-state.sqlite");
  writeFileSync(path, "");
  const store = HardenedSqliteStore.open(path);
  try {
    const backup = store.openReport.quarantinedFromPath;
    assert.ok(backup);
    assert.equal(readFileSync(backup).length, 0);
    assert.ok(readFileSync(path).length > 0);
  } finally { store.close(); }
});

for (const length of [213, 357]) it("reopens drafts at a " + length + "-character path including SQLite sidecars", () => {
  using root = temp();
  const base = join(root.path, "中文 #100% &vfs=none");
  const pad = length - resolveAccountDbPath(join(base, "a", "b"), "A").length;
  const data = join(base, "a".repeat(1 + Math.floor(pad / 2)), "b".repeat(1 + Math.ceil(pad / 2)));
  const path = resolveAccountDbPath(data, "A");
  assert.equal(path.length, length);
  const { manifest } = initializeDesktopDataLayout(data);
  const first = HardenedSqliteStore.open(path);
  try { first.saveDraft({ draftId: "d", revision: 1, payloadJson: '"保存"', updatedAtMs: 7 }); }
  finally { first.close(); }
  assert.equal(readFileSync(path).subarray(0, 15).toString(), "SQLite format 3");
  assert.deepEqual(initializeDesktopDataLayout(data).manifest, manifest);
  const second = HardenedSqliteStore.open(path);
  try { assert.equal(second.getDraft("d")?.payloadJson, '"保存"'); }
  finally { second.close(); }
  assert.equal(readdirSync(dirname(path)).some(name => name.startsWith(".od-sqlite-probe-")), false);
});
