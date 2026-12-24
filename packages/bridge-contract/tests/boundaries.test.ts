import assert from "node:assert/strict";
import { it } from "node:test";
import { containsBinaryPayload, PrivilegedDocumentRuleSchema, CanonicalErrorSchema, createCanonicalError, JobRecordSchema } from "@open-design/bridge-contract";

it("limits the control plane to finite bounded JSON trees", () => {
  const loop: unknown[] = []; loop.push(loop);
  let deep: Record<string, unknown> = { ok: true };
  for (let i = 0; i < 80; i += 1) deep = { next: deep };
  for (const data of [new SharedArrayBuffer(1), new Blob(), new Map([["x",new Uint8Array()]]), new Set([new Uint8Array()]), loop, deep]) {
    assert.equal(containsBinaryPayload({data}), true);
  }
  assert.equal(containsBinaryPayload({ok: true, optional: undefined}), false);
  const point = {x: 32, y: 48};
  assert.equal(containsBinaryPayload(structuredClone({start: point, end: point})), false);
  let diamond: unknown = {leaf: 1};
  for (let i = 0; i < 20; i += 1) diamond = [diamond, diamond];
  assert.equal(containsBinaryPayload(diamond), true);
});
it("requires a canonical HTTPS origin and a dedicated host", () => {
  for (const origin of ["https://a.test/", "https://a.test/path", "https://a.test?q", "https://user@a.test"]) {
    assert.equal(PrivilegedDocumentRuleSchema.safeParse({origin,pathPrefix:"/",excludedPathPrefixes:[]}).success,false);
  }
});
it("rejects retryability drift, invalid job IDs and misplaced resolution metadata", () => {
  assert.equal(CanonicalErrorSchema.safeParse({...createCanonicalError("FORBIDDEN","incident1"),retryable:true}).success,false);
  const job = {jobId:"job",kind:"test",idempotencyKey:"abcdefgh",state:"SUCCEEDED",seq:1};
  assert.ok(JobRecordSchema.safeParse(job).success);
  for (const patch of [{jobId:"bad\n"}, {kind:"x".repeat(1024)}, {progress:0.1}, {resolution:{reason:"revision_conflict",localArtifactRetained:true,retentionExpiresAtMs:10}}]) {
    assert.equal(JobRecordSchema.safeParse({...job,...patch}).success,false);
  }
});
