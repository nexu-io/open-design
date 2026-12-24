import assert from "node:assert/strict";
import { it } from "node:test";
import { mkdtempDisposableSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { DisposableScope, HANDLE_OPS } from "@open-design/desktop-core";
import { SafeJsonFile, HardenedSqliteStore, loadLegacyHandoffContract, resolveSafeFilePath, issueScopedFileHandle,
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
    const base = {outboxId:"ob_1",accountId:"acc_1",phase:"EXECUTING" as const,jobState:"RUNNING" as const,
      uploadId:null,bindRequestId:"req_1",expectedRevision:"rev_1",localArtifactRetained:true};
    store.upsertOutbox(base, 100);
    store.upsertOutbox({...base,bindRequestId:"req_2",expectedRevision:"rev_2"}, 200);
    assert.equal(store.getOutbox("ob_1")?.bindRequestId, "req_2");
    assert.throws(()=>store.upsertOutbox({...base,accountId:"acc_2",bindRequestId:"req_3"}, 300), /cross-account/i);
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
  for (const raw of ["od://studio/open?action=switch-account","od://studio/open#reset-profile"]) {
    const result = parseExternalDeepLink(raw,["od"]);
    assert.ok(result.ok && result.disposition === "confirm-ui");
  }
  const flags = ["--proxy-server=x","--ignore-certificate-errors","--user-data-dir=x"];
  assert.deepEqual(sanitizeProcessArgv(flags,["od"]).rejectedFlags,flags);
  assert.doesNotMatch(redactSensitiveText(String.raw`c:\users\Alice Smith\docs\secret.od`),/secret|smith|alice/i);
  const deepErr = new Error("top", { cause: new Error("mid /Users/bob/secret.txt", { cause: new Error("Bearer tok123456") }) });
  const redacted = redactError(deepErr);
  assert.doesNotMatch(redacted.cause ?? "", /bob|secret\.txt|tok123456/i);
  assert.match(redacted.cause ?? "", /REDACTED_POSIX_PATH/);
  assert.match(redacted.cause ?? "", /REDACTED_TOKEN/);
});
