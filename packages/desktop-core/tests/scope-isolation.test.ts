import assert from "node:assert/strict";
import { it } from "node:test";
import { DisposableScope, HANDLE_OPS, ScopedHandleTable } from "@open-design/desktop-core";

const binding = { accountId: "a", workspaceId: "ws", origin: "https://apps.open-design.ai", docGeneration: 1 };
const params = { ...binding, opsMask: HANDLE_OPS.READ, ttlMs: 20, monotonicNowMs: 1,
  exportable: false, meta: null };

it("revokes the entire tree even when child and parent cleanups throw", () => {
  const parent = new DisposableScope("account", "a");
  const child = parent.createChild("view", "view");
  const sibling = parent.createChild("window", "window");
  const table = new ScopedHandleTable();
  const handles = [parent, child, sibling].map((scope) => table.issue({ ...params, scope }));
  const calls: string[] = [];
  const accessible: boolean[] = [];
  for (const scope of [parent, child]) {
    scope.addCleanup(() => {
      calls.push(scope.id);
      accessible.push(table.resolve(handles[0].handleId, binding, HANDLE_OPS.READ, 2).ok);
      throw new Error("cleanup failed");
    });
  }
  assert.throws(() => parent.dispose(), AggregateError);
  assert.equal(table.size, 0);
  assert.deepEqual(calls, ["view", "a"]);
  assert.deepEqual(accessible, [false, false]);
  for (const scope of [parent, child, sibling]) assert.equal(scope.signal.aborted, true);
  for (const handle of handles) assert.equal(table.resolve(handle.handleId, binding, HANDLE_OPS.READ, 2).ok, false);
  parent.dispose();
});

it("detaches cleanup registrations after manual revocation and expiry", () => {
  const scope = new DisposableScope("view", "v");
  const table = new ScopedHandleTable();
  let registrations = 0;
  const add = scope.addCleanup.bind(scope);
  scope.addCleanup = (cleanup) => {
    registrations++;
    const remove = add(cleanup);
    return () => { registrations--; remove(); };
  };
  for (let i = 0; i < 1000; i++) {
    const { handleId } = table.issue({ ...params, scope });
    assert.equal(table.revoke(handleId), true);
    assert.equal(table.revoke(handleId), false);
  }
  assert.equal(registrations, 0);
  const handle = table.issue({ ...params, scope });
  assert.deepEqual(table.resolve(handle.handleId, binding, HANDLE_OPS.READ, 21), { ok: false, reason: "expired" });
  assert.equal(registrations, 0);
});

it("rejects invalid clocks, TTLs and flags and bounds live handles per table", () => {
  const scope = new DisposableScope("view", "v");
  const table = new ScopedHandleTable();
  for (const bad of [NaN, Infinity, -1, 0]) {
    assert.throws(() => table.issue({ ...params, scope, ttlMs: bad }));
    assert.throws(() => table.issue({ ...params, scope, monotonicNowMs: bad }));
  }
  for (const opsMask of [NaN, 0, -1, 16, 1.5, 2 ** 32 + 1]) {
    assert.throws(() => table.issue({ ...params, scope, opsMask }));
  }
  const h = table.issue({ ...params, scope, opsMask: HANDLE_OPS.READ | HANDLE_OPS.DRAG_OUT });
  for (const op of [0, 5, 16, 2 ** 32 + 1]) assert.equal(table.resolve(h.handleId, binding, op, 2).ok, false);
  assert.equal(table.resolve(h.handleId, binding, HANDLE_OPS.READ, NaN).ok, false);
  const full = new ScopedHandleTable();
  for (let i = 0; i < 1024; i++) full.issue({ ...params, scope });
  assert.throws(() => full.issue({ ...params, scope }), /capacity/);
  full.issue({ ...params, scope, monotonicNowMs: 22 });
  assert.equal(full.size, 1);
});
