import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { it } from "node:test";
import { existsSync, mkdtempDisposableSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { DisposableScope, HANDLE_OPS } from "@open-design/desktop-core";
import { SafeJsonFile, HardenedSqliteStore, IncompatibleSqliteSchemaError, loadLegacyHandoffContract, resolveSafeFilePath, issueScopedFileHandle,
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
    const base = {outboxId:"ob_1",rowVersion:1,accountId:"acc_1",phase:"EXECUTING" as const,jobState:"RUNNING" as const,
      uploadId:null,bindRequestId:"req_1",expectedRevision:"rev_1",localArtifactRetained:true};
    store.upsertOutbox(base, 0, 100);
    assert.throws(() => store.upsertOutbox({...base,rowVersion:2,bindRequestId:"req_2",expectedRevision:"rev_2"}, 1, 150), /Unexpected bind request/);
    store.upsertOutbox({...base,rowVersion:2,phase:"VERIFIED_ON_DISK"}, 1, 160);
    const uploaded = {...base, uploadId:"upload_1"};
    store.upsertOutbox({...uploaded,rowVersion:3,phase:"UPLOADING"}, 2, 170);
    store.upsertOutbox({...uploaded,rowVersion:4,phase:"FINALIZING"}, 3, 180);
    store.upsertOutbox({...uploaded,rowVersion:5,phase:"BINDING"}, 4, 190);
    store.upsertOutbox({...uploaded,rowVersion:6,phase:"NEEDS_RESOLUTION"}, 5, 195);
    store.upsertOutbox({...uploaded,rowVersion:7,phase:"BINDING",bindRequestId:"req_2",expectedRevision:"rev_2"}, 6, 200);
    assert.equal(store.getOutbox("ob_1")?.bindRequestId, "req_2");
    assert.throws(()=>store.upsertOutbox({...base,rowVersion:8,accountId:"acc_2",bindRequestId:"req_3"}, 7, 300), /Outbox account mismatch/);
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
  const inspect = new DatabaseSync(c3Path);
  const rootPage = Number((inspect.prepare("SELECT rootpage FROM sqlite_schema WHERE name='telemetry_outbox'").get() as { rootpage?: number })?.rootpage);
  const pageSize = Number((inspect.prepare("PRAGMA page_size").get() as { page_size?: number })?.page_size);
  inspect.close();
  killWriterWithCommittedWal(c3Path, 1);
  const mainBytes = readFileSync(c3Path);
  mainBytes[(rootPage - 1) * pageSize] = 0;
  writeFileSync(c3Path, mainBytes);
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
