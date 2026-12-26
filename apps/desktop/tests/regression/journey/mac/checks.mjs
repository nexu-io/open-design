import { createHash } from "node:crypto";
import assert from "node:assert/strict";

export function checkIdentity(id) {
  assert.equal(id, "io.open-design.desktop.next.test");
}

export function checkProjects(projectId, first, second) {
  assert.equal(projectId(first), "one");
  assert.equal(projectId(second), "two");
}

export function checkProfile(data, previous) {
  assert.match(data.guest, /^[a-f0-9-]{36}$/);
  assert.equal(data.active, null);
  assert.equal(data.owner, null);
  if (previous !== undefined) assert.equal(data.guest, previous);
  return data.guest;
}

export function checkDigest(bytes, expected) {
  assert.match(expected, /^[0-9a-f]{64}$/i);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), expected.toLowerCase());
}
