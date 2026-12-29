// @vitest-environment happy-dom
import { act, createElement } from "react";
import { usePlayerStore } from "../player/store/playerStore";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DomEditSelection } from "../components/editor/domEditing";
import type { PatchOperation } from "../utils/sourcePatcher";
import type { CutoverResult } from "../utils/sdkCutover";
import { studioManualEditSavesIn } from "../components/editor/manualEditsDom";
import {
  DomEditPersistPreparedWriteError,
  DomEditPersistUnresolvableError,
  DomEditPersistUnsafeValueError,
} from "./domEditPersistFailure";
import type { PersistDomEditOperations } from "./domEditCommitTypes";
import { jsonResponse, requestUrl } from "./fetchStubTestUtils";
import { StudioFileConflictError } from "../utils/studioSaveDiagnostics";
import { useDomEditPersist, type UseDomEditPersistParams } from "./useDomEditPersist";
import { createDomEditSaveQueue } from "../utils/domEditSaveQueue";

const trackStudioEvent = vi.fn();
const reseekPreviewRuntime = vi.fn();
vi.mock("../utils/studioTelemetry", () => ({
  trackStudioEvent: (...args: unknown[]) => trackStudioEvent(...args),
}));
vi.mock("./timelineTrackVisibility", () => ({
  reseekPreviewRuntime: (...args: unknown[]) => reseekPreviewRuntime(...args),
}));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const SOURCE = '<div data-hf-id="hf-card" style="color: red">Card</div>';
const PATCHED = '<div data-hf-id="hf-card" style="color: blue">Card</div>';
const OPERATIONS: PatchOperation[] = [{ type: "inline-style", property: "color", value: "blue" }];
const selection = {
  hfId: "hf-card",
  selector: '[data-hf-id="hf-card"]',
  selectorIndex: 0,
  sourceFile: "index.html",
} as DomEditSelection;

function stubServer(patchResponse: Record<string, unknown>, source = SOURCE) {
  const fetchMock = vi.fn(async (input: Parameters<typeof fetch>[0], _init?: RequestInit) => {
    const url = requestUrl(input);
    if (url.includes("/api/projects/p1/files/")) return jsonResponse({ content: source });
    if (url.includes("/api/projects/p1/file-mutations/patch-element/")) {
      return jsonResponse(patchResponse);
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const CHANGED = { changed: true, content: PATCHED, path: "index.html", version: "v2" };
const PREPARED = PATCHED.replace("Card", "Card!");
const sdkResult = (result: CutoverResult) => vi.fn(async (): Promise<CutoverResult> => result);

const patchPosts = (fetchMock: ReturnType<typeof stubServer>) =>
  fetchMock.mock.calls.filter(([input]) => requestUrl(input).includes("/patch-element/"));

let unmount: (() => void) | null = null;

function renderPersist(over: Partial<UseDomEditPersistParams> = {}) {
  const params: UseDomEditPersistParams = {
    activeCompPath: "index.html",
    previewIframeRef: { current: null },
    showToast: vi.fn(),
    queueDomEditSave: (save) => save(),
    writeProjectFile: vi.fn(async () => {}),
    editHistory: { recordEdit: vi.fn(async () => {}) },
    projectIdRef: { current: "p1" },
    reloadPreview: vi.fn(),
    forceReloadSdkSession: vi.fn(),
    ...over,
  };
  const captured: { persist: PersistDomEditOperations | null } = { persist: null };
  function Probe() {
    captured.persist = useDomEditPersist(params);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  unmount = () => act(() => root.unmount());
  if (!captured.persist) throw new Error("hook did not initialize");
  return { persist: captured.persist, params };
}

describe("useDomEditPersist", () => {
  beforeEach(() => {
    trackStudioEvent.mockReset();
    reseekPreviewRuntime.mockReset();
  });
  afterEach(() => {
    unmount?.();
    unmount = null;
    vi.unstubAllGlobals();
  });

  it("patches the source, records the edit and reloads the preview", async () => {
    const fetchMock = stubServer({
      changed: true,
      content: PATCHED,
      path: "index.html",
      version: "v2",
    });
    const { persist, params } = renderPersist();

    const outcome = await persist(selection, OPERATIONS, { label: "Recolor" });

    expect(outcome).toEqual({ sourceFile: "index.html", version: "v2", changed: true });
    const [, init] = patchPosts(fetchMock)[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      target: { hfId: "hf-card", selector: '[data-hf-id="hf-card"]', selectorIndex: 0 },
      operations: OPERATIONS,
    });
    expect(params.editHistory.recordEdit).toHaveBeenCalledWith({
      label: "Recolor",
      coalesceKey: undefined,
      coalesceMs: undefined,
      files: { "index.html": { before: SOURCE, after: PATCHED } },
      targets: [
        {
          file: "index.html",
          hfId: "hf-card",
          selector: '[data-hf-id="hf-card"]',
          selectorIndex: 0,
        },
      ],
    });
    expect(params.forceReloadSdkSession).toHaveBeenCalledTimes(1);
    expect(params.reloadPreview).toHaveBeenCalledTimes(1);
    expect(reseekPreviewRuntime).not.toHaveBeenCalled();
  });

  it("validates the original source before any write, refuses stale edits without history, and retains native undo on success", async () => {
    const fetchMock = stubServer(CHANGED);
    const onTrySdkPersist = sdkResult({ status: "declined", reason: "unused" });
    const { persist, params } = renderPersist({ onTrySdkPersist });
    const refuse = vi.fn((html: string) => { expect(html).toBe(SOURCE); throw new Error("Reference changed"); });
    await expect(persist(selection, OPERATIONS, { validateContent: refuse })).rejects.toThrow("Reference changed");
    expect(patchPosts(fetchMock)).toHaveLength(0);
    expect(params.writeProjectFile).not.toHaveBeenCalled();
    expect(params.editHistory.recordEdit).not.toHaveBeenCalled();
    expect(onTrySdkPersist).not.toHaveBeenCalled();
    const allow = vi.fn((html: string) => expect(html).toBe(SOURCE));
    await persist(selection, OPERATIONS, { validateContent: allow, label: "Replace image" });
    expect(allow).toHaveBeenCalledTimes(1);
    expect(patchPosts(fetchMock)).toHaveLength(1);
    expect(params.editHistory.recordEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ label: "Replace image", files: { "index.html": { before: SOURCE, after: PATCHED } } }));
  });

  it("updates rate, duration and following clip together without replacing the preview", async () => {
    const before = '<html><body><div id="main" data-composition-id="main" data-duration="8"><video id="v" data-start="0" data-duration="4" data-track-index="0"></video><video id="next" data-start="4" data-duration="4" data-track-index="0"></video></div></body></html>';
    const patched = before.replace('id="v"', 'id="v" data-playback-rate="2"');
    const after = patched.replace('data-duration="8"', 'data-duration="6"').replace('data-duration="4"', 'data-duration="2"').replace('data-start="4"', 'data-start="2"');
    const doc = new DOMParser().parseFromString(before, "text/html");
    const node = doc.getElementById("v");
    const seek = vi.fn();
    const iframe = { contentDocument: doc, contentWindow: { __player: { seek } } } as unknown as HTMLIFrameElement;
    usePlayerStore.setState({ currentTime: 1, duration: 8, elements: [
      { id: "v", key: "index.html#v", sourceFile: "index.html", domId: "v", tag: "video", start: 0, duration: 4, track: 0 },
      { id: "next", key: "index.html#next", sourceFile: "index.html", domId: "next", tag: "video", start: 4, duration: 4, track: 0 },
    ] });
    stubServer({ ...CHANGED, content: patched }, before);
    const { persist, params } = renderPersist({ previewIframeRef: { current: iframe } });
    await persist({ id: "v", sourceFile: "index.html" } as DomEditSelection,
      [{ type: "attribute", property: "playback-rate", value: "2" }],
      { syncTimingInPlace: true, prepareContent: () => after });
    expect(params.reloadPreview).not.toHaveBeenCalled();
    expect(doc.getElementById("v")).toBe(node);
    expect(node?.getAttribute("data-duration")).toBe("2");
    expect(node?.getAttribute("data-playback-rate")).toBe("2");
    expect(doc.getElementById("next")?.getAttribute("data-start")).toBe("2");
    expect(usePlayerStore.getState().elements.map(el => [el.start, el.duration])).toEqual([[0, 2], [2, 4]]);
    expect(usePlayerStore.getState().duration).toBe(6);
    expect(seek).toHaveBeenCalledWith(1);
    expect(params.editHistory.recordEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ files: { "index.html": { before, after } } }));
  });

  it("falls back to a reload when the preview is unavailable for a timing update", async () => {
    stubServer(CHANGED);
    const { persist, params } = renderPersist();
    await persist(selection, OPERATIONS, { syncTimingInPlace: true, prepareContent: html => html });
    expect(params.reloadPreview).toHaveBeenCalledTimes(1);
  });

  it("with skipRefresh reseeks the preview instead of reloading it", async () => {
    stubServer({ changed: true, content: PATCHED, path: "index.html", version: "v2" });
    const { persist, params } = renderPersist();

    await persist(selection, OPERATIONS, { skipRefresh: true });

    expect(params.reloadPreview).not.toHaveBeenCalled();
    expect(reseekPreviewRuntime).toHaveBeenCalledTimes(1);
  });

  it("an unchanged patch records nothing and reports changed: false", async () => {
    stubServer({ changed: false, matched: true, path: "index.html", version: "v1" });
    const { persist, params } = renderPersist();

    const outcome = await persist(selection, OPERATIONS);

    expect(outcome).toEqual({ sourceFile: "index.html", version: "v1", changed: false });
    expect(params.editHistory.recordEdit).not.toHaveBeenCalled();
    expect(params.reloadPreview).not.toHaveBeenCalled();
  });

  it("an unmatched target throws and is reported once per target", async () => {
    stubServer({ changed: false, matched: false });
    const { persist } = renderPersist();

    await expect(persist(selection, OPERATIONS)).rejects.toBeInstanceOf(
      DomEditPersistUnresolvableError,
    );
    await expect(persist(selection, OPERATIONS)).rejects.toBeInstanceOf(
      DomEditPersistUnresolvableError,
    );

    expect(trackStudioEvent).toHaveBeenCalledTimes(1);
    expect(trackStudioEvent).toHaveBeenCalledWith(
      "save_skipped_unresolvable",
      expect.objectContaining({ target_selector: '[data-hf-id="hf-card"]' }),
    );
  });

  it("saves an SVG connector style through the guarded writer and history, leaving navigation unblocked", async () => {
    const source = '<template><svg><path data-hf-id="hf-card" id="connector" d="M0 0L10 10" /></svg></template>';
    const element = document.createElementNS("http://www.w3.org/2000/svg", "path") as unknown as HTMLElement;
    const fetchMock = stubServer({ changed: false, matched: false }, source);
    const queue = createDomEditSaveQueue();
    const { persist, params } = renderPersist({ queueDomEditSave: save => queue.enqueue(save) });
    await persist({ ...selection, element, id: "connector" }, OPERATIONS, { label: "Recolor connector" });
    const expected = source.replace('d="M0 0L10 10" />', 'd="M0 0L10 10" style="color: blue" />');
    expect(params.writeProjectFile).toHaveBeenCalledExactlyOnceWith("index.html", expected, source);
    expect(params.editHistory.recordEdit).toHaveBeenCalledWith(expect.objectContaining({
      label: "Recolor connector", files: { "index.html": { before: source, after: expected } },
    }));
    expect(patchPosts(fetchMock)).toHaveLength(0);
    expect(params.reloadPreview).toHaveBeenCalledOnce();
    await expect(queue.waitForIdle()).resolves.toEqual({ status: "clean" });
  });

  it("does not retarget a missing SVG identity to an element reusing its id", async () => {
    const source = '<svg><path data-hf-id="hf-replacement" id="connector" /></svg>';
    const element = document.createElementNS("http://www.w3.org/2000/svg", "path") as unknown as HTMLElement;
    stubServer({ changed: false, matched: false }, source);
    const { persist, params } = renderPersist();
    await expect(persist({ ...selection, element, id: "connector" }, OPERATIONS)).rejects.toBeInstanceOf(DomEditPersistUnresolvableError);
    expect(params.writeProjectFile).not.toHaveBeenCalled();
    expect(params.editHistory.recordEdit).not.toHaveBeenCalled();
  });

  it("retains the write conflict and blocks navigation when an SVG source changes concurrently", async () => {
    const source = '<svg><path data-hf-id="hf-card" /></svg>';
    const element = document.createElementNS("http://www.w3.org/2000/svg", "path") as unknown as HTMLElement;
    stubServer({ changed: false, matched: false }, source);
    const queue = createDomEditSaveQueue();
    const failure = new Error("Source changed");
    const { persist, params } = renderPersist({
      queueDomEditSave: save => queue.enqueue(save),
      writeProjectFile: vi.fn(async () => { throw failure; }),
    });
    await expect(persist({ ...selection, element }, OPERATIONS)).rejects.toBe(failure);
    expect(params.editHistory.recordEdit).not.toHaveBeenCalled();
    expect(params.reloadPreview).not.toHaveBeenCalled();
    await expect(queue.waitForIdle()).resolves.toEqual({ status: "failed", error: failure });
  });

  it("refuses a non-finite layout value before any request, with a toast", async () => {
    const fetchMock = stubServer({ changed: true });
    const { persist, params } = renderPersist();

    await expect(
      persist({ ...selection, selectorIndex: Number.NaN }, OPERATIONS),
    ).rejects.toBeInstanceOf(DomEditPersistUnsafeValueError);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(params.showToast).toHaveBeenCalledWith(
      "Couldn't save edit because it contains invalid layout values",
      "error",
    );
  });

  it("a committed SDK cutover skips the server patch and the reload", async () => {
    const fetchMock = stubServer({ changed: true });
    const onTrySdkPersist = vi.fn(
      async (): Promise<CutoverResult> => ({
        status: "committed",
        version: "sdk-3",
        before: SOURCE,
        after: PATCHED,
      }),
    );
    const { persist, params } = renderPersist({ onTrySdkPersist });

    const outcome = await persist(selection, OPERATIONS, { label: "Recolor" });

    expect(outcome).toEqual({ sourceFile: "index.html", version: "sdk-3", changed: true });
    expect(onTrySdkPersist).toHaveBeenCalledWith(selection, OPERATIONS, SOURCE, "index.html", {
      label: "Recolor",
      coalesceKey: undefined,
      skipRefresh: undefined,
    });
    expect(patchPosts(fetchMock)).toHaveLength(0);
    expect(params.reloadPreview).not.toHaveBeenCalled();
    expect(params.forceReloadSdkSession).not.toHaveBeenCalled();
  });

  it("records the edit once, and reloads only after the record has settled", async () => {
    stubServer(CHANGED);
    let finishRecord = () => {};
    const recordEdit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRecord = resolve;
        }),
    );
    const { persist, params } = renderPersist({ editHistory: { recordEdit } });

    const saving = persist(selection, OPERATIONS);
    await vi.waitFor(() => expect(recordEdit).toHaveBeenCalledTimes(1));
    expect(params.reloadPreview).not.toHaveBeenCalled();
    finishRecord();
    await saving;

    expect(recordEdit).toHaveBeenCalledTimes(1);
    expect(params.reloadPreview).toHaveBeenCalledTimes(1);
  });

  it("writes prepared content after the patch and records it as the saved file", async () => {
    stubServer(CHANGED);
    const { persist, params } = renderPersist();

    const outcome = await persist(selection, OPERATIONS, { prepareContent: () => PREPARED });

    expect(params.writeProjectFile).toHaveBeenCalledWith("index.html", PREPARED, PATCHED);
    expect(params.editHistory.recordEdit).toHaveBeenCalledWith(
      expect.objectContaining({ files: { "index.html": { before: SOURCE, after: PREPARED } } }),
    );
    expect(params.reloadPreview).toHaveBeenCalledTimes(1);
    expect(outcome).toBeUndefined();
  });

  it("a failed prepared write keeps the patch, reloads, then rejects", async () => {
    stubServer(CHANGED);
    const { persist, params } = renderPersist({
      writeProjectFile: vi.fn(async () => {
        throw new Error("disk full");
      }),
    });

    const saving = persist(selection, OPERATIONS, { prepareContent: () => PREPARED });

    await expect(saving).rejects.toBeInstanceOf(DomEditPersistPreparedWriteError);
    expect(params.editHistory.recordEdit).toHaveBeenCalledWith(
      expect.objectContaining({ files: { "index.html": { before: SOURCE, after: PATCHED } } }),
    );
    expect(params.reloadPreview).toHaveBeenCalledTimes(1);
    expect(params.showToast).toHaveBeenCalledWith(
      "Some changes were saved, but other changes remain incomplete.",
      "error",
    );
  });

  it("a declined SDK cutover falls back to the server patch", async () => {
    const fetchMock = stubServer(CHANGED);
    const onTrySdkPersist = sdkResult({ status: "declined", reason: "unsupported" });
    const { persist, params } = renderPersist({ onTrySdkPersist });

    await persist(selection, OPERATIONS);

    expect(onTrySdkPersist).toHaveBeenCalledTimes(1);
    expect(patchPosts(fetchMock)).toHaveLength(1);
    expect(params.editHistory.recordEdit).toHaveBeenCalledTimes(1);
  });

  it("a failed SDK cutover rethrows without a server patch", async () => {
    const fetchMock = stubServer(CHANGED);
    const error = new Error("sdk broke");
    const { persist } = renderPersist({ onTrySdkPersist: sdkResult({ status: "failed", error }) });

    await expect(persist(selection, OPERATIONS)).rejects.toBe(error);
    expect(patchPosts(fetchMock)).toHaveLength(0);
  });

  it("an imported font or prepared content skips the SDK and goes to the server", async () => {
    const fetchMock = stubServer(CHANGED);
    const onTrySdkPersist = sdkResult({ status: "declined", reason: "unused" });
    const { persist } = renderPersist({ onTrySdkPersist });
    const importedFont = { family: "Inter", path: "fonts/inter.woff2", url: "/fonts/inter.woff2" };

    await persist(selection, OPERATIONS, { importedFont });
    await persist(selection, OPERATIONS, { prepareContent: (html) => html });

    expect(onTrySdkPersist).not.toHaveBeenCalled();
    const [[, fontInit]] = patchPosts(fetchMock);
    expect(JSON.parse(String(fontInit?.body)).fontFaceCss).toContain("Inter");
    expect(patchPosts(fetchMock)).toHaveLength(2);
  });

  it("counts a save on the edited element's document until it settles", async () => {
    stubServer(CHANGED);
    const element = document.createElement("div");
    const { persist } = renderPersist();
    const before = studioManualEditSavesIn(document);

    const saving = persist({ ...selection, element }, OPERATIONS);
    expect(studioManualEditSavesIn(document)).toBe(before + 1);
    await saving;

    expect(studioManualEditSavesIn(document)).toBe(before + 2);
  });

  it("does nothing when shouldSave says no", async () => {
    const fetchMock = stubServer({ changed: true });
    const { persist } = renderPersist();

    await expect(persist(selection, OPERATIONS, { shouldSave: () => false })).resolves.toBe(
      undefined,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses to save once the active project has changed", async () => {
    stubServer({ changed: true });
    const projectIdRef = { current: "p1" as string | null };
    const { persist, params } = renderPersist({
      projectIdRef,
      queueDomEditSave: async (save) => {
        projectIdRef.current = "p2";
        return save();
      },
    });

    await expect(persist(selection, OPERATIONS)).rejects.toThrow(
      "Active project changed before the edit could be saved",
    );
    expect(params.editHistory.recordEdit).not.toHaveBeenCalled();
  });

  it("does not report a conflict whose save finished after the active project changed", async () => {
    stubServer({ changed: true });
    const conflict = new StudioFileConflictError({
      filePath: "index.html",
      currentVersion: "v2",
      currentContent: "<div>Other editor</div>",
      attemptedContent: PATCHED,
      syncLatest: true,
    });
    const projectIdRef = { current: "p1" as string | null };
    const onFileConflict = vi.fn(() => true);
    const { persist } = renderPersist({
      projectIdRef,
      onFileConflict,
      onTrySdkPersist: vi.fn(async (): Promise<CutoverResult> => {
        projectIdRef.current = "p2";
        return { status: "failed", error: conflict };
      }),
    });

    await expect(persist(selection, OPERATIONS)).rejects.toBe(conflict);
    expect(projectIdRef.current).toBe("p2");
    expect(onFileConflict).not.toHaveBeenCalled();
  });

  it("reports a conflict while the project that authored it is still active", async () => {
    stubServer({ changed: true });
    const conflict = new StudioFileConflictError({
      filePath: "index.html",
      currentVersion: "v2",
      currentContent: "<div>Other editor</div>",
      attemptedContent: PATCHED,
      syncLatest: true,
    });
    const onFileConflict = vi.fn(() => true);
    const { persist } = renderPersist({
      onFileConflict,
      onTrySdkPersist: vi.fn(async (): Promise<CutoverResult> => ({ status: "failed", error: conflict })),
    });

    await expect(persist(selection, OPERATIONS)).rejects.toBe(conflict);
    expect(onFileConflict).toHaveBeenCalledExactlyOnceWith(conflict, "p1");
  });
});
