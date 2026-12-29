// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const trackStudioSaveFailure = vi.hoisted(() => vi.fn());
vi.mock("../utils/studioSaveDiagnostics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../utils/studioSaveDiagnostics")>()),
  trackStudioSaveFailure,
}));

import { StudioFileConflictError, StudioSaveHttpError, StudioSaveNetworkError } from "../utils/studioSaveDiagnostics";
import { useEditorSave, type EditorSaveHandle } from "./useEditorSave";
import { useProjectFileWriter } from "./useProjectFileWriter";
import { flushStudioPendingEdits } from '../utils/studioPendingEdits';
import { orderedEditFixture } from "../../tests/orderedEditFixture";
import * as editorStability from "../motion/editorStability";
import * as tracertClient from "../motion/tracertClient";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type WriteProjectFile = (path: string, content: string, expectedContent?: string) => Promise<void>;

async function mountEditorSave(writeProjectFile: WriteProjectFile, recordEdit = vi.fn(async () => {}),
  onSourceConflict?: (error: StudioFileConflictError, projectId: string) => boolean) {
  const captured: { handle: EditorSaveHandle | null } = { handle: null };
  const showToast = vi.fn();

  const editingFileRef = { current: { path: "index.html", content: "before" } };
  const projectIdRef = { current: "project-a" };
  function Probe() {
    captured.handle = useEditorSave({
      editingFileRef, projectIdRef, onSourceConflict,
      writeProjectFile,
      recordEdit,
      setRefreshKey: vi.fn(),
      showToast,
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  if (!captured.handle) throw new Error("Editor save handle was not mounted");

  return {
    handle: captured.handle,
    showToast,
    switchFile: async (path: string, content: string) => {
      editingFileRef.current = { path, content };
      await act(async () => root.render(<Probe />));
      return captured.handle!;
    },
    unmount: () => act(async () => root.unmount()),
  };
}

function capturePageHide() {
  const pageHideHandlers: Array<(event: PageTransitionEvent) => void> = [];
  const origAdd = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(((type: string, listener: EventListenerOrEventListenerObject, opts?: AddEventListenerOptions | boolean) => {
    if (type === "pagehide" && typeof listener === "function") {
      pageHideHandlers.push(listener as (event: PageTransitionEvent) => void);
    }
    return origAdd(type, listener, opts);
  }) as typeof window.addEventListener);
  const firePageHide = (persisted: boolean) => {
    for (const handler of pageHideHandlers) handler({ persisted } as PageTransitionEvent);
  };
  return firePageHide;
}

describe("useEditorSave pending work", () => {
  beforeEach(() => {
    trackStudioSaveFailure.mockClear();
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn(() => 41),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('includes the source buffer in the shared autosave drain without duplicate writes', async () => {
    const write = vi.fn(async () => undefined);
    const mounted = await mountEditorSave(write);
    try {
      act(() => mounted.handle.handleContentChange('latest source'));
      await expect(flushStudioPendingEdits({ blur: false })).resolves.toEqual({ status: 'clean' });
      expect(write).toHaveBeenCalledExactlyOnceWith('index.html', 'latest source', 'before');
      await flushStudioPendingEdits({ blur: false });
      expect(write).toHaveBeenCalledOnce();
    } finally { await mounted.unmount(); }
  });

  it("exposes and flushes the latest buffered source candidate", async () => {
    const writeProjectFile = vi.fn(async () => undefined);
    const mounted = await mountEditorSave(writeProjectFile);
    act(() => mounted.handle.handleContentChange("studio candidate"));

    expect(mounted.handle.getPendingCandidate()).toMatchObject({
      projectId: "project-a",
      path: "index.html",
      content: "studio candidate",
    });
    await expect(mounted.handle.flushPendingSave()).resolves.toEqual({ status: "clean" });
    expect(writeProjectFile).toHaveBeenCalledWith("index.html", "studio candidate", "before");

    await mounted.unmount();
  });

  it("joins an in-flight source save instead of writing the frozen candidate twice", async () => {
    let finishWrite!: () => void;
    const writeProjectFile = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishWrite = resolve;
          }),
      )
      .mockResolvedValue(undefined);
    const mounted = await mountEditorSave(writeProjectFile);
    act(() => mounted.handle.handleContentChange("candidate"));
    void mounted.handle.flushPendingSave();
    await vi.waitFor(() => expect(writeProjectFile).toHaveBeenCalledOnce());

    const drained = mounted.handle.flushPendingSave();
    expect(writeProjectFile).toHaveBeenCalledOnce();
    finishWrite();
    await expect(drained).resolves.toEqual({ status: "clean" });
    expect(writeProjectFile).toHaveBeenCalledOnce();
    await mounted.unmount();
  });

  it("queues rapid keystrokes against the displayed source, then advances only after the preceding save", async () => {
    let finish!: () => void;
    const write = vi.fn<WriteProjectFile>()
      .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(undefined);
    const mounted = await mountEditorSave(write);
    try {
      act(() => mounted.handle.handleContentChange("human edit"));
      const one = mounted.handle.flushPendingSave();
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
      act(() => mounted.handle.handleContentChange("continued human edit"));
      const two = mounted.handle.flushPendingSave();
      finish();
      await Promise.all([one, two]);
      expect(write.mock.calls).toEqual([
        ["index.html", "human edit", "before"],
        ["index.html", "continued human edit", "human edit"],
      ]);
    } finally { await mounted.unmount(); }
  });

  it("flushes the original file on a switch and keeps only the latest text while a write is pending", async () => {
    let release!: () => void;
    const write = vi.fn<WriteProjectFile>().mockImplementationOnce(() => new Promise<void>(r => { release = r; }))
      .mockResolvedValue(undefined);
    const mounted = await mountEditorSave(write);
    try {
      mounted.handle.handleContentChange("first");
      const nextFile = await mounted.switchFile("other.html", "other");
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
      nextFile.handleContentChange("next");
      await nextFile.flushPendingSave();
      const previousFile = await mounted.switchFile("index.html", "before");
      for (const text of ["second", "third", "last"]) {
        previousFile.handleContentChange(text);
        void previousFile.flushPendingSave();
      }
      expect(write.mock.calls).toEqual([["index.html", "first", "before"], ["other.html", "next", "other"]]);
      release();
      await previousFile.flushPendingSave();
      expect(write.mock.calls.at(-1)).toEqual(["index.html", "last", "first"]);
      expect(write).toHaveBeenCalledTimes(3);
    } finally { await mounted.unmount(); }
  });

  it("uses the exact accepted source when a write added stable element IDs", async () => {
    const write = vi.fn<WriteProjectFile>().mockImplementation(async (path, submitted) => {
      mounted.handle.acknowledgeSource("project-a", path, submitted, submitted.replace("<p>", "<p data-hf-id='title'>"));
    });
    const mounted = await mountEditorSave(write);
    try {
      mounted.handle.handleContentChange("<p>One</p>");
      const first = mounted.handle.flushPendingSave();
      mounted.handle.handleContentChange("<p>Two</p>");
      await Promise.all([first, mounted.handle.flushPendingSave()]);
      expect(write.mock.calls.map(call => call[2])).toEqual(["before", "<p data-hf-id='title'>One</p>"]);
    } finally { await mounted.unmount(); }
  });

  it.each([false, true])("keeps typing from the last persisted source after a failed history claim (rollback succeeds = %s)", async (rolledBack) => {
    const first = "<p>One</p>";
    const normalized = "<p data-hf-id='id'>One</p>";
    const next = "<p>Two</p>";
    let disk = "before";
    let failClaim!: (reason: Error) => void;
    const claim = vi.fn(async () => {}).mockImplementationOnce(() => new Promise<void>((_, reject) => { failClaim = reject; }));
    const write = vi.fn<WriteProjectFile>().mockImplementation(async (path, submitted, expected) => {
      if (expected !== disk) throw new Error("stale source");
      disk = submitted;
      if (!rolledBack && submitted === first) disk = normalized;
      if (submitted === "before") disk = "canonical before";
      mounted.handle.acknowledgeSource("project-a", path, submitted, disk);
    });
    const mounted = await mountEditorSave(write, claim);
    try {
      mounted.handle.handleContentChange(first);
      const saving = mounted.handle.flushPendingSave();
      await vi.waitFor(() => expect(claim).toHaveBeenCalledOnce());
      mounted.handle.handleContentChange(next);
      const queued = mounted.handle.flushPendingSave();
      failClaim(new Error("history unavailable"));
      await saving;
      await expect(queued).resolves.toEqual({ status: "clean" });
      expect(write).toHaveBeenLastCalledWith("index.html", next, rolledBack ? "canonical before" : normalized);
      expect(disk).toBe(next);
      expect(claim).toHaveBeenCalledTimes(2);
    } finally { await mounted.unmount(); }
  });

  it("offers the newest queued text for recovery and never replays it on the conflicting base", async () => {
    const firePageHide = capturePageHide();
    const report = vi.spyOn(editorStability, "reportEditorSaveFailed").mockImplementation(() => {});
    const recover = vi.fn(() => true);
    let refuse!: (e: Error) => void;
    const write = vi.fn<WriteProjectFile>().mockImplementationOnce(() => new Promise<void>((_,r) => { refuse = r; }))
      .mockResolvedValue(undefined);
    const mounted = await mountEditorSave(write, undefined, recover);
    try {
      mounted.handle.handleContentChange("old draft");
      const first = mounted.handle.flushPendingSave();
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
      mounted.handle.handleContentChange("another stale edit");
      const queued = mounted.handle.flushPendingSave();
      refuse(new StudioFileConflictError({ syncLatest: true, filePath: "index.html", currentContent: "remote", currentVersion: "v2", attemptedContent: "old draft" }));
      await Promise.all([first, queued]);
      expect(recover).toHaveBeenCalledWith(expect.objectContaining({ attemptedContent: "another stale edit" }), "project-a");
      await expect(mounted.handle.flushPendingSave()).resolves.toMatchObject({ status: "conflict" });
      expect(write).toHaveBeenCalledOnce();
      const draft = mounted.handle.getPendingCandidate()!;
      expect(draft.content).toBe("another stale edit");
      draft.recoverySaved = true;
      firePageHide(false);
      expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ unsavedChangesLost: false }));
      mounted.handle.discardPendingSave();
      const fresh = await mounted.switchFile("index.html", "remote");
      fresh.handleContentChange("new edit");
      await fresh.flushPendingSave();
      expect(write).toHaveBeenLastCalledWith("index.html", "new edit", "remote");
    } finally { await mounted.unmount(); }
  });

  it.each(["discard", "identical", "reverted", "unrecoverable"])("handles a late sync-latest conflict after %s", async scenario => {
    const firePageHide = capturePageHide();
    const report = vi.spyOn(editorStability, "reportEditorSaveFailed").mockImplementation(() => {});
    const pending = Promise.withResolvers<void>();
    const write = vi.fn(() => pending.promise);
    const mounted = await mountEditorSave(write);
    try {
      mounted.handle.handleContentChange("draft");
      const saving = mounted.handle.flushPendingSave();
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
      if (scenario === "discard") mounted.handle.discardPendingSave();
      if (scenario === "reverted") mounted.handle.handleContentChange("before");
      pending.reject(new StudioFileConflictError({ syncLatest: true, filePath: "index.html",
        currentContent: scenario === "identical" ? "draft" : "remote", currentVersion: "v2", attemptedContent: "draft" }));
      await saving;
      expect(report).not.toHaveBeenCalledWith(expect.objectContaining({ unsavedChangesLost: true }));
      firePageHide(false);
      firePageHide(false);
      const losses = report.mock.calls.filter(([input]) => input.unsavedChangesLost);
      if (scenario === "unrecoverable") {
        expect(losses).toEqual([[expect.objectContaining({ errorCode: "SYNC_LATEST_DISCARDED" })]]);
      } else expect(losses).toHaveLength(0);
    } finally { await mounted.unmount(); }
  });

  it.each([
    new DOMException("cancelled", "AbortError"),
    new StudioSaveNetworkError("offline", { cause: new DOMException("cancelled", "AbortError") }),
    new Error("client validation"),
    new StudioFileConflictError({ filePath: "index.html", currentContent: "draft", currentVersion: "v2", attemptedContent: "draft" }),
  ])("excludes cancelled, client-only and already persisted edits on permanent pagehide (%s)", async error => {
    const firePageHide = capturePageHide();
    const report = vi.spyOn(editorStability, "reportEditorSaveFailed").mockImplementation(() => {});
    const mounted = await mountEditorSave(async () => { throw error; });
    try {
      mounted.handle.handleContentChange("draft");
      await mounted.handle.flushPendingSave();
      firePageHide(false);
      expect(report).not.toHaveBeenCalled();
    } finally { await mounted.unmount(); }
  });

  it("resolving an earlier file conflict does not discard another file's pending changes", async () => {
    const write = vi.fn<WriteProjectFile>().mockRejectedValueOnce(new StudioFileConflictError({
      filePath: "index.html", syncLatest: true, attemptedContent: "draft", currentContent: "remote", currentVersion: "2",
    })).mockResolvedValue(undefined);
    const mounted = await mountEditorSave(write);
    try {
      mounted.handle.handleContentChange("draft");
      await mounted.handle.flushPendingSave();
      const other = await mounted.switchFile("other.html", "before");
      other.handleContentChange("keep me");
      other.discardPendingSave("index.html");
      await other.flushPendingSave();
      expect(write).toHaveBeenLastCalledWith("other.html", "keep me", "before");
    } finally { await mounted.unmount(); }
  });

  it("preserves conflict details when flushing a buffered source candidate", async () => {
    const conflict = new StudioFileConflictError({
      filePath: "index.html",
      currentVersion: "external-v2",
      currentContent: "external",
      attemptedContent: "studio candidate",
    });
    const mounted = await mountEditorSave(async () => {
      throw conflict;
    });
    act(() => mounted.handle.handleContentChange("studio candidate"));

    await expect(mounted.handle.flushPendingSave()).resolves.toEqual({
      status: "conflict",
      error: conflict,
    });
    expect(trackStudioSaveFailure).toHaveBeenCalledWith({
      source: "code_editor",
      error: conflict,
      filePath: "index.html",
    });

    await mounted.unmount();
  });

  it("emits one identical failure per five-second burst", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    const error = new Error("Load failed");
    const mounted = await mountEditorSave(async () => {
      throw error;
    });

    act(() => mounted.handle.handleContentChange("first candidate"));
    await mounted.handle.flushPendingSave();
    vi.spyOn(Date, "now").mockReturnValue(2_000);
    act(() => mounted.handle.handleContentChange("second candidate"));
    await mounted.handle.flushPendingSave();

    expect(trackStudioSaveFailure).toHaveBeenCalledOnce();
    expect(mounted.showToast).toHaveBeenCalledOnce();
    await mounted.unmount();
  });

  it("emits a changed failure immediately and repeats after the burst window", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    const writeProjectFile = vi
      .fn<WriteProjectFile>()
      .mockRejectedValueOnce(new Error("Load failed"))
      .mockRejectedValueOnce(new Error("Failed to fetch"))
      .mockRejectedValueOnce(new Error("Failed to fetch"));
    const mounted = await mountEditorSave(writeProjectFile);

    act(() => mounted.handle.handleContentChange("first candidate"));
    await mounted.handle.flushPendingSave();
    now.mockReturnValue(2_000);
    act(() => mounted.handle.handleContentChange("second candidate"));
    await mounted.handle.flushPendingSave();
    now.mockReturnValue(8_000);
    act(() => mounted.handle.handleContentChange("third candidate"));
    await mounted.handle.flushPendingSave();

    expect(trackStudioSaveFailure).toHaveBeenCalledTimes(3);
    await mounted.unmount();
  });

  it("emits the same failure again after a successful save", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    const writeProjectFile = vi
      .fn<WriteProjectFile>()
      .mockRejectedValueOnce(new Error("Load failed"))
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Load failed"));
    const mounted = await mountEditorSave(writeProjectFile);

    act(() => mounted.handle.handleContentChange("first candidate"));
    await mounted.handle.flushPendingSave();
    act(() => mounted.handle.handleContentChange("successful candidate"));
    await mounted.handle.flushPendingSave();
    act(() => mounted.handle.handleContentChange("third candidate"));
    await mounted.handle.flushPendingSave();

    expect(trackStudioSaveFailure).toHaveBeenCalledTimes(2);
    await mounted.unmount();
  });

  it("discards an buffered candidate without persisting it", async () => {
    const writeProjectFile = vi.fn(async () => undefined);
    const mounted = await mountEditorSave(writeProjectFile);
    act(() => mounted.handle.handleContentChange("discard me"));
    act(() => mounted.handle.discardPendingSave());

    expect(mounted.handle.getPendingCandidate()).toBeNull();
    await expect(mounted.handle.flushPendingSave()).resolves.toEqual({ status: "clean" });
    expect(writeProjectFile).not.toHaveBeenCalled();

    await mounted.unmount();
  });

  it("excludes bfcache, active retries, continued edits, and explicit discard from lost-draft pagehide signals", async () => {
    const reportSpy = vi.spyOn(editorStability, "reportEditorSaveFailed").mockImplementation(() => {});
    const firePageHide = capturePageHide();
    const fail503 = new StudioSaveHttpError("Server unavailable", 503);
    let releaseRetry!: () => void;
    const writeProjectFile = vi
      .fn<WriteProjectFile>()
      .mockRejectedValueOnce(fail503)
      .mockImplementationOnce(() => new Promise<void>((resolve) => { releaseRetry = resolve; }))
      .mockRejectedValueOnce(fail503);
    const mounted = await mountEditorSave(writeProjectFile);
    try {
      act(() => mounted.handle.handleContentChange("unsaved v1"));
      await mounted.handle.flushPendingSave();

      // bfcache transition preserves live memory and must not report lost draft.
      firePageHide(true);
      expect(reportSpy).not.toHaveBeenCalled();

      // Starting a retry clears failed state while in flight -> pagehide must not false-positive.
      const retrying = mounted.handle.flushPendingSave();
      await vi.waitFor(() => expect(writeProjectFile).toHaveBeenCalledTimes(2));
      firePageHide(false);
      expect(reportSpy).not.toHaveBeenCalled();
      releaseRetry();
      await retrying;

      // Continuing to edit supersedes an older failed draft -> pagehide does not blame the old failure.
      act(() => mounted.handle.handleContentChange("unsaved v2"));
      await mounted.handle.flushPendingSave();
      act(() => mounted.handle.handleContentChange("unsaved v3"));
      firePageHide(false);
      expect(reportSpy).not.toHaveBeenCalled();

      // Explicit discard clears the pending session -> pagehide does not report lost draft.
      act(() => mounted.handle.discardPendingSave());
      firePageHide(false);
      expect(reportSpy).not.toHaveBeenCalled();
    } finally {
      await mounted.unmount();
    }
  });

  it("reports confirmed lost draft once on permanent pagehide with an unsettled failed edit", async () => {
    const reportSpy = vi.spyOn(editorStability, "reportEditorSaveFailed").mockImplementation(() => {});
    const firePageHide = capturePageHide();
    const fail503 = new StudioSaveHttpError("Server unavailable", 503);
    const mounted = await mountEditorSave(async () => { throw fail503; });
    try {
      act(() => mounted.handle.handleContentChange("unsaved edit"));
      await mounted.handle.flushPendingSave();

      firePageHide(false);
      firePageHide(false);
      expect(reportSpy).toHaveBeenCalledTimes(1);
      expect(reportSpy).toHaveBeenCalledWith(expect.objectContaining({
        studio: "motion",
        saveMode: "autosave",
        error: fail503,
        unsavedChangesLost: true,
      }));
    } finally {
      await mounted.unmount();
    }
  });

  it("preserves save_mode='autosave' for code-editor 503 failures flowing through the real file writer", async () => {
    const captureSpy = vi.spyOn(tracertClient, "captureTracertEvent").mockImplementation(() => {});
    const server = orderedEditFixture("project-real-503", { "index.html": "before" }, () =>
      Response.json({
        committed: [],
        failed: {
          id: server.packets.at(-1)![0]!.id,
          path: "index.html",
          status: 503,
          code: "UPSTREAM_UNAVAILABLE",
          message: "Storage unavailable",
        },
      }),
    );
    const captured: { handle: EditorSaveHandle | null; readProjectFile: ((path: string) => Promise<string>) | null } = {
      handle: null,
      readProjectFile: null,
    };
    const editingFileRef = { current: { path: "index.html", content: "before" } };
    const projectIdRef = { current: "project-real-503" };
    function RealWriterProbe() {
      const { readProjectFile, writeProjectFile } = useProjectFileWriter({ projectId: "project-real-503" });
      captured.readProjectFile = readProjectFile;
      captured.handle = useEditorSave({
        editingFileRef,
        projectIdRef,
        writeProjectFile,
        recordEdit: vi.fn(async () => {}),
        setRefreshKey: vi.fn(),
        showToast: vi.fn(),
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<RealWriterProbe />));
    try {
      await captured.readProjectFile!("index.html");
      act(() => captured.handle!.handleContentChange("edited in code editor"));
      const drained = await captured.handle!.flushPendingSave();
      expect(drained.status).toBe("failed");
      const saveEvents = captureSpy.mock.calls.filter(([name]) => name === "editor_save_failed");
      expect(saveEvents).toHaveLength(1);
      expect(saveEvents[0]?.[1]).toEqual({
        studio: "motion",
        save_mode: "autosave",
        error_code: "SERVER_ERROR",
        status_code: 503,
        unsaved_changes_lost: false,
        client_build_sha: null,
        stability_module: "work_load",
      });
    } finally {
      await act(async () => root.unmount());
    }
  });
});
