import { createHook } from "node:async_hooks";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { Window } from "happy-dom";
import { act, createElement, createRef } from "react";
import { createRoot } from "react-dom/client";
import { build } from "vite";
import { gameResolve } from "../../../build/resolve-host.ts";

async function loadDialog(t) {
  const dir = mkdtempSync(join(import.meta.dirname, "agent-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, "entry.ts");
  writeFileSync(entry, 'export { AgentLaunchDialog } from "../agent"; export { GameHostProvider } from "../../context";');
  const views = {
    "../i18n/I18n": "export const useI18n = () => ({ t: text => 'translated ' + text });",
    "../i18n/systemMessages": "export const systemMessage = (message, t) => t(message);",
    "./ui/toastErrorMessage": "export const toastErrorMessage = String;",
    "../icons/RemixIcons": "export function RemixIcon() { return null; }",
  };
  await build({
    configFile: false, resolve: gameResolve,
    logLevel: "silent",
    plugins: [{
      name: "test:settings-views", enforce: "pre",
      resolveId(source) { if (Object.hasOwn(views, source)) return "\0fixture:" + source; },
      load(id) { if (id.startsWith("\0fixture:")) return views[id.slice(9)]; },
    }],
    build: {
      outDir: join(dir, "dist"),
      lib: { entry, formats: ["es"], fileName: "entry" },
      rolldownOptions: { external: ["react", "react/jsx-runtime", "react-dom"] },
    },
  });
  return import(pathToFileURL(join(dir, "dist/entry.js")).href);
}

test("dismissing failed settings releases the same agent for another launch", async (t) => {
  const { GameHostProvider, AgentLaunchDialog } = await loadDialog(t);
  const { root, window } = renderer(t);
  const openSettings = t.mock.fn(async () => ({ ok: false }));
  const portalRoot = window.document.body.appendChild(window.document.createElement("section"));
  assert.equal(portalRoot.childElementCount, 0);
  const host = { portalRoot, signal: new AbortController().signal, chrome: { openSettings }, i18n: { useI18n: () => ({ t: text => "translated " + text }) } };
  const close = t.mock.fn(() => root.render(null));
  const launch = () => root.render(createElement(GameHostProvider, { value: host },
    createElement(AgentLaunchDialog, { onClose: close })));
  for (let attempt = 1; attempt <= 2; attempt++) {
    await act(async () => launch());
    assert.equal(openSettings.mock.callCount(), attempt);
    const stack = portalRoot.querySelector("[data-game-toasts]");
    assert.equal(portalRoot.childElementCount, 1);
    assert.ok(stack?.querySelector('[role="alert"]'));
    assert.match(stack.textContent, /^translated Could not load settings/);
    const dismiss = attempt === 1
      ? stack.querySelector('[aria-label="translated Dismiss notification"]')
      : stack.querySelector("button:not([aria-label])");
    assert.ok(dismiss);
    const exits = [];
    const hook = createHook({
      init(id, type, _trigger, resource) {
        if (type === "Timeout" && resource._idleTimeout === 160) exits.push(id);
      },
    });
    hook.enable();
    try { await act(async () => dismiss.click()); } finally { hook.disable(); }
    assert.deepEqual(exits, []);
    assert.equal(close.mock.callCount(), attempt);
    assert.deepEqual(close.mock.calls.at(-1).arguments, []);
    assert.equal(window.document.querySelector("button"), null);
    openSettings.mock.mockImplementation(async () => { throw new Error("Unavailable"); });
  }
  openSettings.mock.mockImplementation(async () => ({ ok: true }));
  await act(async () => launch());
  assert.equal(close.mock.callCount(), 3);
  const deferred = Promise.withResolvers();
  openSettings.mock.mockImplementation(() => deferred.promise);
  await act(async () => launch());
  await act(async () => root.render(null));
  await act(async () => deferred.resolve({ ok: true }));
  assert.equal(close.mock.callCount(), 3);
});

function renderer(t) {
  const window = new Window();
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(window.document.body.appendChild(window.document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    await window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  return { root, window };
}

test("lazy editor imports use the mounted views and ignore late shell failures", async (t) => {
  const dir = mkdtempSync(join(import.meta.dirname, "views-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, "entry.ts");
  writeFileSync(entry, [
    'export { GameHostProvider } from "../../context";',
    'export { EditorFeedback } from "../feedback";',
    'export const code = () => import("../../../../../../studio/src/design/CodeViewer");',
    'export const design = () => import("../../../../../../studio/src/design/DesignProjectEditor");',
    'export const web = () => import("../../../../../../studio/src/motion/WebBrowser");',
  ].join("\n"));
  const [result] = await build({
    logLevel: "silent",
    build: { outDir: join(dir, "dist"), lib: { entry, formats: ["es"] } },
  });
  const chunks = result.output.filter(item => item.type === "chunk");
  const inputs = chunks.flatMap(item => Object.keys(item.modules));
  assert.ok(chunks.some(item => item.isDynamicEntry));
  assert.ok(inputs.some(name => name.endsWith("/editor/views.tsx")));
  assert.ok(!inputs.some(name => /\/studio\/src\/(?:design|player)\/|\/packages\/edit-core\//.test(name)));
  const { GameHostProvider, EditorFeedback, code, design, web } = await import(pathToFileURL(join(dir, "dist/App.js")).href);
  const { CodeViewer } = await code();
  const { DesignProjectEditor } = await design();
  const { WebBrowser, MotionProjectArtifactView } = await web();
  const { root, window } = renderer(t);
  const { document } = window;
  const controller = new AbortController();
  const openProject = t.mock.fn(async () => { throw new Error("unavailable"); });
  const host = { signal: controller.signal, route: { openProject }, i18n: { useI18n: () => ({ t: String }) } };
  const notice = t.mock.fn();
  const show = (view, props) => act(async () => root.render(createElement(GameHostProvider, { value: host },
    createElement(EditorFeedback.Provider, { value: notice }, createElement(view, props)))));
  await show(CodeViewer, { content: "<strong>code</strong>" });
  assert.equal(document.querySelector("code").textContent, "<strong>code</strong>");
  await show(WebBrowser, { url: "javascript:void(0)" });
  assert.equal(document.querySelector("a"), null);
  const webRef = createRef();
  await show(WebBrowser, { url: "https://example.org/page", ref: webRef });
  assert.equal(document.querySelector("a").rel, "noopener noreferrer");
  const browser = webRef.current;
  for (const command of ["back", "forward", "reload"]) {
    assert.equal((await browser.command(command)).error, "Preview unavailable");
  }
  await browser.clearConsole();
  assert.equal(notice.mock.callCount(), 4);
  for (const command of ["clear-cache", "clear-cookies", "set-zoom", "navigate"]) {
    await assert.rejects(browser.command(command), /Preview unavailable/);
  }
  await assert.rejects(browser.screenshot(), /Preview unavailable/);
  await assert.rejects(browser.inspectAt(1, 2), /Preview unavailable/);
  assert.equal(browser.getRenderedImage(), null);
  const ref = createRef();
  await show(MotionProjectArtifactView, { ref, onNotify: notice, artifact: { projectId: "motion" } });
  assert.equal(webRef.current, null);
  const motion = ref.current;
  motion.attachSelection();
  await motion.captureFrame();
  motion.attachConsoleErrors();
  motion.openFile("index.html");
  assert.equal(notice.mock.callCount(), 8);
  const onNotify = t.mock.fn();
  await show(DesignProjectEditor, { projectId: "p", onNotify });
  await act(async () => document.querySelector("button").click());
  assert.deepEqual(openProject.mock.calls[0].arguments, ["design", "p"]);
  assert.equal(onNotify.mock.callCount(), 1);
  openProject.mock.mockImplementationOnce(async () => {});
  await act(async () => document.querySelector("button").click());
  assert.deepEqual(openProject.mock.calls[1].arguments, ["design", "p"]);
  assert.equal(onNotify.mock.callCount(), 1);
  await act(async () => {
    document.querySelector("button").click();
    controller.abort();
  });
  assert.equal(onNotify.mock.callCount(), 1);
  motion.attachSelection();
  await browser.clearConsole();
  assert.equal(notice.mock.callCount(), 8);
});
