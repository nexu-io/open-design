import assert from "node:assert/strict";
import { test } from "node:test";
import { chatHeaders } from "../../../../../shared/chat-submission.ts";
import { mount, settle, signedIn } from "../account/fixture.mjs";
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

function deliversOnce() {
  handoff.queueSuperAgentHandoff(message);
  const entry = handoff.consumeSuperAgentHandoffEntry();
  assert.ok(entry);
  const { submission } = entry.payload;
  assert.equal(handoff.ownsHandoff(entry), true);
  assert.equal(submission.canDispatch(submission), true);
  assert.equal(handoff.consumeSuperAgentHandoffEntry(), null);
  return entry;
}

function staysRetired(entry) {
  const { submission } = entry.payload;
  assert.equal(handoff.ownsHandoff(entry), false);
  assert.equal(submission.canDispatch(submission), false);
  handoff.holdSuperAgentHandoff(entry);
  assert.equal(handoff.consumeSuperAgentHandoffEntry(), null);
}

test("fresh handoffs work each time the same account recovers from a failed read", async t => {
  const { host, account, state } = await mount(t, signedIn());
  installCache(account, host.signal);
  const retired = [deliversOnce()];
  for (let failures = 0; failures < 2; failures++) {
    state.account = { state: "unavailable" };
    await account.refresh();
    await account.refresh();
    assert.equal(account.read().state, "unavailable");
    const click = account.captureChatSubmission();
    retired.forEach(staysRetired);
    state.account = signedIn();
    await account.refresh();
    retired.forEach(staysRetired);
    assert.equal(account.ownsChatSubmission(click), true);
    retired.push(deliversOnce());
  }
});

test("another account never adopts a click made while the account was unavailable", async t => {
  const { host, account, state } = await mount(t, signedIn());
  installCache(account, host.signal);
  state.change({ state: "unavailable" });
  const click = account.captureChatSubmission();
  state.change({ ...signedIn(), user: { id: "other" } });
  assert.equal(account.ownsChatSubmission(click), false);
  deliversOnce();
});

test("a cancelled sign-in that still finds an account retires the guest click and accepts a fresh one", async t => {
  const { promise, resolve } = Promise.withResolvers();
  const { host, account, state } = await mount(t, undefined, { chrome: { requestSignIn: () => promise } });
  installCache(account, host.signal);
  handoff.queueSuperAgentHandoff(message);
  const guest = handoff.consumeSuperAgentHandoffEntry();
  const login = assert.rejects(account.login({ hookId: "header_signin" }), { name: "AbortError" });
  await settle();
  state.change(signedIn());
  await account.cancel();
  resolve({ ok: true, data: { started: true } });
  await login;
  assert.equal(account.read().state, "signed-in");
  staysRetired(guest);
  deliversOnce();
});

test("unchanged guest reads keep a pending handoff until the first sign-in", async t => {
  const { host, account, state } = await mount(t);
  installCache(account, host.signal);
  handoff.queueSuperAgentHandoff(message);
  await account.refresh();
  await account.refresh();
  state.change({ state: "signed-out" });
  state.change(signedIn());
  const entry = handoff.consumeSuperAgentHandoffEntry();
  assert.ok(entry);
  assert.equal(entry.payload.submission.canDispatch(entry.payload.submission), true);
  state.change({ state: "signed-out" });
  staysRetired(entry);
  handoff.queueSuperAgentHandoff(message);
  await account.refresh();
  assert.ok(handoff.consumeSuperAgentHandoffEntry());
});
