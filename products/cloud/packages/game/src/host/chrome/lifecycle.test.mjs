import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { test } from "node:test";
import { Window } from "happy-dom";
import { act, Component, createElement as h, createRef, Suspense, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { bindGameHost } from "../binding.ts";
import { lazyWithChunkReload, preloadableLazyWithChunkReload, resetFailedImport } from "./chunks.ts";
import { peekRepositoryStars, readRepositoryStars, useSkillPreview } from "./media.ts";
import repository from "./repository.json" with { type: "json" };

function bind(t, request) {
  const controller = new AbortController();
  bindGameHost({ signal: controller.signal, api: { request } });
  t.after(() => controller.abort());
  return controller;
}

test("star reads deduplicate, cancel on unmount and retry independently on remount", async (t) => {
  let signal;
  const request = t.mock.fn((_url, options) => {
    signal = options.signal;
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  });
  const controller = bind(t, request);
  const first = readRepositoryStars();
  assert.equal(first, readRepositoryStars());
  assert.equal(request.mock.callCount(), 1);
  controller.abort();
  assert.equal(signal.aborted, true);
  assert.equal(await first, repository.snapshot);
  const next = t.mock.fn(async () => Response.json({ stargazers_count: 77 }));
  bind(t, next);
  assert.equal(peekRepositoryStars(), null);
  assert.equal(await readRepositoryStars(), 77);
  assert.equal(await readRepositoryStars(), 77);
  assert.equal(next.mock.callCount(), 1);
  assert.equal(peekRepositoryStars(), 77);
  assert.equal(next.mock.calls[0].arguments[0], "https://api.github.com/repos/nexu-io/open-design");
  assert.equal(next.mock.calls[0].arguments[1].headers.Accept, "application/vnd.github+json");
});

test("failed star lookups back off for a minute and preserve the last successful count", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 100 });
  const request = t.mock.fn(async () => new Response(null, { status: 503 }));
  bind(t, request);
  assert.equal(await readRepositoryStars(), repository.snapshot);
  t.mock.timers.tick(59999);
  assert.equal(await readRepositoryStars(), repository.snapshot);
  assert.equal(request.mock.callCount(), 1);
  request.mock.mockImplementationOnce(async () => Response.json({ stargazers_count: 12 }));
  t.mock.timers.tick(1);
  assert.equal(await readRepositoryStars(), 12);
  t.mock.timers.tick(300000);
  assert.equal(await readRepositoryStars(), 12);
  assert.equal(request.mock.callCount(), 3);
});

function renderRoot(t) {
  const window = new Window();
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const container = window.document.body.appendChild(window.document.createElement("div"));
  const root = createRoot(container, { onCaughtError() {} });
  t.after(async () => {
    await act(async () => root.unmount());
    await window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  return { container, render: (element) => act(async () => root.render(element)) };
}

class Recovery extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { resetFailedImport(error); }
  render() { return this.state.failed ? "Retry" : this.props.children; }
}

for (const factory of [lazyWithChunkReload, preloadableLazyWithChunkReload]) {
  test(factory.name + " lets the route retry a failed view without reloading the document", async (t) => {
    bind(t);
    const { container, render } = renderRoot(t);
    const load = t.mock.fn(async () => ({ default: ({ value }) => value }));
    load.mock.mockImplementationOnce(async () => { throw new Error("chunk unavailable"); });
    const View = factory(load);
    const show = (key) => render(h(Recovery, { key }, h(Suspense, { fallback: "Loading" }, h(View, { value: "Ready" }))));
    await show("first");
    assert.equal(container.textContent, "Retry");
    assert.equal(load.mock.callCount(), 1);
    await show("retry");
    assert.equal(container.textContent, "Ready");
    assert.equal(load.mock.callCount(), 2);
  });
}

test("preloading shares one request and renders synchronously once resolved", async (t) => {
  bind(t);
  const load = t.mock.fn(async () => ({ default: () => "Ready" }));
  const View = preloadableLazyWithChunkReload(load);
  await Promise.all([View.preload(), View.preload()]);
  assert.equal(renderToString(h(View)), "Ready");
  assert.equal(load.mock.callCount(), 1);
});

test("a preview releases the generated video URL on unmount", async (t) => {
  bind(t, async () => new Response("clip"));
  const { container, render } = renderRoot(t);
  const url = "https://raw.githubusercontent.com/nexu-io/openmotion/" + "a".repeat(40) + "/studio/src/motion/skill-covers/a.mp4";
  function Preview() {
    return useSkillPreview(url, true) ?? null;
  }
  await render(h(Preview));
  const href = container.textContent;
  assert.equal(resolveObjectURL(href)?.type, "video/mp4");
  await render(null);
  assert.equal(resolveObjectURL(href), undefined);
});

test("toasts reuse the mount stack and appear inside the active guest dialog", async (t) => {
  const dir = mkdtempSync(join(import.meta.dirname, "feedback-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, "entry.ts");
  writeFileSync(entry, 'export { StudioToastLayer } from "../feedback"; export { GameHostProvider } from "../../context";');
  await build({
    configFile: false, logLevel: "silent",
    build: {
      outDir: join(dir, "dist"),
      lib: { entry, formats: ["es"], fileName: "entry" },
      rolldownOptions: { external: ["react", "react-dom", "react/jsx-runtime"] },
    },
  });
  const { StudioToastLayer, GameHostProvider } = await import(pathToFileURL(join(dir, "dist/entry.js")).href);
  const { container, render } = renderRoot(t);
  const portalRoot = container.parentNode.appendChild(document.createElement("div"));
  const host = { root: container.parentNode, portalRoot, signal: new AbortController().signal };
  const toast = h(GameHostProvider, { value: host }, h(StudioToastLayer, null, "Notice"));
  const unrelated = container.parentNode.appendChild(document.createElement("div"));
  unrelated.dataset.gameToasts = "";
  assert.equal(portalRoot.childElementCount, 0);
  await render(toast);
  const stack = portalRoot.querySelector("[data-game-toasts]");
  assert.equal(stack?.className, "hf-toast-viewport");
  assert.equal(stack.textContent, "Notice");
  await render(null);
  await render(toast);
  assert.equal(portalRoot.querySelectorAll("[data-game-toasts]").length, 1);
  assert.equal(portalRoot.firstElementChild, stack);
  assert.equal(stack.textContent, "Notice");
  assert.equal(unrelated.textContent, "");
  assert.equal(container.textContent, "");
  await render(null);
  assert.equal(stack.textContent, "");
  const dialog = container.appendChild(document.createElement("dialog"));
  dialog.className = "om-epm-dialog";
  dialog.showModal();
  await render(toast);
  assert.equal(dialog.querySelector("[data-game-toasts]")?.textContent, "Notice");
  assert.equal(stack.textContent, "");
  await render(null);
  dialog.close();
  portalRoot.remove();
  assert.equal(stack.isConnected, false);
});

for (const factory of [lazyWithChunkReload, preloadableLazyWithChunkReload]) {
  test(factory.name + " forwards a handle to the loaded child and leaves an unsupported ref null", async (t) => {
    bind(t);
    const { render } = renderRoot(t);
    const ref = createRef();
    function Browser({ ref, url }) {
      useImperativeHandle(ref, () => ({ command: () => url }), [url]);
      return null;
    }
    const BrowserView = factory(async () => ({ default: Browser }));
    const show = (view, url) => render(h(Suspense, { fallback: null }, h(view, { ref, url })));
    await show(BrowserView, "first");
    assert.equal(ref.current?.command(), "first");
    await show(BrowserView, "second");
    assert.equal(ref.current?.command(), "second");
    await render(null);
    assert.equal(ref.current, null);
    const LinkOnly = factory(async () => ({ default: () => null }));
    await show(LinkOnly, "external");
    assert.equal(ref.current, null);
  });
}
