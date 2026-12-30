import assert from "node:assert/strict";
import { test } from "node:test";
import { chatHeaders } from "../../../../../shared/chat-submission.ts";
import { mount, signedIn } from "../account/fixture.mjs";
import { getPrivateAccountLeaveEpoch, getPrivateSwrIdentity, installCache } from "../storage/swrCache.ts";
import * as handoff from "./handoff.ts";

const message = { prompt: "Build a game", autoSend: true };

for (const [change, next] of [
  ["workspace switch", signedIn("second")],
  ["user switch", { ...signedIn(), user: { id: "other" } }],
  ["sign-out", { state: "signed-out" }],
]) {
  test(change + " retires queued and consumed handoffs even after returning", async t => {
    const { host, account, state } = await mount(t, signedIn());
    installCache(account, host.signal);
    const click = account.captureChatSubmission();
    handoff.queueSuperAgentHandoff(message);
    const entry = handoff.consumeSuperAgentHandoffEntry();
    const { submission } = entry.payload;
    handoff.holdSuperAgentHandoff(entry);
    state.change(next);
    assert.equal(handoff.consumeSuperAgentHandoffEntry(), null);
    assert.equal(handoff.ownsHandoff(entry), false);
    state.change(signedIn());
    assert.equal(handoff.ownsHandoff(entry), false);
    assert.equal(submission.canDispatch(submission), false);
    handoff.holdSuperAgentHandoff(entry);
    assert.equal(handoff.consumeSuperAgentHandoffEntry(), null);
    handoff.queueSuperAgentHandoff({ ...message, submission: click });
    assert.equal(handoff.consumeSuperAgentHandoffEntry(), null);
  });
}

test("same-owner refresh preserves the click, including on a user-only host", async t => {
  for (const initial of [signedIn(), { state: "signed-in", user: { id: "user" } }]) {
    const { host, account, state, abort } = await mount(t, initial);
    installCache(account, host.signal);
    handoff.queueSuperAgentHandoff(message);
    await account.refresh(true);
    state.change({ ...initial, user: { id: "user", name: "Changed" } });
    const entry = handoff.consumeSuperAgentHandoffEntry();
    assert.equal(entry.ownerEpoch, getPrivateAccountLeaveEpoch());
    assert.equal(entry.initialIdentity, getPrivateSwrIdentity());
    assert.equal(handoff.ownsHandoff(entry), true);
    const { submission } = entry.payload;
    assert.equal(submission.canDispatch(submission), true);
    assert.equal((await chatHeaders(submission))["x-studio-draft-state"], initial.workspace ? "owned" : "user-only");
    state.change({ ...initial, user: { id: "other" } });
    assert.equal(handoff.ownsHandoff(entry), false);
    abort();
    assert.equal(submission.canDispatch(submission), false);
  }
});

test("the first account after a click binds the pending handoff once", async t => {
  const { host, account, state } = await mount(t, { state: "unavailable" });
  installCache(account, host.signal);
  handoff.queueSuperAgentHandoff(message);
  const pending = handoff.consumeSuperAgentHandoffEntry();
  assert.equal(handoff.ownsHandoff(pending), true);
  assert.equal(pending.payload.submission.canDispatch(pending.payload.submission), false);
  handoff.holdSuperAgentHandoff(pending);
  state.change(signedIn());
  const entry = handoff.consumeSuperAgentHandoffEntry();
  assert.ok(entry);
  assert.equal(entry.initialIdentity, null);
  assert.equal(handoff.ownsHandoff(entry), true);
  const { submission } = entry.payload;
  assert.deepEqual(submission.binding.owner, { user: "user", workspace: "first" });
  assert.equal(submission.canDispatch(submission), true);
  state.change(signedIn("second"));
  assert.equal(submission.canDispatch(submission), false);
});
