import assert from "node:assert/strict";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Window } from "happy-dom";
import { act } from "react";
import { productApiPrefix } from "@opendesignai/contracts";
import { createFakeHost } from "@opendesignai/contracts/testing";
import manifest from "@opendesignai/game/open-design.json" with { type: "json" };
import pkg from "../../../package.json" with { type: "json" };
import { serveRelease } from "../../../fixtures/release.mjs";

// The API prefix is fixed for the lifetime of a document, so this file mounts the built package
// with a host prefix in its own process, away from the default mounts in package.test.mjs.
const entry = pkg.name + manifest.od.app.mount.expose.slice(1);
const release = await serveRelease();
after(() => release.close());
const apiPrefix = "/studio/_api/game";
const basePath = "/studio/game";

function browser(t, path) {
  const window = new Window({ url: release.origin + path });
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const keys = ["MutationObserver", "ResizeObserver", "IntersectionObserver", "HTMLElement", "HTMLInputElement",
    "Element", "Node", "location", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "matchMedia"];
  const added = keys.filter((key) => !(key in globalThis));
  for (const key of added) globalThis[key] = window[key];
  t.after(async () => {
    await window.close();
    for (const key of added) delete globalThis[key];
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  return window;
}

async function mountOnce(t, path, extra) {
  const window = browser(t, basePath + path);
  const element = window.document.body.appendChild(window.document.createElement("div"));
  const host = createFakeHost({ product: manifest.name, basePath, state: { account: { state: "signed-out" } } });
  const context = { ...host.context(), ...extra };
  const { mount } = await import(entry);
  const start = release.requests.length;
  let handle;
  await act(async () => { handle = await mount(element, context); });
  try {
    await act(async () => { await delay(100); });
  } finally {
    await act(async () => handle.unmount());
  }
  return release.requests.slice(start).map((url) => url.pathname);
}

test("the packaged mount sends every gateway request through the host API prefix", async (t) => {
  for (const [path, card] of [["/?templatePublicationId=release&game=trial", true], ["/play/trial", true], ["/", false]]) {
    await t.test(path, async (t) => {
      const paths = await mountOnce(t, path, { apiPrefix });
      assert.ok(paths.length, "expected gateway requests");
      if (card) assert.ok(paths.includes(apiPrefix + "/games/trial/card"), paths.join(", "));
      for (const requested of paths) assert.ok(requested.startsWith(apiPrefix + "/"), requested);
    });
  }
});

test("a later mount cannot drop or replace the document API prefix", async (t) => {
  const { mount } = await import(entry);
  const window = browser(t, basePath + "/");
  const element = window.document.body.appendChild(window.document.createElement("div"));
  for (const extra of [{}, { apiPrefix: "/other/_api/game" }]) {
    const host = createFakeHost({ product: manifest.name, basePath, state: { account: { state: "signed-out" } } });
    await assert.rejects(mount(element, { ...host.context(), ...extra }), /cannot change/);
    assert.equal(host.activeSubscriptions(), 0);
    assert.equal(element.childElementCount, 0);
  }
  assert.ok(!release.requests.some((url) => url.pathname.startsWith(productApiPrefix(manifest.name) + "/")));
});
