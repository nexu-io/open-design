import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { bindGameHost } from "../binding.ts";
import { diagnosticsActive, getStudioSaveStatusCode, recordBrowserDiagnostic } from "./diagnostics.ts";
import { designClient } from "./design.ts";
import { canvasPresets } from "./ratios.ts";
import { canvasPresets as source } from "../../../../../shared/composition-canvas.ts";
import { formatMotionSelectionLabel as originalLabel } from "../../../../../studio/src/motion/superAgentMotionBridge.ts";
import { formatMotionSelectionLabel, formatTimeShort, hasRichMotionSelection } from "./selection.ts";
import { externalPage, isolatedPreviewOrigin } from "./preview.ts";

test("the schema keeps the same ratios without loading composition code in Game", () => {
  assert.deepEqual(canvasPresets, source.map(({ ratio }) => ({ ratio })));
});

test("unavailable design operations reject instead of returning empty data or pretending to create a project", async () => {
  for (const action of Object.values(designClient)) await assert.rejects(action(), /requires Design Studio/);
});

test("save errors retain HTTP status reporting without sending telemetry", () => {
  assert.equal(getStudioSaveStatusCode({ cause: { status: 409 } }), 409);
  assert.equal(getStudioSaveStatusCode({ statusCode: Infinity, status_code: 403 }), 403);
  const outer = {};
  outer.cause = { cause: outer };
  assert.equal(getStudioSaveStatusCode(outer), undefined);
});

test("only an isolated configured origin can authorize a preview", (t) => {
  const window = new Window({ url: "https://shell.example/studios/game" });
  t.after(() => window.close());
  const { document } = window;
  const config = {};
  t.after(bindGameHost({ config, root: document.body, signal: new AbortController().signal }));
  assert.equal(isolatedPreviewOrigin(), undefined);
  const meta = document.head.appendChild(document.createElement("meta"));
  meta.name = "openmotion-preview-origin";
  for (const url of ["https://shell.example", "https://preview.example/path", "http://preview.example",
    "https://user@preview.example", "javascript:void(0)"]) {
    config.previewOrigin = url;
    assert.equal(isolatedPreviewOrigin(), undefined);
  }
  meta.content = "https://preview.example/";
  assert.equal(isolatedPreviewOrigin(), undefined);
  config.previewOrigin = meta.content;
  assert.equal(isolatedPreviewOrigin(), "https://preview.example");
  assert.equal(externalPage("https://www.example/page"), "https://www.example/page");
  assert.equal(externalPage("data:text/html,test"), undefined);
});

test("detached documents have no preview origin and a released mount cannot authorize one", (t) => {
  const signal = new AbortController();
  const ownerDocument = { location: null, querySelector: () => ({ content: "https://preview.example/" }) };
  t.after(bindGameHost({ root: { ownerDocument }, signal: signal.signal }));
  assert.equal(isolatedPreviewOrigin(), undefined);
  signal.abort();
  assert.throws(() => isolatedPreviewOrigin(), /not mounted/);
});

test("selection summaries keep labels and valid times without an editor runtime", () => {
  assert.equal(formatTimeShort(Number.NaN), "0.0s");
  assert.equal(hasRichMotionSelection(null), false);
  assert.equal(formatMotionSelectionLabel(null), "Attach selection");
  const clip = { label: "Intro", start: 3, duration: 1.5 };
  const base = { timelineClips: [], groupSelections: [], currentTime: 1.2, duration: 6, inPoint: null, outPoint: null };
  assert.equal(hasRichMotionSelection({ ...base, timelineClips: [clip] }), true);
  for (const patch of [
    {}, { duration: 0 }, { inPoint: 2.5 }, { outPoint: 4.2 },
    { domSelection: { label: "Heading" }, groupSelections: [{}, {}] },
    { domSelection: { selector: "main" }, timelineClips: [clip] },
    { timelineClips: [clip] },
    { timelineClips: [clip, { label: "Title", start: 0.5, duration: 5 }] },
    { rangeSelection: { start: 0.5, end: 4 } },
  ]) {
    const selection = { ...base, ...patch };
    assert.equal(formatMotionSelectionLabel(selection), originalLabel(selection));
  }
});

test("diagnostics stay off and fallback warnings never include message content", (t) => {
  assert.equal(diagnosticsActive(), false);
  const warn = t.mock.method(console, "warn", () => {});
  recordBrowserDiagnostic("unknown", "private text");
  assert.equal(warn.mock.callCount(), 0);
  recordBrowserDiagnostic("toast_fallback", "private text");
  assert.deepEqual(warn.mock.calls[0].arguments, ["Game displayed a fallback error message."]);
});
