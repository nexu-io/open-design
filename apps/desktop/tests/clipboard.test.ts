import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { it } from "node:test";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "electron") return {
      url: "data:text/javascript,export const app = {}, net = {}, BrowserWindow = {}, session = {}, shell = {}, dialog = {};",
      shortCircuit: true,
    };
    return next(name, context);
  },
});
const { installStudioPermissions, studio } = await import("../dist/studio.js");
hooks.deregister();

it("scopes both clipboard callbacks to the current Studio document and window", () => {
  let check, request, current = studio, destroyed = false;
  const session = {
    setPermissionCheckHandler(fn) { check = fn; },
    setPermissionRequestHandler(fn) { request = fn; },
  };
  const view = { session, getURL: () => current, isDestroyed: () => destroyed };
  installStudioPermissions(view);
  const write = "clipboard-sanitized-write";
  const origin = new URL(studio).origin;
  const main = { isMainFrame: true, requestingUrl: studio + "agent" };
  function expect(allowed, contents = view, permission = write, details = main) {
    assert.equal(check(contents, permission, origin, details), allowed);
    const replies = [];
    request(contents, permission, result => replies.push(result), details);
    assert.deepEqual(replies, [allowed]);
  }
  expect(true);
  assert.equal(check(view, write, origin + "/", main), true);
  expect(false, { ...view });
  expect(false, null);
  expect(false, view, write, { ...main, isMainFrame: false });
  expect(false, view, write, { isMainFrame: true });
  assert.equal(check(view, write, "https://other.test", main), false);
  for (const permission of ["clipboard-read", "deprecated-sync-clipboard-read", "media", "geolocation", "notifications"]) {
    expect(false, view, permission);
  }
  for (const url of ["data:text/html,offline", "https://other.test/studio/", "https://apps.open-design.ai/studio/",
    origin + "/pricing", studio + "auth/login", studio + "%61uth/login", studio + "a%2fb"]) {
    expect(false, view, write, { ...main, requestingUrl: url });
    current = url;
    expect(false);
    current = studio;
  }
  destroyed = true;
  expect(false);
});

it("admits both attached Studio views in one partition without granting arbitrary siblings", () => {
  let check;
  const session = {
    setPermissionCheckHandler(handler) { check = handler; },
    setPermissionRequestHandler() {},
  };
  const first = { session, getURL: () => studio, isDestroyed: () => false };
  const second = { ...first };
  installStudioPermissions(first);
  installStudioPermissions(second);
  const allowed = view => check(view, "clipboard-sanitized-write", new URL(studio).origin,
    { isMainFrame: true, requestingUrl: studio });
  assert.ok(allowed(first) && allowed(second));
  assert.equal(allowed({ ...second }), false);
  first.isDestroyed = () => true;
  assert.equal(allowed(first), false);
  assert.equal(allowed(second), true);
});
