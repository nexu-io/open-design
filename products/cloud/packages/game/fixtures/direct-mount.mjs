import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { act } from "react";
import { createFakeHost } from "@opendesignai/contracts/testing";
import manifest from "../open-design.json" with { type: "json" };
import { serveRelease } from "./release.mjs";

export function gameWindow(t, path, origin) {
  const window = new Window({ url: origin + path });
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

export function checkDirectMount(entry, existingRelease) {
  test("mounts the full Game workspace without a handoff", async t => {
    const release = existingRelease ?? await serveRelease(new URL("./", entry));
    if (!existingRelease) t.after(() => release.close());
    const { document } = gameWindow(t, "/studios/game?tab=1", release.origin);
    const element = document.body.appendChild(document.createElement("div"));
    const host = createFakeHost({ product: manifest.name, state: { account: { state: "signed-out" } } });
    const { mount } = await import(entry);
    let handle;
    await act(async () => { handle = await mount(element, host.context()); });
    try {
      assert.ok(element.querySelector(".om-sa-composer [contenteditable=true]"));
      assert.ok(!release.requests.some(url => url.pathname.endsWith("/flows/terminal")));
    } finally {
      await act(async () => handle.unmount());
    }
  });
}
