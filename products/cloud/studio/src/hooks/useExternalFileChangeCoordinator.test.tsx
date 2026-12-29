// fallow-ignore-file code-duplication
// @vitest-environment happy-dom
import { usePlayerStore } from "../player/store/playerStore";
import { mediaThumbnailRevisionOf } from "../player/store/thumbnailSlice";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberSource, forgetSource, confirmedSource } from "../utils/confirmedTextSources";
import { StudioFileConflictError } from "../utils/studioSaveDiagnostics";
import { acceptFileEditReceipt, reconcileFileEdit } from "../utils/rebasedFileEdit";
import { markStudioWriteToken, resetStudioWriteTokens, studioFileContentVersion } from "../utils/studioFileVersion";
import { markSelfWrite, resetSelfWriteRegistry } from "./sdkSelfWriteRegistry";
import { subscribeProjectActivity } from "../motion/workspaceRefresh";
import { useStudioExternalFileChanges } from "./useStudioExternalFileChanges";
import * as storage from "../utils/externalConflictStorage";
import * as peer from "../player/peerTimingPreview";
import * as remote from "./remoteFileReads";
import { trackStudioPendingEdit } from "../utils/studioPendingEdits";
import { rememberPreviewHtmlSources } from "../player/lib/previewHtmlSources";
import { setCachedCloudDisklessMode } from "../utils/cloudRuntime";
import {
  clearClientCompositionCaptureCacheForTest,
  getCompositionCacheRevision,
  setCachedProjectRevision,
} from "../player/lib/clientCompositionCapture";
import {
  useExternalFileChangeCoordinator,
  type ExternalFileChangeCoordinatorHandle,
} from "./useExternalFileChangeCoordinator";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type HotHandler = (payload?: unknown) => void;
type CoordinatorOptions = Omit<Parameters<typeof useExternalFileChangeCoordinator>[0], "refreshFileViews"> & {
  refreshFileViews: (payload: unknown) => Promise<boolean> | "unaffected" | void;
};
function acceptingFileViews(options: CoordinatorOptions) {
  return {
    ...options,
    refreshFileViews(payload: unknown, acceptChange: () => void) {
      acceptChange();
      return options.refreshFileViews(payload);
    },
  };
}
const roots: Array<ReturnType<typeof createRoot>> = [];
let handler: HotHandler | null;

async function mountCoordinator(overrides: Partial<CoordinatorOptions> = {}) {
  const captured: { handle: ExternalFileChangeCoordinatorHandle | null } = { handle: null };
  const defaults: CoordinatorOptions = {
    projectId: "project-a",
    activeCompPath: "index.html",
    pendingTimelineEditPathRef: { current: new Set() },
    drainPendingChanges: vi.fn(async () => ({ status: "clean" as const })),
    reloadPreview: vi.fn(),
    refreshFileViews: vi.fn(),
    persistConflictSnapshot: vi.fn(async () => undefined),
    discardPendingChanges: vi.fn(),
    overwriteConflict: vi.fn(async () => undefined),
    readProjectFile: vi.fn(async () => "external"),
    onAcceptedPersistedFileChange: vi.fn(),
  };
  const options = { ...defaults, ...overrides };
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  function Probe() {
    captured.handle = useExternalFileChangeCoordinator(acceptingFileViews(options));
    return null;
  }
  await act(async () => root.render(<Probe />));
  const rerender = async (next: Partial<CoordinatorOptions>) => {
    Object.assign(options, next);
    await act(async () => root.render(<Probe />));
  };
  return { captured, options, rerender };
}

describe("external file change coordinator", () => {
  beforeEach(() => {
    handler = null;
    resetStudioWriteTokens();
    resetSelfWriteRegistry();
    vi.stubGlobal("__HF_STUDIO_HOT_TEST_ADAPTER__", {
      on: (_event: string, next: HotHandler) => {
        handler = next;
      },
      off: () => {
        handler = null;
      },
    });
  });

  afterEach(async () => {
    while (roots.length > 0) await act(async () => roots.pop()?.unmount());
    setCachedCloudDisklessMode(null);
    clearClientCompositionCaptureCacheForTest();
    vi.unstubAllGlobals();
  });

  it("marks only the draft whose recovery write completed and resolves the original path", async () => {
    const projectId = "project-a", path = "index.html";
    const write = Promise.withResolvers<void>();
    const persist = vi.spyOn(storage, "persistExternalConflictSnapshot").mockReturnValue(write.promise);
    const remove = vi.spyOn(storage, "deleteExternalConflictSnapshot").mockResolvedValue(undefined);
    const original = { projectId, path, content: "my changes", recoverySaved: false };
    let draft = original;
    const options: Parameters<typeof useStudioExternalFileChanges>[0] = {
      projectId, activeCompPath: path, masterCompPath: path, previewIframeRef: { current: null },
      pendingTimelineEditPathRef: { current: new Set() }, reloadPreview: vi.fn(),
      fileManager: {
        editingFile: null, sourceConflictRef: { current: null }, flushPendingSourceSave: vi.fn(),
        discardPendingSourceSave: vi.fn(), getPendingSourceCandidate: () => draft, overwriteExternalConflict: vi.fn(),
        readProjectFile: vi.fn(), updateEditingFileContent: vi.fn(), refreshOpenSource: vi.fn(), refreshFileTree: vi.fn(),
      },
      previewPersistence: { drainPendingDomEditSaves: vi.fn(), resetDomEditSaveQueueBreaker: vi.fn() },
    };
    let coordinator!: ExternalFileChangeCoordinatorHandle;
    function Probe() { coordinator = useStudioExternalFileChanges(options); return null; }
    const root = createRoot(document.createElement("div"));
    roots.push(root);
    try {
      await act(async () => root.render(<Probe />));
      const conflict = new StudioFileConflictError({ filePath: path, currentContent: "remote",
        attemptedContent: original.content, currentVersion: "v2", syncLatest: true });
      await act(async () => { expect(options.fileManager.sourceConflictRef.current?.(conflict, projectId)).toBe(true); });
      expect(persist).toHaveBeenCalledWith(projectId, conflict);
      expect(original.recoverySaved).toBe(false);
      draft = { ...original, path: "other.html" };
      await act(async () => write.resolve());
      expect(original.recoverySaved).toBe(true);
      expect(draft.recoverySaved).toBe(false);
      await act(async () => coordinator.useExternalFile());
      expect(options.fileManager.discardPendingSourceSave).toHaveBeenCalledWith(path);
    } finally {
      persist.mockRestore();
      remove.mockRestore();
    }
  });

  it("presents independent revisions before the write drain and does not replay old events when file views resume", async () => {
    const project = "scoped-drain", edited = "input.html", path = "peer.html";
    const frame = document.body.appendChild(document.createElement("iframe"));
    Object.defineProperty(frame, "contentDocument", { value: null });
    const player = usePlayerStore.getState();
    player.beginTimelineSession(project);
    rememberSource(project, path, { content: "base", version: "v1" });
    rememberPreviewHtmlSources(frame, project, undefined, [edited, path]);
    peer.rememberPeerTimingDocument(frame, "grant", undefined, "doc", { position: true }, false, { [path]: "v1" });
    const paint = vi.spyOn(peer, "applyCommittedPeerChanges").mockResolvedValue("applied");
    const read = vi.spyOn(remote, "createRemoteFileReader").mockReturnValue((_project, payload) => async () => ({
      content: "accepted", version: (payload as { fileVersions: Record<string, string> }).fileVersions[path], missing: false,
    }));
    const hold = Promise.withResolvers<void>();
    trackStudioPendingEdit(hold.promise, { frame, paths: [edited] });
    const refreshOpenSource = vi.fn(), reloadPreview = vi.fn();
    const root = createRoot(document.createElement("div"));
    roots.push(root);
    const options: Parameters<typeof useStudioExternalFileChanges>[0] = {
      projectId: project, activeCompPath: "index.html", masterCompPath: "index.html", previewIframeRef: { current: frame },
      pendingTimelineEditPathRef: { current: new Set() }, reloadPreview,
      fileManager: { editingFile: null, flushPendingSourceSave: vi.fn(async () => ({status: "clean" as const})),
        sourceConflictRef: { current: null }, discardPendingSourceSave: vi.fn(), getPendingSourceCandidate: vi.fn(), overwriteExternalConflict: vi.fn(),
        readProjectFile: vi.fn(), updateEditingFileContent: vi.fn(), refreshOpenSource, refreshFileTree: vi.fn() },
      previewPersistence: { drainPendingDomEditSaves: () => hold.promise.then(() => ({status: "clean" as const})), resetDomEditSaveQueueBreaker: vi.fn() },
    };
    function Probe() { useStudioExternalFileChanges(options); return null; }
    try {
      await act(async () => root.render(<Probe />));
      for (const version of ["v2", "v3"]) {
        await act(async () => { handler!({ path, fileVersions: { [path]: version }, fileTreeChanged: false, writeToken: version }); });
        await vi.waitFor(() => expect(paint.mock.calls.at(-1)?.[1].current.version).toBe(version));
      }
      expect(refreshOpenSource).not.toHaveBeenCalled();
      await act(async () => hold.resolve());
      await vi.waitFor(() => expect(refreshOpenSource).toHaveBeenCalledTimes(2));
      expect(paint.mock.calls.map(call => call[1].current.version)).toEqual(["v2", "v3"]);
      expect(reloadPreview).not.toHaveBeenCalled();
    } finally {
      hold.resolve(); paint.mockRestore(); read.mockRestore();
      forgetSource(project, path); frame.remove(); player.reset();
    }
  });

  it("refreshes a rebased no-op even if its own SSE echo was already suppressed", async () => {
    const refreshFileViews = vi.fn();
    const refreshFileTree = vi.fn();
    const { options } = await mountCoordinator({ refreshFileViews, refreshFileTree });
    const path = "intro.html";
    const version = await studioFileContentVersion("Agent and human");
    markStudioWriteToken("origin");
    await act(async () => { handler?.({ projectId: "project-a", path, version, writeToken: "origin" }); });
    expect(options.reloadPreview).not.toHaveBeenCalled();
    await act(async () => {
      await acceptFileEditReceipt("project-a", path, "V1", "old projection", version, { rebased: true, changedPaths: [] });
    });
    expect(options.reloadPreview).toHaveBeenCalledExactlyOnceWith(path);
    expect(refreshFileViews).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: path }));
    expect(refreshFileTree).not.toHaveBeenCalled();
    await act(async () => {
      await acceptFileEditReceipt("project-a", path, "V1", "Agent and human", version, { rebased: true });
    });
    expect(options.reloadPreview).toHaveBeenCalledTimes(1);
  });

  it("delivers consecutive multi-file removals and suppresses a duplicate of the same commit", async () => {
    const { options } = await mountCoordinator();
    const first = { paths: ["a.html", "b.html"], version: '"deleted"', revision: "r1" };
    const next = { paths: ["c.html", "d.html"], version: '"deleted"', revision: "r2" };
    for (const payload of [first, next, next]) await act(async () => handler?.(payload));
    expect(options.refreshFileViews).toHaveBeenCalledTimes(2);
    expect(options.refreshFileViews).toHaveBeenLastCalledWith(next);
  });

  it("refreshes the preview only when the current file change needs a fallback", async () => {
    let refuseFirst!: (value: boolean) => void;
    const refreshFileViews = vi.fn()
      .mockReturnValueOnce(new Promise<boolean>(resolve => { refuseFirst = resolve; }))
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const { options } = await mountCoordinator({ refreshFileViews });
    const send = (version: string) => act(async () => handler?.({ path: "index.html", version }));
    await send("one");
    await send("two");
    await act(async () => refuseFirst(false));
    expect(options.reloadPreview).not.toHaveBeenCalled();
    await send("three");
    expect(options.reloadPreview).toHaveBeenCalledExactlyOnceWith("index.html");
  });

  it("keeps an owed preview fallback when a later file only changes another composition", async () => {
    let decline!: (applied: boolean) => void;
    const refreshFileViews = vi.fn()
      .mockReturnValueOnce(new Promise<boolean>(resolve => { decline = resolve; }))
      .mockReturnValue("unaffected");
    const { options } = await mountCoordinator({ refreshFileViews });
    await act(async () => handler?.({ path: "index.html" }));
    await act(async () => handler?.({ path: "unrelated.html" }));
    expect(options.reloadPreview).not.toHaveBeenCalled();
    await act(async () => decline(false));
    expect(options.reloadPreview).toHaveBeenCalledExactlyOnceWith("index.html");
  });

  it("still updates the intro when an overlapping outro update finishes in place", async () => {
    let finishIntro!: (applied: boolean) => void;
    const intro = new Promise<boolean>(resolve => { finishIntro = resolve; });
    const { options } = await mountCoordinator({
      refreshFileViews: vi.fn().mockReturnValueOnce(intro).mockResolvedValueOnce(true),
    });
    await act(async () => handler?.({ path: "intro.html" }));
    await act(async () => handler?.({ path: "outro.html" }));
    await act(async () => finishIntro(false));
    expect(options.reloadPreview).toHaveBeenCalledExactlyOnceWith("intro.html");
  });

  it("keeps a pending scene independent when another scene needs recovery", async () => {
    let failIntro!: (error: Error) => void;
    let finishOutro!: (applied: boolean) => void;
    const { options } = await mountCoordinator({
      refreshFileViews: vi.fn()
        .mockReturnValueOnce(new Promise<boolean>((_, reject) => { failIntro = reject; }))
        .mockReturnValueOnce(new Promise<boolean>(resolve => { finishOutro = resolve; })),
    });
    await act(async () => handler?.({ path: "intro.html" }));
    await act(async () => handler?.({ path: "outro.html" }));
    await act(async () => failIntro(new Error("source read failed")));
    expect(options.reloadPreview).toHaveBeenCalledExactlyOnceWith("intro.html");
    await act(async () => finishOutro(false));
    expect(vi.mocked(options.reloadPreview).mock.calls).toEqual([["intro.html"], ["outro.html"]]);
  });

  it("ignores an unsettled preview update after switching projects", async () => {
    let finish!: (applied: boolean) => void;
    const { options, rerender } = await mountCoordinator({
      refreshFileViews: () => new Promise<boolean>(resolve => { finish = resolve; }),
    });
    await act(async () => handler?.({ path: "intro.html" }));
    await rerender({ projectId: "project-b" });
    await act(async () => finish(false));
    expect(options.reloadPreview).not.toHaveBeenCalled();
  });

  describe("SSE reconnect recovery", () => {
    let source: EventTarget;
    let close: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      vi.stubGlobal("__HF_STUDIO_HOT_TEST_ADAPTER__", undefined);
      source = new EventTarget();
      close = vi.fn();
      vi.stubGlobal(
        "EventSource",
        class {
          addEventListener = source.addEventListener.bind(source);
          close = close;
        },
      );
    });

    const open = () =>
      act(async () => {
        source.dispatchEvent(new Event("open"));
      });
    const send = (payload: object) =>
      act(async () => {
        source.dispatchEvent(new MessageEvent("file-change", { data: JSON.stringify(payload) }));
      });

    it("switches a Vite development session from hot events to one cloud project stream", async () => {
      const hot = { on: vi.fn(), off: vi.fn() };
      vi.stubGlobal("__HF_STUDIO_HOT_TEST_ADAPTER__", hot);
      const connect = vi.fn(() => ({ addEventListener: source.addEventListener.bind(source), close }));
      vi.stubGlobal("EventSource", class { constructor() { return connect(); } });
      const onHistoryChanged = vi.fn();
      const { rerender } = await mountCoordinator({ onHistoryChanged });
      expect(hot.on).toHaveBeenCalledOnce();
      expect(connect).not.toHaveBeenCalled();
      await act(async () => setCachedCloudDisklessMode(true));
      expect(hot.off).toHaveBeenCalledOnce();
      expect(connect).toHaveBeenCalledOnce();
      await rerender({ activeCompPath: "intro.html" });
      await act(async () => {
        source.dispatchEvent(new MessageEvent("history-changed", { data: JSON.stringify({ projectId: "project-a" }) }));
      });
      expect(connect).toHaveBeenCalledOnce();
      expect(onHistoryChanged).toHaveBeenCalledOnce();
    });

    it("forwards this project's history events, including our own writes, to the history panel", async () => {
      const onHistoryChanged = vi.fn();
      const activity = vi.fn();
      const unsubscribe = subscribeProjectActivity(activity);
      const writeToken = "this-editor";
      markStudioWriteToken(writeToken);
      await mountCoordinator({ onHistoryChanged });
      try {
        await act(async () => {
          source.dispatchEvent(new MessageEvent("history-changed", {
            data: JSON.stringify({ projectId: "project-a", revision: "rev-2", historySeq: 2, writeToken }),
          }));
        });
        expect(onHistoryChanged).toHaveBeenCalledExactlyOnceWith(writeToken);
        expect(activity).toHaveBeenCalledExactlyOnceWith("project-a", "history-changed");
      } finally { unsubscribe(); }
    });

    it("ignores history-changed events for another project", async () => {
      const onHistoryChanged = vi.fn();
      await mountCoordinator({ onHistoryChanged });
      await act(async () => {
        source.dispatchEvent(
          new MessageEvent("history-changed", {
            data: JSON.stringify({ projectId: "project-b", revision: "rev-2", historySeq: 2 }),
          }),
        );
      });
      expect(onHistoryChanged).not.toHaveBeenCalled();
    });

    it("signals the history panel when the server confirms each subscription", async () => {
      const activity = vi.fn();
      const unsubscribe = subscribeProjectActivity(activity);
      try {
        await mountCoordinator();
        const ready = () => act(async () => {
          source.dispatchEvent(new MessageEvent("connected", { data: JSON.stringify({ projectId: "project-a" }) }));
        });
        await open();
        expect(activity).not.toHaveBeenCalled();
        await ready();
        await open();
        await ready();
        expect(activity.mock.calls).toEqual([
          ["project-a", "connected"], ["project-a", "reconnected"], ["project-a", "connected"],
        ]);
      } finally { unsubscribe(); }
    });

    it("delivers the held reconnect scope when a queued clean drain precedes React's commit", async () => {
      let finishAcceptance = () => {};
      const accepted = new Promise<void>((resolve) => {
        finishAcceptance = resolve;
      });
      const blockedAtSecondDrain: Array<ExternalFileChangeCoordinatorHandle["blocked"]> = [];
      const onAcceptedPersistedFileChange = vi.fn(() => finishAcceptance());
      const drainPendingChanges = vi.fn(async () => {
        if (drainPendingChanges.mock.calls.length === 1) {
          return { status: "failed" as const, error: new Error("save rejected") };
        }
        blockedAtSecondDrain.push(captured.handle?.blocked ?? null);
        return { status: "clean" as const };
      });
      const { captured, options } = await mountCoordinator({
        activeCompPath: "film.html",
        drainPendingChanges,
        onAcceptedPersistedFileChange,
        refreshFileTree: vi.fn(),
      });
      await open();
      await act(async () => {
        source.dispatchEvent(new Event("open"));
        source.dispatchEvent(
          new MessageEvent("file-change", {
            data: JSON.stringify({
              path: "scenes/nested.html",
              affectsPreview: false,
              affectedCompositions: ["scenes/nested.html"],
            }),
          }),
        );
        await accepted;
      });

      expect(blockedAtSecondDrain).toEqual([null]);
      expect(drainPendingChanges).toHaveBeenCalledTimes(2);
      expect(options.reloadPreview).toHaveBeenCalledOnce();
      expect(options.refreshFileViews).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "." }));
      expect(onAcceptedPersistedFileChange).toHaveBeenCalledExactlyOnceWith(".", null);
      expect(options.refreshFileTree).toHaveBeenCalledOnce();
      expect(captured.handle?.blocked).toBeNull();
    });

    it("waits for pending edits before refreshing Preview, SDK, thumbnails and tree on each reconnect", async () => {
      let finishDrain = () => {};
      const pendingEdit = new Promise<void>((resolve) => {
        finishDrain = resolve;
      });
      const { options } = await mountCoordinator({
        drainPendingChanges: vi.fn(async () => {
          await pendingEdit;
          return { status: "clean" as const };
        }),
        refreshFileTree: vi.fn(),
      });
      await open();
      expect(options.drainPendingChanges).not.toHaveBeenCalled();
      await open();
      expect(options.drainPendingChanges).toHaveBeenCalledOnce();
      expect(options.reloadPreview).not.toHaveBeenCalled();
      expect(options.refreshFileViews).not.toHaveBeenCalled();
      await act(async () => finishDrain());
      expect(options.reloadPreview).toHaveBeenCalledOnce();
      expect(options.refreshFileViews).toHaveBeenCalledWith(expect.objectContaining({ path: "." }));
      expect(options.onAcceptedPersistedFileChange).toHaveBeenCalledWith(".", null);
      expect(options.refreshFileTree).toHaveBeenCalledOnce();
      await open();
      expect(options.reloadPreview).toHaveBeenCalledTimes(2);
      expect(options.refreshFileViews).toHaveBeenCalledTimes(2);
      expect(options.onAcceptedPersistedFileChange).toHaveBeenCalledTimes(2);
      expect(options.refreshFileTree).toHaveBeenCalledTimes(2);
    });

    it("reloads every session for a project-directory change, not just the current composition", async () => {
      let finishDrain = () => {};
      const pendingEdit = new Promise<void>((resolve) => {
        finishDrain = resolve;
      });
      const { options } = await mountCoordinator({
        activeCompPath: "scenes/intro.html",
        drainPendingChanges: vi.fn(async () => {
          await pendingEdit;
          return { status: "clean" as const };
        }),
      });
      await act(async () => {
        source.dispatchEvent(
          new MessageEvent("file-change", {
            data: JSON.stringify({
              path: ".",
              projectId: "project-a",
              affectsPreview: true,
              affectedCompositions: null,
            }),
          }),
        );
      });
      expect(options.drainPendingChanges).toHaveBeenCalledOnce();
      expect(options.reloadPreview).not.toHaveBeenCalled();
      expect(options.refreshFileViews).not.toHaveBeenCalled();
      await act(async () => finishDrain());
      expect(options.reloadPreview).toHaveBeenCalledOnce();
      expect(options.refreshFileViews).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "." }));
      expect(options.onAcceptedPersistedFileChange).toHaveBeenCalledExactlyOnceWith(".", null);
    });

    it("holds a reconnect behind a persisted conflict until the user accepts the external file", async () => {
      const conflict = new StudioFileConflictError({
        filePath: "index.html",
        currentVersion: "v2",
        currentContent: "external",
        attemptedContent: "studio",
      });
      const { captured, options } = await mountCoordinator({
        drainPendingChanges: vi.fn(async () => ({ status: "conflict" as const, error: conflict })),
      });
      await open();
      await open();
      expect(options.persistConflictSnapshot).toHaveBeenCalledWith("project-a", conflict);
      expect(captured.handle?.blocked).toMatchObject({ status: "conflict", error: conflict });
      expect(options.reloadPreview).not.toHaveBeenCalled();
      expect(options.refreshFileViews).not.toHaveBeenCalled();
      expect(options.onAcceptedPersistedFileChange).not.toHaveBeenCalled();
      await act(async () => captured.handle?.useExternalFile());
      expect(options.discardPendingChanges).toHaveBeenCalledOnce();
      expect(options.reloadPreview).toHaveBeenCalledOnce();
      expect(options.refreshFileViews).toHaveBeenCalledWith(expect.objectContaining({ path: "." }));
    });

    it("reloads every session after navigation and when no composition is selected", async () => {
      const { options, rerender } = await mountCoordinator();
      await open();
      await rerender({ activeCompPath: "scenes/next.html" });
      await open();
      expect(options.refreshFileViews).toHaveBeenLastCalledWith(expect.objectContaining({ path: "." }));
      await rerender({ activeCompPath: null });
      await open();
      expect(options.refreshFileViews).toHaveBeenCalledTimes(2);
      expect(options.refreshFileViews).toHaveBeenLastCalledWith(expect.objectContaining({ path: "." }));
      expect(close).not.toHaveBeenCalled();
    });

    it("keeps a reconnect's project-wide reload when a file change queues behind it", async () => {
      let finishDrain = () => {};
      const pendingEdit = new Promise<void>((resolve) => {
        finishDrain = resolve;
      });
      const refreshFileViews = vi.fn();
      await mountCoordinator({
        refreshFileViews,
        drainPendingChanges: vi
          .fn()
          .mockImplementationOnce(async () => {
            await pendingEdit;
            return { status: "clean" as const };
          })
          .mockImplementation(async () => ({ status: "clean" as const })),
      });
      await send({ path: "notes.md", version: "n1" });
      await open();
      await open();
      await send({ path: "index.html", version: "v2" });
      await act(async () => finishDrain());
      expect(refreshFileViews.mock.calls.map(([payload]) => payload.path)).toEqual(["notes.md", "."]);
    });

    it("delivers a held reconnect's project-wide reload when a later change saves cleanly", async () => {
      const { options } = await mountCoordinator({
        drainPendingChanges: vi
          .fn()
          .mockResolvedValueOnce({ status: "failed" as const, error: new Error("offline") })
          .mockResolvedValue({ status: "clean" as const }),
        getPendingCandidate: () => ({ path: "script.js", content: "unsaved script" }),
        persistFailureSnapshot: vi.fn(async () => undefined),
      });
      await open();
      await open();
      expect(options.refreshFileViews).not.toHaveBeenCalled();
      await send({ path: "scenes/nested.html", version: "n1", affectsPreview: false });
      expect(options.refreshFileViews).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "." }));
      expect(options.reloadPreview).toHaveBeenCalledOnce();
      expect(options.onAcceptedPersistedFileChange).toHaveBeenCalledExactlyOnceWith(".", null);
    });

    it("keeps the unsaved draft of the file open in the code panel when a reconnect cannot save it", async () => {
      const failure = new Error("network unavailable");
      const persistFailureSnapshot = vi.fn(async () => undefined);
      const readProjectFile = vi.fn(async () => "disk script");
      const onUseExternalFile = vi.fn();
      const { captured, options } = await mountCoordinator({
        drainPendingChanges: vi.fn(async () => ({ status: "failed" as const, error: failure })),
        getPendingCandidate: () => ({ path: "script.js", content: "unsaved script" }),
        persistFailureSnapshot,
        readProjectFile,
        onUseExternalFile,
      });
      await open();
      await open();
      expect(captured.handle?.blocked).toMatchObject({
        status: "failed",
        path: "script.js",
        studioContent: "unsaved script",
      });
      expect(persistFailureSnapshot).toHaveBeenCalledExactlyOnceWith(
        "project-a",
        "script.js",
        "unsaved script",
        null,
        null,
        failure,
      );
      await act(async () => captured.handle?.useExternalFile());
      expect(readProjectFile).toHaveBeenCalledWith("script.js");
      expect(onUseExternalFile).toHaveBeenCalledWith("script.js", "disk script");
      expect(options.refreshFileViews).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "." }));
    });

    it("keeps the drafted file's recovery off another file's external version", async () => {
      const failure = new Error("network unavailable");
      const persistFailureSnapshot = vi.fn(async () => undefined);
      const { captured } = await mountCoordinator({
        drainPendingChanges: vi.fn(async () => ({ status: "failed" as const, error: failure })),
        getPendingCandidate: () => ({ path: "script.js", content: "unsaved script" }),
        persistFailureSnapshot,
      });
      await send({ path: "index.html", version: "v2", content: "agent html" });
      expect(persistFailureSnapshot).toHaveBeenCalledExactlyOnceWith(
        "project-a",
        "script.js",
        "unsaved script",
        null,
        null,
        failure,
      );
      expect(captured.handle?.blocked).toMatchObject({
        path: "script.js",
        payload: { path: "index.html" },
      });
    });

    it("keeps foreign project changes out of recovery", async () => {
      const { options } = await mountCoordinator();
      await open();
      await act(async () => {
        source.dispatchEvent(
          new MessageEvent("file-change", {
            data: JSON.stringify({ path: "index.html", projectId: "project-b", version: "v2" }),
          }),
        );
      });
      expect(options.drainPendingChanges).not.toHaveBeenCalled();
      await open();
      expect(options.reloadPreview).toHaveBeenCalledOnce();
    });

    it("uses the new project's owner when a reconnect arrives during the previous drain", async () => {
      let finishDrain = () => {};
      const pendingEdit = new Promise<void>((resolve) => {
        finishDrain = resolve;
      });
      const first = {
        drainPendingChanges: vi.fn(async () => {
          await pendingEdit;
          return { status: "clean" as const };
        }),
        reloadPreview: vi.fn(),
        refreshFileViews: vi.fn(),
        onAcceptedPersistedFileChange: vi.fn(),
      };
      const { rerender } = await mountCoordinator(first);
      await open();
      await open();
      const next = {
        projectId: "project-b",
        activeCompPath: "scenes/next.html",
        drainPendingChanges: vi.fn(async () => ({ status: "clean" as const })),
        reloadPreview: vi.fn(),
        refreshFileViews: vi.fn(),
        onAcceptedPersistedFileChange: vi.fn(),
      };
      await rerender(next);
      await open();
      expect(next.drainPendingChanges).not.toHaveBeenCalled();
      await act(async () => finishDrain());
      expect(first.drainPendingChanges).toHaveBeenCalledOnce();
      expect(first.reloadPreview).not.toHaveBeenCalled();
      expect(first.refreshFileViews).not.toHaveBeenCalled();
      expect(first.onAcceptedPersistedFileChange).not.toHaveBeenCalled();
      expect(next.drainPendingChanges).toHaveBeenCalledOnce();
      expect(next.reloadPreview).toHaveBeenCalledOnce();
      expect(next.refreshFileViews).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "." }));
      expect(next.onAcceptedPersistedFileChange).toHaveBeenCalledExactlyOnceWith(".", null);
    });

    it("persists a queued reconnect conflict with the new project's owner", async () => {
      let finishDrain = () => {};
      const pendingEdit = new Promise<void>((resolve) => {
        finishDrain = resolve;
      });
      const first = {
        drainPendingChanges: vi.fn(async () => {
          await pendingEdit;
          return { status: "clean" as const };
        }),
        persistConflictSnapshot: vi.fn(async () => undefined),
        reloadPreview: vi.fn(),
        refreshFileViews: vi.fn(),
      };
      const { captured, rerender } = await mountCoordinator(first);
      await open();
      await open();
      const conflict = new StudioFileConflictError({
        filePath: "scenes/next.html",
        currentVersion: "v2",
        currentContent: "external",
        attemptedContent: "studio",
      });
      const next = {
        projectId: "project-b",
        activeCompPath: "scenes/next.html",
        drainPendingChanges: vi.fn(async () => ({ status: "conflict" as const, error: conflict })),
        persistConflictSnapshot: vi.fn(async () => undefined),
        reloadPreview: vi.fn(),
        refreshFileViews: vi.fn(),
      };
      await rerender(next);
      await open();
      await act(async () => finishDrain());
      expect(next.drainPendingChanges).toHaveBeenCalledOnce();
      expect(next.persistConflictSnapshot).toHaveBeenCalledExactlyOnceWith("project-b", conflict);
      expect(first.persistConflictSnapshot).not.toHaveBeenCalled();
      expect(first.reloadPreview).not.toHaveBeenCalled();
      expect(first.refreshFileViews).not.toHaveBeenCalled();
      expect(next.reloadPreview).not.toHaveBeenCalled();
      expect(next.refreshFileViews).not.toHaveBeenCalled();
      expect(captured.handle?.blocked).toMatchObject({ status: "conflict", error: conflict });
    });

    it.each([
      { label: "the project changes", projectId: "project-b", activeCompPath: "index.html" },
      { label: "the project is left", projectId: null, activeCompPath: null },
    ])("drops queued old-scope changes when $label", async ({ projectId, activeCompPath }) => {
      let finishDrain = () => {};
      const pendingEdit = new Promise<void>((resolve) => {
        finishDrain = resolve;
      });
      const first = {
        drainPendingChanges: vi.fn(async () => {
          await pendingEdit;
          return { status: "clean" as const };
        }),
        reloadPreview: vi.fn(),
        refreshFileViews: vi.fn(),
      };
      const { rerender } = await mountCoordinator(first);
      await open();
      await open();
      await open();
      const next = {
        projectId,
        activeCompPath,
        drainPendingChanges: vi.fn(async () => ({ status: "clean" as const })),
        reloadPreview: vi.fn(),
        refreshFileViews: vi.fn(),
      };
      await rerender(next);
      await act(async () => finishDrain());
      expect(first.drainPendingChanges).toHaveBeenCalledOnce();
      expect(next.drainPendingChanges).not.toHaveBeenCalled();
      expect(first.reloadPreview).not.toHaveBeenCalled();
      expect(first.refreshFileViews).not.toHaveBeenCalled();
      expect(next.reloadPreview).not.toHaveBeenCalled();
      expect(next.refreshFileViews).not.toHaveBeenCalled();
    });

    it("still refreshes the tree for a queued outside change after switching compositions", async () => {
      let finishDrain = () => {};
      const pendingEdit = new Promise<void>((resolve) => {
        finishDrain = resolve;
      });
      const refreshFileTree = vi.fn();
      const onAcceptedPersistedFileChange = vi.fn();
      const { rerender } = await mountCoordinator({
        drainPendingChanges: vi.fn(async () => {
          await pendingEdit;
          return { status: "clean" as const };
        }),
        refreshFileTree,
        onAcceptedPersistedFileChange,
      });
      await send({ path: "index.html", content: "external", version: "v2" });
      await send({ path: "scenes/old.html", content: "agent", version: "v3" });
      await rerender({ activeCompPath: "scenes/next.html" });
      await act(async () => finishDrain());
      expect(onAcceptedPersistedFileChange.mock.calls.map(([path]) => path)).toContain(
        "scenes/old.html",
      );
      expect(refreshFileTree).toHaveBeenCalled();
    });

    it("ignores reconnects after leaving the active project", async () => {
      const { options, rerender } = await mountCoordinator();
      await open();
      await rerender({ projectId: null });
      await open();
      expect(options.drainPendingChanges).not.toHaveBeenCalled();
      expect(options.reloadPreview).not.toHaveBeenCalled();
    });
  });

  it("drains before reloading Preview and SDK exactly once", async () => {
    const order: string[] = [];
    const { captured } = await mountCoordinator({
      drainPendingChanges: async () => {
        order.push("drain");
        return { status: "clean" };
      },
      onAcceptedPersistedFileChange: () => order.push("thumbnail"),
      reloadPreview: () => order.push("preview"),
      refreshFileViews: () => { order.push("sdk"); },
      refreshFileTree: () => {
        order.push("tree");
      },
    });
    await act(async () => handler?.({ path: "index.html", content: "external", version: "v2" }));
    expect(order).toEqual(["drain", "thumbnail", "sdk", "preview", "tree"]);
    expect(captured.handle?.blocked).toBeNull();
  });

  it("keeps one file-change subscription across re-renders and delivers to the latest callbacks", async () => {
    const on = vi.fn((_event: string, next: HotHandler) => void (handler = next));
    vi.stubGlobal("__HF_STUDIO_HOT_TEST_ADAPTER__", { on, off: vi.fn() });
    const { options } = await mountCoordinator();
    on.mockClear();
    const root = createRoot(document.createElement("div"));
    roots.push(root);
    function Probe({ onAccepted }: { onAccepted: () => void }) {
      useExternalFileChangeCoordinator(acceptingFileViews({ ...options, onAcceptedPersistedFileChange: onAccepted }));
      return null;
    }
    const latest = vi.fn();
    await act(async () => root.render(<Probe onAccepted={vi.fn()} />));
    await act(async () => root.render(<Probe onAccepted={latest} />));
    await act(async () => handler?.({ path: "index.html", content: "external", version: "v2" }));
    expect(on).toHaveBeenCalledOnce();
    expect(latest).toHaveBeenCalledOnce();
  });

  // The file tree (useFileTree) is only ever refreshed from Studio's own file
  // operations (create/delete/rename/upload) — never on an external change.
  // Without this call, an agent removing or replacing a composition updates
  // the preview and the SDK session but leaves the listing stale forever.
  it("refreshes the file tree on an accepted external change", async () => {
    const refreshFileTree = vi.fn();
    await mountCoordinator({ refreshFileTree });
    await act(async () => handler?.({ path: "index.html", content: "external", version: "v2" }));
    expect(refreshFileTree).toHaveBeenCalledOnce();
  });

  it("refreshes the file tree but not Preview for a file the preview never loaded", async () => {
    const order: string[] = [];
    await mountCoordinator({
      reloadPreview: () => order.push("preview"),
      refreshFileViews: () => { order.push("sdk"); },
      refreshFileTree: () => {
        order.push("tree");
      },
    });
    await act(async () =>
      handler?.({ path: "notes.md", content: "notes", version: "v1", affectsPreview: false }),
    );
    expect(order).toEqual(["sdk", "tree"]);
  });

  it("still reloads Preview when a notes change replaces a waiting film change", async () => {
    let release = () => {};
    const inFlight = new Promise<void>((resolve) => (release = resolve));
    const reloadPreview = vi.fn();
    const refreshFileViews = vi.fn();
    const onAcceptedPersistedFileChange = vi.fn();
    let drains = 0;
    await mountCoordinator({
      reloadPreview,
      refreshFileViews,
      onAcceptedPersistedFileChange,
      drainPendingChanges: async () => {
        if (drains++ === 0) await inFlight;
        return { status: "clean" as const };
      },
    });
    await act(async () => handler?.({ path: "index.html", content: "a", version: "v1" }));
    await act(async () =>
      handler?.({
        path: "scene.html",
        content: "b",
        version: "v2",
        affectedCompositions: ["scene.html"],
      }),
    );
    await act(async () =>
      handler?.({ path: "notes.md", content: "c", version: "v3", affectsPreview: false }),
    );
    await act(async () => release());
    expect(reloadPreview).toHaveBeenCalledTimes(2);
    expect(refreshFileViews).toHaveBeenLastCalledWith(expect.objectContaining({ path: "scene.html", paths: ["scene.html", "notes.md"] }));
    expect(onAcceptedPersistedFileChange).toHaveBeenLastCalledWith("scene.html", ["scene.html"]);
  });

  it("keeps a waiting head edit's thumbnail refresh when a later write replaces it", async () => {
    let release = () => {};
    const inFlight = new Promise<void>((resolve) => (release = resolve));
    const onAcceptedPersistedFileChange = vi.fn();
    let drains = 0;
    await mountCoordinator({
      onAcceptedPersistedFileChange,
      drainPendingChanges: async () => {
        if (drains++ === 0) await inFlight;
        return { status: "clean" as const };
      },
    });
    await act(async () => handler?.({ path: "other.html", content: "a", version: "v1" }));
    await act(async () => handler?.({ path: "index.html", content: "b", version: "v2" }));
    await act(async () =>
      handler?.({
        path: "index.html",
        content: "c",
        version: "v3",
        affectedCompositions: ["index.html"],
      }),
    );
    await act(async () => release());
    expect(onAcceptedPersistedFileChange).toHaveBeenLastCalledWith("index.html", null);
  });

  it("keeps a head edit's thumbnail refresh through a conflict that a later write replaces", async () => {
    const onAcceptedPersistedFileChange = vi.fn();
    const conflict = new StudioFileConflictError({
      filePath: "index.html",
      currentVersion: "v1",
      currentContent: "theirs",
      attemptedContent: "mine",
    });
    const { captured } = await mountCoordinator({
      onAcceptedPersistedFileChange,
      drainPendingChanges: async () => ({ status: "conflict" as const, error: conflict }),
    });
    await act(async () => handler?.({ path: "index.html", content: "head", version: "v1" }));
    await act(async () =>
      handler?.({
        path: "index.html",
        content: "body",
        version: "v2",
        affectedCompositions: ["index.html"],
      }),
    );
    await act(async () => captured.handle?.useExternalFile());
    expect(onAcceptedPersistedFileChange).toHaveBeenLastCalledWith("index.html", null);
  });

  it("keeps a held head edit's thumbnail refresh when a later write saves cleanly", async () => {
    const onAcceptedPersistedFileChange = vi.fn();
    const conflict = new StudioFileConflictError({
      filePath: "index.html",
      currentVersion: "v1",
      currentContent: "theirs",
      attemptedContent: "mine",
    });
    let drains = 0;
    await mountCoordinator({
      onAcceptedPersistedFileChange,
      drainPendingChanges: async () =>
        drains++ === 0
          ? { status: "conflict" as const, error: conflict }
          : { status: "clean" as const },
    });
    await act(async () => handler?.({ path: "index.html", content: "head", version: "v1" }));
    await act(async () =>
      handler?.({
        path: "index.html",
        content: "body",
        version: "v2",
        affectedCompositions: ["index.html"],
      }),
    );
    expect(onAcceptedPersistedFileChange).toHaveBeenLastCalledWith("index.html", null);
  });

  it("does not refresh the tree for a suppressed self-write echo", async () => {
    const refreshFileTree = vi.fn();
    await mountCoordinator({ refreshFileTree });
    markStudioWriteToken("studio-write-1");
    await act(async () =>
      handler?.({
        path: "index.html",
        content: "studio",
        version: "v2",
        writeToken: "studio-write-1",
      }),
    );
    expect(refreshFileTree).not.toHaveBeenCalled();
  });

  it("is optional — an accepted change with no refreshFileTree collaborator does not throw", async () => {
    const { captured } = await mountCoordinator({ refreshFileTree: undefined });
    await act(async () => handler?.({ path: "index.html", content: "external", version: "v2" }));
    expect(captured.handle?.blocked).toBeNull();
  });

  it("refreshes thumbnails once but suppresses Preview reload for an exact Studio write", async () => {
    const drainPendingChanges = vi.fn(async () => ({ status: "clean" as const }));
    const reloadPreview = vi.fn();
    const refreshFileViews = vi.fn();
    const onAcceptedPersistedFileChange = vi.fn();
    await mountCoordinator({
      drainPendingChanges,
      reloadPreview,
      refreshFileViews,
      onAcceptedPersistedFileChange,
    });
    markStudioWriteToken("studio-write-1");
    const payload = {
      path: "index.html",
      content: "studio",
      version: "v2",
      writeToken: "studio-write-1",
    };
    await act(async () => handler?.(payload));
    await act(async () => handler?.(payload));
    expect(drainPendingChanges).not.toHaveBeenCalled();
    expect(reloadPreview).not.toHaveBeenCalled();
    expect(refreshFileViews).not.toHaveBeenCalled();
    expect(onAcceptedPersistedFileChange).toHaveBeenCalledOnce();
    expect(onAcceptedPersistedFileChange).toHaveBeenCalledWith("index.html", null, undefined);
  });

  it("accepts a matching content echo without a write token and suppresses every reload", async () => {
    const drainPendingChanges = vi.fn(async () => ({ status: "clean" as const }));
    const reloadPreview = vi.fn();
    const refreshFileViews = vi.fn();
    const onAcceptedPersistedFileChange = vi.fn();
    await mountCoordinator({
      drainPendingChanges,
      reloadPreview,
      refreshFileViews,
      onAcceptedPersistedFileChange,
    });
    markSelfWrite("index.html", "studio content");

    await act(async () =>
      handler?.({ path: "index.html", content: "studio content", version: "v2" }),
    );

    expect(onAcceptedPersistedFileChange).toHaveBeenCalledOnce();
    expect(onAcceptedPersistedFileChange).toHaveBeenCalledWith("index.html", null, undefined);
    expect(drainPendingChanges).not.toHaveBeenCalled();
    expect(reloadPreview).not.toHaveBeenCalled();
    expect(refreshFileViews).not.toHaveBeenCalled();
  });

  it("does not suppress a racing external write by path alone", async () => {
    const pendingTimelineEditPathRef = { current: new Set(["index.html"]) };
    const drainPendingChanges = vi.fn(async () => ({ status: "clean" as const }));
    const reloadPreview = vi.fn();
    const refreshFileViews = vi.fn();
    await mountCoordinator({
      pendingTimelineEditPathRef,
      drainPendingChanges,
      reloadPreview,
      refreshFileViews,
    });
    await act(async () => handler?.({ path: "index.html", content: "agent edit", version: "v2" }));
    expect(pendingTimelineEditPathRef.current).not.toContain("index.html");
    expect(drainPendingChanges).toHaveBeenCalledOnce();
    expect(reloadPreview).toHaveBeenCalledOnce();
    expect(refreshFileViews).toHaveBeenCalledOnce();
  });

  it("blocks both reloads and retains a complete conflict", async () => {
    const conflict = new StudioFileConflictError({
      filePath: "index.html",
      currentVersion: "v2",
      currentContent: "external",
      attemptedContent: "studio",
    });
    const persistConflictSnapshot = vi.fn(async () => undefined);
    const onAcceptedPersistedFileChange = vi.fn();
    const { captured, options } = await mountCoordinator({
      drainPendingChanges: async () => ({ status: "conflict", error: conflict }),
      persistConflictSnapshot,
      onAcceptedPersistedFileChange,
    });
    await act(async () => handler?.({ path: "index.html", content: "external", version: "v2" }));
    expect(persistConflictSnapshot).toHaveBeenCalledWith("project-a", conflict);
    expect(captured.handle?.blocked).toMatchObject({ status: "conflict", error: conflict });
    expect(options.reloadPreview).not.toHaveBeenCalled();
    expect(options.refreshFileViews).not.toHaveBeenCalled();
    expect(onAcceptedPersistedFileChange).not.toHaveBeenCalled();

    await act(async () => captured.handle?.useExternalFile());
    expect(onAcceptedPersistedFileChange).toHaveBeenCalledOnce();
    expect(options.reloadPreview).toHaveBeenCalledOnce();
    expect(options.refreshFileViews).toHaveBeenCalledOnce();
  });

  it("serializes drains and processes stashed events", async () => {
    const drains: Array<(result: { status: "clean" }) => void> = [];
    const { options } = await mountCoordinator({
      drainPendingChanges: () => new Promise((resolve) => drains.push(resolve)),
    });
    act(() => {
      handler?.({ path: "index.html", content: "first", version: "v2" });
      handler?.({ path: "index.html", content: "second", version: "v3" });
    });
    expect(drains).toHaveLength(1);
    await act(async () => drains[0]?.({ status: "clean" }));
    expect(options.reloadPreview).toHaveBeenCalledOnce();
    await act(async () => {});
    expect(drains).toHaveLength(2);
    await act(async () => drains[1]?.({ status: "clean" }));
    expect(options.reloadPreview).toHaveBeenCalledTimes(2);
    expect(options.refreshFileViews).toHaveBeenCalledTimes(2);
  });

  it("restores a durable unresolved conflict after remount", async () => {
    const { captured } = await mountCoordinator({
      recoveryFilePath: "index.html",
      loadConflictSnapshot: vi.fn(async () => ({
        kind: "conflict" as const,
        projectId: "project-a",
        filePath: "index.html",
        externalVersion: "v2",
        externalContent: "external",
        studioContent: "studio",
        createdAt: 100,
      })),
    });
    await vi.waitFor(() => expect(captured.handle?.blocked?.status).toBe("conflict"));
    expect(captured.handle?.blocked).toMatchObject({
      error: { currentContent: "external", attemptedContent: "studio" },
    });
  });

  it("retains the final local candidate when a drain fails", async () => {
    const failure = new Error("network unavailable");
    const persistFailureSnapshot = vi.fn(async () => undefined);
    const deleteConflictSnapshot = vi.fn(async () => undefined);
    const onAcceptedPersistedFileChange = vi.fn();
    const { captured } = await mountCoordinator({
      drainPendingChanges: vi
        .fn()
        .mockResolvedValueOnce({ status: "failed" as const, error: failure })
        .mockResolvedValueOnce({ status: "clean" as const }),
      getPendingCandidate: () => ({ path: "index.html", content: "final local candidate" }),
      persistFailureSnapshot,
      deleteConflictSnapshot,
      onAcceptedPersistedFileChange,
    });
    await act(async () => handler?.({ path: "index.html" }));
    expect(captured.handle?.blocked).toMatchObject({
      status: "failed",
      error: failure,
      studioContent: "final local candidate",
    });
    expect(persistFailureSnapshot).toHaveBeenCalledWith(
      "project-a",
      "index.html",
      "final local candidate",
      null,
      null,
      failure,
    );
    expect(onAcceptedPersistedFileChange).not.toHaveBeenCalled();
    await act(async () => captured.handle?.retry());
    expect(deleteConflictSnapshot).toHaveBeenCalledWith("project-a", "index.html");
    expect(onAcceptedPersistedFileChange).toHaveBeenCalledOnce();
  });

  it("keeps the failed draft blocked, owing both files, when deleting its snapshot fails", async () => {
    const deleteConflictSnapshot = vi.fn(async () => {
      throw new Error("delete failed");
    });
    const { captured } = await mountCoordinator({
      drainPendingChanges: vi
        .fn()
        .mockResolvedValueOnce({ status: "failed" as const, error: new Error("offline") })
        .mockResolvedValueOnce({ status: "clean" as const }),
      getPendingCandidate: () => ({ path: "scene.html", content: "studio" }),
      deleteConflictSnapshot,
    });
    await act(async () =>
      handler?.({ path: "scene.html", content: "scene-external", version: "s1" }),
    );
    await act(async () =>
      handler?.({ path: "index.html", content: "index-external", version: "i1" }),
    );
    expect(captured.handle?.blocked).toMatchObject({
      status: "failed",
      path: "scene.html",
      payload: { path: "." },
    });
    expect(deleteConflictSnapshot).toHaveBeenCalledExactlyOnceWith("project-a", "scene.html");
  });

  it("keeps a failed draft's snapshot when a clean save was for another file", async () => {
    const deleteConflictSnapshot = vi.fn(async () => undefined);
    let candidate = { path: "script.js", content: "unsaved script" };
    const { captured } = await mountCoordinator({
      drainPendingChanges: vi
        .fn()
        .mockResolvedValueOnce({ status: "failed" as const, error: new Error("offline") })
        .mockResolvedValue({ status: "clean" as const }),
      getPendingCandidate: () => candidate,
      persistFailureSnapshot: vi.fn(async () => undefined),
      deleteConflictSnapshot,
    });
    await act(async () => handler?.({ path: "index.html", version: "v1" }));
    expect(captured.handle?.blocked).toMatchObject({ status: "failed", path: "script.js" });
    candidate = { path: "style.css", content: "saved style" };
    await act(async () => handler?.({ path: "index.html", version: "v2" }));
    expect(deleteConflictSnapshot).not.toHaveBeenCalled();
  });

  it("keeps a restored draft's snapshot when an unrelated change saves cleanly", async () => {
    const deleteConflictSnapshot = vi.fn(async () => undefined);
    const { captured, options } = await mountCoordinator({
      recoveryFilePath: "script.js",
      deleteConflictSnapshot,
      loadConflictSnapshot: vi.fn(async () => ({
        kind: "failed" as const,
        projectId: "project-a",
        filePath: "script.js",
        externalVersion: null,
        externalContent: null,
        studioContent: "recover me",
        failureMessage: "network unavailable",
        createdAt: 100,
      })),
    });
    await vi.waitFor(() => expect(captured.handle?.blocked?.status).toBe("failed"));
    await act(async () => handler?.({ path: "index.html", version: "v2" }));
    expect(deleteConflictSnapshot).not.toHaveBeenCalled();
    expect(options.refreshFileViews).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "index.html" }));
  });

  it("reloads the held change's scope too when Keep Studio settles a held conflict", async () => {
    const conflict = new StudioFileConflictError({
      filePath: "film.html",
      currentVersion: "v2",
      currentContent: "external",
      attemptedContent: "studio",
    });
    const { captured, options } = await mountCoordinator({
      drainPendingChanges: vi.fn(async () => ({ status: "conflict" as const, error: conflict })),
    });
    await act(async () => handler?.({ path: "film.html", version: "v2" }));
    await act(async () =>
      handler?.({
        path: "scenes/nested.html",
        version: "n1",
        affectedCompositions: ["scenes/nested.html"],
      }),
    );
    await act(async () => captured.handle?.keepStudioFile());
    expect(options.overwriteConflict).toHaveBeenCalledWith(conflict);
    expect(options.refreshFileViews).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "." }));
    expect(options.onAcceptedPersistedFileChange).toHaveBeenCalledExactlyOnceWith(".", null);
  });

  it("names the conflicting file when its conflict snapshot cannot be saved", async () => {
    const conflict = new StudioFileConflictError({
      filePath: "script.js",
      currentVersion: "v2",
      currentContent: "external",
      attemptedContent: "studio",
    });
    const { captured } = await mountCoordinator({
      drainPendingChanges: vi.fn(async () => ({ status: "conflict" as const, error: conflict })),
      persistConflictSnapshot: vi.fn(async () => {
        throw new Error("storage full");
      }),
    });
    await act(async () => handler?.({ path: "index.html", version: "v2" }));
    expect(captured.handle?.blocked).toMatchObject({
      status: "failed",
      path: "script.js",
      studioContent: "studio",
    });
  });

  it("restores and overwrites from a durable failed draft", async () => {
    const overwriteConflict = vi.fn(async () => undefined);
    const onAcceptedPersistedFileChange = vi.fn();
    const { captured } = await mountCoordinator({
      recoveryFilePath: "index.html",
      overwriteConflict,
      onAcceptedPersistedFileChange,
      loadConflictSnapshot: vi.fn(async () => ({
        kind: "failed" as const,
        projectId: "project-a",
        filePath: "index.html",
        externalVersion: "v2",
        externalContent: "external",
        studioContent: "recover me",
        failureMessage: "network unavailable",
        createdAt: 100,
      })),
    });
    await vi.waitFor(() => expect(captured.handle?.blocked?.status).toBe("failed"));
    expect(captured.handle?.blocked).toMatchObject({
      studioContent: "recover me",
      recovered: true,
    });
    await act(async () => captured.handle?.keepStudioFile());
    expect(overwriteConflict).toHaveBeenCalledWith(
      expect.objectContaining({ attemptedContent: "recover me", currentVersion: "v2" }),
    );
    expect(onAcceptedPersistedFileChange).not.toHaveBeenCalled();

    markStudioWriteToken("keep-studio-write");
    await act(async () =>
      handler?.({
        path: "index.html",
        content: "recover me",
        version: "v3",
        writeToken: "keep-studio-write",
      }),
    );
    expect(onAcceptedPersistedFileChange).toHaveBeenCalledOnce();
  });

  it("refreshes a replaced asset when its write coalesces with a composition edit", async () => {
    const drains: Array<(result: { status: "clean" }) => void> = [];
    const reloadPreview = vi.fn();
    const store = usePlayerStore.getState();
    const revision = () => mediaThumbnailRevisionOf(usePlayerStore.getState().thumbnailRevisions, "assets/clip.mp4");
    const before = revision();
    const onAcceptedPersistedFileChange = vi.fn((path: string, compositions: readonly string[] | null) => {
      store.bumpThumbnailRevisions(compositions, path);
    });
    await mountCoordinator({
      drainPendingChanges: vi.fn(
        () => new Promise<{ status: "clean" }>((resolve) => drains.push(resolve)),
      ),
      reloadPreview,
      onAcceptedPersistedFileChange,
    });

    // Fire three events in rapid succession (simulates generator + check + snapshot)
    act(() => {
      handler?.({ path: "index.html", content: "write-1", version: "v1" });
      handler?.({ path: "index.html", content: "write-2", version: "v2" });
      handler?.({ path: "assets/clip.mp4", content: "write-3", version: "v3" });
    });

    // Only one drain runs — events 2 and 3 are stashed for a combined delivery
    expect(drains).toHaveLength(1);

    // Complete the first drain — triggers reload, then stashed event starts a second drain
    await act(async () => drains[0]?.({ status: "clean" }));
    expect(reloadPreview).toHaveBeenCalledOnce();
    expect(revision()).toBe(before);
    await act(async () => {});
    expect(drains).toHaveLength(2);

    // Complete the second drain — processes the final write
    await act(async () => drains[1]?.({ status: "clean" }));
    expect(reloadPreview).toHaveBeenCalledTimes(2);
    expect(onAcceptedPersistedFileChange).toHaveBeenLastCalledWith(".", null);
    expect(revision()).toBe(before + 1);
  });

  describe("SSE-shaped deliveries", () => {
    const sseDelivery = (payload: unknown) =>
      new MessageEvent("file-change", { data: JSON.stringify(payload) });

    it("suppresses every reload for Studio's own write", async () => {
      const drainPendingChanges = vi.fn(async () => ({ status: "clean" as const }));
      const reloadPreview = vi.fn();
      const onAcceptedPersistedFileChange = vi.fn();
      await mountCoordinator({ drainPendingChanges, reloadPreview, onAcceptedPersistedFileChange });
      markStudioWriteToken("studio-write-1");

      await act(async () =>
        handler?.(sseDelivery({ path: "index.html", fileVersions: { "index.html": "v2" }, writeToken: "studio-write-1" })),
      );

      expect(drainPendingChanges).not.toHaveBeenCalled();
      expect(reloadPreview).not.toHaveBeenCalled();
      expect(onAcceptedPersistedFileChange).toHaveBeenCalledWith("index.html", null, { token: "studio-write-1", version: "v2" });
    });

    it("hands the server's affected compositions to the thumbnail refresh", async () => {
      const onAcceptedPersistedFileChange = vi.fn();
      await mountCoordinator({ onAcceptedPersistedFileChange });

      await act(async () =>
        handler?.(
          sseDelivery({
            path: "compositions/scene-a.html",
            version: "v3",
            affectedCompositions: ["index.html", "compositions/scene-a.html"],
          }),
        ),
      );
      await act(async () =>
        handler?.(
          sseDelivery({ path: "assets/logo.svg", version: "v4", affectedCompositions: "all" }),
        ),
      );

      expect(onAcceptedPersistedFileChange).toHaveBeenNthCalledWith(
        1,
        "compositions/scene-a.html",
        ["index.html", "compositions/scene-a.html"],
      );
      expect(onAcceptedPersistedFileChange).toHaveBeenNthCalledWith(2, "assets/logo.svg", null);
    });

    it("does not treat a delayed self echo as the latest source after a peer event", async () => {
      const onAcceptedPersistedFileChange = vi.fn();
      const onFileVersionNotice = vi.fn();
      await mountCoordinator({ onAcceptedPersistedFileChange, onFileVersionNotice });
      markStudioWriteToken("delayed-self");
      await act(async () => handler?.(sseDelivery({ path: "index.html", fileVersions: { "index.html": "v3" }, writeToken: "another-tab" })));
      await act(async () => handler?.(sseDelivery({ path: "index.html", fileVersions: { "index.html": "v2" }, writeToken: "delayed-self" })));
      expect(onAcceptedPersistedFileChange).toHaveBeenLastCalledWith("index.html", null, undefined);
      expect(onFileVersionNotice.mock.calls).toEqual([[undefined, ["index.html"]], ["delayed-self", ["index.html"]]]);
    });

    it("reloads once when one watcher event reaches two subscribers", async () => {
      const reloadPreview = vi.fn();
      await mountCoordinator({ reloadPreview });

      const external = { path: "index.html", version: "v2" };
      await act(async () => handler?.(sseDelivery(external)));
      await act(async () => handler?.(sseDelivery(external)));

      expect(reloadPreview).toHaveBeenCalledOnce();
    });

    it("still reloads for a genuinely external write", async () => {
      const reloadPreview = vi.fn();
      await mountCoordinator({ reloadPreview });

      await act(async () => handler?.(sseDelivery({ path: "index.html", version: "v9" })));

      expect(reloadPreview).toHaveBeenCalledOnce();
    });

    it("drops an unparseable delivery instead of throwing", async () => {
      const reloadPreview = vi.fn();
      await mountCoordinator({ reloadPreview });

      await act(async () => handler?.(new MessageEvent("file-change", { data: "not json" })));

      expect(reloadPreview).not.toHaveBeenCalled();
    });
  });

  // `/api/events` is one connection per SERVER (CLI host), not per project — a
  // tab left open from a `preview` run whose port was later reused by a
  // different project's `preview` shares this stream with it. Both projects
  // commonly use the same default composition path, so without the filter a
  // stale tab reloads its preview and re-reads its own composition on every
  // save the OTHER project makes.
  describe("cross-project deliveries on a shared connection", () => {
    it("ignores a delivery whose projectId does not match this tab's", async () => {
      const drainPendingChanges = vi.fn(async () => ({ status: "clean" as const }));
      const reloadPreview = vi.fn();
      const refreshFileViews = vi.fn();
      await mountCoordinator({ drainPendingChanges, reloadPreview, refreshFileViews });

      await act(async () =>
        handler?.({
          path: "index.html",
          content: "other project",
          version: "v9",
          projectId: "project-b",
        }),
      );

      expect(drainPendingChanges).not.toHaveBeenCalled();
      expect(reloadPreview).not.toHaveBeenCalled();
      expect(refreshFileViews).not.toHaveBeenCalled();
    });

    it("still reloads for a delivery whose projectId matches this tab's", async () => {
      const reloadPreview = vi.fn();
      await mountCoordinator({ reloadPreview });

      await act(async () =>
        handler?.({
          path: "index.html",
          content: "same project",
          version: "v9",
          projectId: "project-a",
        }),
      );

      expect(reloadPreview).toHaveBeenCalledOnce();
    });

    it("still reloads when projectId is absent (older server, one release of skew)", async () => {
      const reloadPreview = vi.fn();
      await mountCoordinator({ reloadPreview });

      await act(async () =>
        handler?.({ path: "index.html", content: "no project id", version: "v9" }),
      );

      expect(reloadPreview).toHaveBeenCalledOnce();
    });

    it("derives shared thumbnail keys from an ordered root patch and invalidates conservatively when its base is absent", async () => {
      const project = "project-a", path = "index.html", scene = "compositions/intro.html";
      const content = "<html><head>style1</head><body>aaa</body></html>";
      const digest = async (head: string) => (await studioFileContentVersion(head)).slice(8, 20);
      const oldHead = await digest("style1");
      const newHead = await digest("style2");
      const sceneKey = (hash: string) => 'scene-v1|shared:' + hash + ':assets';
      const base = '"patch:base"';
      setCachedProjectRevision(project, "revision", {
        [path]: base + '|shared:' + oldHead + ':assets', [scene]: sceneKey(oldHead),
      });
      await mountCoordinator();
      const deliver = async (where: string, insert: string, version: string) => {
        const id = 'token-' + version;
        markStudioWriteToken(id);
        await act(async () => handler?.({
          projectId: project, fileVersions: { [path]: version }, paths: [path], writeToken: id,
          ordered: { fromRevision: "r1", historySeq: 1, steps: [{id, patches: [
            {path, from: base, to: version, patch: [[content.indexOf(where), where.length, insert]]},
          ]}] },
        }));
      };
      rememberSource(project, path, { content, version: base });
      try {
        await deliver("aaa", "bbb", "body-version");
        expect(getCompositionCacheRevision(project, scene)).toBe(sceneKey(oldHead));
        await deliver("style1", "style2", "head-version");
        await vi.waitFor(() => expect(getCompositionCacheRevision(project, scene)).toBe(sceneKey(newHead)));
        forgetSource(project, path);
        await deliver("aaa", "ccc", "unknown-version");
        expect(getCompositionCacheRevision(project, scene)).not.toBe(sceneKey(newHead));
      } finally {
        forgetSource(project, path);
      }
    });

    it("propagates persisted HTML fileVersions, indexHeadHash, and shared CSS/asset invalidation from SSE into clientCompositionCapture", async () => {
      setCachedProjectRevision("project-a", "proj-rev-1", {
        "index.html": '"sha256:idx-1"|deps:dddddddddddd|shared:111111111111:222222222222',
        "compositions/intro.html": '"sha256:intro-1"|shared:111111111111:222222222222',
        "compositions/outro.html": '"sha256:outro-1"|shared:111111111111:222222222222',
      });
      await mountCoordinator();

      // Own write echo for index.html <body> (same indexHeadHash) updates only index.html while preserving |deps: and |shared:.
      markStudioWriteToken("tok-timeline-move");
      await act(async () =>
        handler?.({
          projectId: "project-a",
          paths: ["index.html"],
          fileVersions: { "index.html": '"patch:idx-2"' },
          indexHeadHash: "111111111111",
          affectedCompositions: ["index.html"],
          writeToken: "tok-timeline-move",
          fileTreeChanged: false,
        }),
      );
      expect(getCompositionCacheRevision("project-a", "index.html")).toBe('"patch:idx-2"|deps:dddddddddddd|shared:111111111111:222222222222');
      expect(getCompositionCacheRevision("project-a", "compositions/intro.html")).toBe('"sha256:intro-1"|shared:111111111111:222222222222');
      expect(getCompositionCacheRevision("project-a", "compositions/outro.html")).toBe('"sha256:outro-1"|shared:111111111111:222222222222');

      // External edit / undo for compositions/intro.html updates intro.html and rotates index.html's |deps: while keeping outro.html warm.
      await act(async () =>
        handler?.({
          projectId: "project-a",
          paths: ["compositions/intro.html"],
          fileVersions: { "compositions/intro.html": '"patch:intro-2"' },
          affectedCompositions: ["compositions/intro.html", "index.html"],
          fileTreeChanged: false,
        }),
      );
      expect(getCompositionCacheRevision("project-a", "compositions/intro.html")).toBe('"patch:intro-2"|shared:111111111111:222222222222');
      expect(getCompositionCacheRevision("project-a", "compositions/outro.html")).toBe('"sha256:outro-1"|shared:111111111111:222222222222');
      expect(getCompositionCacheRevision("project-a", "index.html")).not.toBe('"patch:idx-2"|deps:dddddddddddd|shared:111111111111:222222222222');

      // Editing index.html <head> rotates indexHeadHash across every composition immediately.
      await act(async () =>
        handler?.({
          projectId: "project-a",
          paths: ["index.html"],
          fileVersions: { "index.html": '"patch:idx-3"' },
          indexHeadHash: "aaaaaaaaaaaa",
          affectedCompositions: ["index.html"],
          fileTreeChanged: false,
        }),
      );
      expect(getCompositionCacheRevision("project-a", "compositions/intro.html")).toBe('"patch:intro-2"|shared:aaaaaaaaaaaa:222222222222');
      expect(getCompositionCacheRevision("project-a", "compositions/outro.html")).toBe('"sha256:outro-1"|shared:aaaaaaaaaaaa:222222222222');

      // Editing a shared stylesheet (non-HTML path, no HTML fileVersions) invalidates every composition live.
      const beforeCss = getCompositionCacheRevision("project-a", "compositions/outro.html");
      await act(async () =>
        handler?.({
          projectId: "project-a",
          paths: ["styles/theme.css"],
          affectsPreview: true,
          fileTreeChanged: false,
        }),
      );
      expect(getCompositionCacheRevision("project-a", "compositions/outro.html")).not.toBe(beforeCss);
      expect(getCompositionCacheRevision("project-a", "compositions/intro.html")).not.toBe('"patch:intro-2"|shared:aaaaaaaaaaaa:222222222222');
    });
  });

  describe("retained direct conflicts from canvas edits", () => {
    it("holds external events and reconcile triggers behind a reported canvas conflict, retries newer 409s, and reloads on resolution", async () => {
      const conflictV2 = new StudioFileConflictError({
        filePath: "index.html",
        currentVersion: "v2",
        currentContent: "<html>Cloud B</html>",
        attemptedContent: "<html>Local A</html>",
        syncLatest: true,
      });
      const conflictV3 = new StudioFileConflictError({
        filePath: "index.html",
        currentVersion: "v3",
        currentContent: "<html>Cloud C</html>",
        attemptedContent: "<html>Local A</html>",
        syncLatest: true,
      });
      const overwriteConflict = vi
        .fn()
        .mockRejectedValueOnce(conflictV3)
        .mockResolvedValueOnce(undefined);
      const persistConflictSnapshot = vi.fn(async () => undefined);
      const deleteConflictSnapshot = vi.fn(async () => undefined);
      const presentPendingPeerChange = vi.fn();
      const refreshFileViews = vi.fn(async () => true);
      const { captured, options } = await mountCoordinator({
        drainPendingChanges: vi.fn(async () => ({ status: "clean" as const })),
        overwriteConflict,
        persistConflictSnapshot,
        deleteConflictSnapshot,
        presentPendingPeerChange,
        refreshFileViews,
      });

      let accepted = false;
      await act(async () => {
        accepted = captured.handle?.reportConflict?.(conflictV2) ?? false;
      });
      expect(accepted).toBe(true);
      expect(captured.handle?.blocked).toMatchObject({
        status: "conflict",
        retained: true,
        error: conflictV2,
      });
      expect(persistConflictSnapshot).toHaveBeenCalledWith("project-a", conflictV2);

      // Incoming SSE for a newer peer edit must not clear the retained conflict or reload preview.
      await act(async () => {
        handler?.({
          projectId: "project-a",
          path: "index.html",
          fileVersions: { "index.html": "v2b" },
          version: "v2b",
          fileTreeChanged: false,
        });
      });
      expect(presentPendingPeerChange).not.toHaveBeenCalled();
      expect(options.reloadPreview).not.toHaveBeenCalled();
      expect(captured.handle?.blocked).toMatchObject({
        status: "conflict",
        retained: true,
        error: { filePath: "index.html", currentVersion: "v2b", attemptedContent: "<html>Local A</html>" },
      });

      // If another concurrent save lands before "Keep my changes", stay in conflict with the fresh version.
      await act(async () => captured.handle?.keepStudioFile());
      expect(overwriteConflict).toHaveBeenCalledTimes(1);
      expect(captured.handle?.blocked).toMatchObject({
        status: "conflict",
        retained: true,
        error: { filePath: "index.html", currentVersion: "v3", attemptedContent: "<html>Local A</html>" },
      });
      expect(options.reloadPreview).not.toHaveBeenCalled();

      // Confirming "Keep my changes" again overwrites v3 and forces a preview reload.
      await act(async () => captured.handle?.keepStudioFile());
      expect(overwriteConflict).toHaveBeenCalledTimes(2);
      expect(overwriteConflict.mock.calls[1]?.[0]).toMatchObject({
        currentVersion: "v3",
        attemptedContent: "<html>Local A</html>",
      });
      expect(deleteConflictSnapshot).toHaveBeenCalledWith("project-a", "index.html");
      expect(captured.handle?.blocked).toBeNull();
      expect(options.reloadPreview).toHaveBeenCalledExactlyOnceWith("index.html");
    });

    it("forces a preview reload when Use updated version resolves a retained conflict even if SSE fileVersions merged", async () => {
      const conflict = new StudioFileConflictError({
        filePath: "index.html",
        currentVersion: "v2",
        currentContent: null,
        attemptedContent: "<html>Local A</html>",
        syncLatest: true,
      });
      const readProjectFile = vi.fn(async () => "<html>Cloud B</html>");
      const onUseExternalFile = vi.fn();
      const refreshFileViews = vi.fn(async () => true);
      const { captured, options } = await mountCoordinator({
        readProjectFile,
        onUseExternalFile,
        refreshFileViews,
      });

      await act(async () => {
        captured.handle?.reportConflict?.(conflict);
        handler?.({
          projectId: "project-a",
          path: "index.html",
          fileVersions: { "index.html": "v2" },
        });
      });

      await act(async () => captured.handle?.useExternalFile());
      expect(readProjectFile).toHaveBeenCalledExactlyOnceWith("index.html");
      expect(onUseExternalFile).toHaveBeenCalledExactlyOnceWith("index.html", "<html>Cloud B</html>");
      expect(captured.handle?.blocked).toBeNull();
      expect(options.reloadPreview).toHaveBeenCalledExactlyOnceWith("index.html");
      expect(refreshFileViews).toHaveBeenCalledOnce();
      expect(refreshFileViews.mock.calls[0]?.[0]).not.toHaveProperty("fileVersions");
    });

    it.each([".", "index.html"])("reads fresh cloud content after an unversioned retained-conflict event for %s", async path => {
      const readProjectFile = vi.fn(async () => "<html>Latest peer</html>");
      const onUseExternalFile = vi.fn();
      const { captured } = await mountCoordinator({ readProjectFile, onUseExternalFile });
      await act(async () => {
        captured.handle?.reportConflict?.(new StudioFileConflictError({
          filePath: "index.html", currentVersion: "v2", currentContent: "<html>Old peer</html>",
          attemptedContent: "<html>Local draft</html>",
        }));
        handler?.({ projectId: "project-a", path });
      });
      expect(captured.handle?.blocked).toMatchObject({
        status: "conflict", error: { currentContent: null, attemptedContent: "<html>Local draft</html>" },
      });
      await act(async () => captured.handle?.useExternalFile());
      expect(readProjectFile).toHaveBeenCalledWith("index.html");
      expect(onUseExternalFile).toHaveBeenCalledWith("index.html", "<html>Latest peer</html>");
      expect(captured.handle?.blocked).toBeNull();
    });

    it("cancels an in-flight reconcileFileEdit drain when reportConflict arrives before the drain completes", async () => {
      let finishDrain!: () => void;
      const drainGate = new Promise<void>((resolve) => {
        finishDrain = resolve;
      });
      const conflict = new StudioFileConflictError({
        filePath: "index.html",
        currentVersion: "v2",
        currentContent: "<html>Cloud B</html>",
        attemptedContent: "<html>Local A</html>",
        syncLatest: true,
      });
      const { captured, options } = await mountCoordinator({
        drainPendingChanges: vi.fn(async () => {
          await drainGate;
          return { status: "clean" as const };
        }),
      });

      await act(async () => {
        reconcileFileEdit("project-a", "index.html", "v2");
        expect(captured.handle?.reportConflict?.(conflict)).toBe(true);
        finishDrain();
      });

      expect(captured.handle?.blocked).toMatchObject({
        status: "conflict",
        retained: true,
        error: conflict,
      });
      expect(options.reloadPreview).not.toHaveBeenCalled();
      expect(options.refreshFileViews).not.toHaveBeenCalled();
    });

    it("invalidates stale confirmedSource on retained-conflict SSE, preserves concurrent peer SSE during Keep my changes, and settles even when IndexedDB deletion fails", async () => {
      rememberSource("project-a", "index.html", { content: "<html>Cloud B</html>", version: "v2" });
      let finishOverwrite!: () => void;
      const overwriteGate = new Promise<void>((resolve) => {
        finishOverwrite = resolve;
      });
      const overwriteConflict = vi.fn(async () => {
        await overwriteGate;
      });
      const persistConflictSnapshot = vi.fn(async () => undefined);
      const deleteConflictSnapshot = vi.fn(async () => {
        throw new Error("IndexedDB unavailable");
      });
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const refreshFileViews = vi.fn();
      const { captured, options } = await mountCoordinator({
        overwriteConflict,
        persistConflictSnapshot,
        deleteConflictSnapshot,
        refreshFileViews,
      });

      const conflict = new StudioFileConflictError({
        filePath: "index.html",
        currentVersion: "v2",
        currentContent: "<html>Cloud B</html>",
        attemptedContent: "<html>Local A</html>",
        syncLatest: true,
      });
      await act(async () => {
        expect(captured.handle?.reportConflict?.(conflict)).toBe(true);
        // Rejects a second conflict for a different file so the first file's draft is never lost.
        expect(
          captured.handle?.reportConflict?.(
            new StudioFileConflictError({
              filePath: "other.html",
              currentVersion: "v1",
              currentContent: "<html>Other</html>",
              attemptedContent: "<html>Other Local</html>",
              syncLatest: true,
            }),
          ),
        ).toBe(false);
        // Rejects no-op conflicts where attemptedContent equals currentContent.
        expect(
          captured.handle?.reportConflict?.(
            new StudioFileConflictError({
              filePath: "index.html",
              currentVersion: "v2",
              currentContent: "<html>Cloud B</html>",
              attemptedContent: "<html>Cloud B</html>",
              syncLatest: true,
            }),
          ),
        ).toBe(false);
      });

      // Incoming SSE invalidates confirmedSource so Keep my changes fetches fresh v3 instead of stale v2.
      await act(async () => {
        handler?.({
          projectId: "project-a",
          path: "index.html",
          fileVersions: { "index.html": "v3" },
          indexHeadHash: "stale-head",
        });
      });
      expect(confirmedSource("project-a", "index.html")).toBeUndefined();

      // Start Keep my changes; while overwriteConflict is in flight, a peer edits scenes/next.html.
      let keepPromise!: Promise<void>;
      act(() => {
        keepPromise = captured.handle!.keepStudioFile();
      });
      await act(async () => {
        handler?.({
          projectId: "project-a",
          path: "scenes/next.html",
          fileVersions: { "scenes/next.html": "s2" },
          affectedCompositions: ["scenes/next.html"],
        });
      });
      await act(async () => {
        finishOverwrite();
        await keepPromise;
      });

      // Banner clears and delivers merged scope (including scenes/next.html) even though IndexedDB delete threw.
      expect(captured.handle?.blocked).toBeNull();
      expect(options.reloadPreview).toHaveBeenCalledOnce();
      expect(refreshFileViews).toHaveBeenCalledOnce();
      expect(refreshFileViews.mock.calls[0]?.[0]).toMatchObject({ path: "." });
      expect(refreshFileViews.mock.calls[0]?.[0]).not.toHaveProperty("indexHeadHash");
      expect(refreshFileViews.mock.calls[0]?.[0]).not.toHaveProperty("fileVersions");
    });

    it("keeps a retained canvas draft recoverable across a transient network error during Keep my changes and incoming SSE", async () => {
      const conflict = new StudioFileConflictError({
        filePath: "index.html",
        currentVersion: "v2",
        currentContent: "<html>Cloud B</html>",
        attemptedContent: "<html>Local A</html>",
        syncLatest: true,
      });
      const overwriteConflict = vi
        .fn()
        .mockRejectedValueOnce(new Error("network unavailable"))
        .mockResolvedValueOnce(undefined);
      const { captured, options } = await mountCoordinator({
        overwriteConflict,
        readProjectFile: vi.fn(async () => "<html>Cloud C</html>"),
      });

      await act(async () => {
        expect(captured.handle?.reportConflict?.(conflict)).toBe(true);
      });
      await act(async () => captured.handle?.keepStudioFile());
      expect(captured.handle?.blocked).toMatchObject({
        status: "failed",
        path: "index.html",
        studioContent: "<html>Local A</html>",
        recovered: true,
        retained: true,
      });

      // An incoming peer SSE must not wipe the retained failed draft before the user retries Keep my changes.
      await act(async () => {
        handler?.({ projectId: "project-a", paths: ["index.html", "styles.css"], fileVersions: { "index.html": "v3", "styles.css": "css-v2" } });
      });
      expect(captured.handle?.blocked).toMatchObject({
        status: "failed",
        studioContent: "<html>Local A</html>",
        recovered: true,
        retained: true,
      });
      expect(options.reloadPreview).not.toHaveBeenCalled();

      await act(async () => captured.handle?.keepStudioFile());
      expect(overwriteConflict).toHaveBeenCalledTimes(2);
      expect(overwriteConflict.mock.calls[1][0]).toMatchObject({ currentVersion: "v3" });
      expect(captured.handle?.blocked).toBeNull();
      expect(options.reloadPreview).toHaveBeenCalledExactlyOnceWith(["index.html", "styles.css"]);
    });

    it("rejects a conflict reported by a save that outlived the project it started in", async () => {
      const conflict = new StudioFileConflictError({
        filePath: "index.html",
        currentVersion: "v2",
        currentContent: "<html>Project A</html>",
        attemptedContent: "<html>Project A draft</html>",
        syncLatest: true,
      });
      const persistConflictSnapshot = vi.fn(async () => undefined);
      const { captured, rerender } = await mountCoordinator({
        projectId: "project-a",
        persistConflictSnapshot,
      });
      // The save keeps this closure, so a 409 can arrive after the editor moved on.
      const staleReport = captured.handle!.reportConflict!;
      await rerender({ projectId: "project-b", persistConflictSnapshot });

      let accepted = true;
      await act(async () => {
        accepted = staleReport(conflict);
      });
      expect(accepted).toBe(false);
      expect(captured.handle?.blocked).toBeNull();
      expect(persistConflictSnapshot).not.toHaveBeenCalled();

      // The project now on screen still surfaces a conflict that belongs to it.
      await act(async () => {
        expect(captured.handle?.reportConflict?.(conflict)).toBe(true);
      });
      expect(captured.handle?.blocked).toMatchObject({ status: "conflict", retained: true });
      expect(persistConflictSnapshot).toHaveBeenCalledExactlyOnceWith("project-b", conflict);
    });
  });
});
