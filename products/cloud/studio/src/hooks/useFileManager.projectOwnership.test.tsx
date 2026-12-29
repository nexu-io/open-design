// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./useFileTree", () => ({
  useFileTree: () => ({
    projectDir: "",
    fileTree: [],
    fileTreeLoaded: true,
    refreshFileTree: vi.fn(async () => {}),
    compositions: [],
    assets: [],
    fontAssets: [],
  }),
}));

vi.mock("./useEditorSave", () => ({
  useEditorSave: () => ({
    handleContentChange: vi.fn(),
    getPendingCandidate: vi.fn(() => null),
    flushPendingSave: vi.fn(async () => ({ status: "clean" as const })),
    discardPendingSave: vi.fn(),
  }),
}));

import { useFileManager } from "./useFileManager";
import { resetStudioWriteTokens, studioFileContentVersion } from "../utils/studioFileVersion";
import { isolatedEditVersion } from "../utils/isolatedEditVersions";
import { onRebasedFileEdit } from "../utils/rebasedFileEdit";
import { StudioFileConflictError } from "../utils/studioSaveDiagnostics";
import { forgetSource } from "../utils/confirmedTextSources";
import { orderedEditFixture } from "../../tests/orderedEditFixture";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function useTestFileManager(projectId: string, showToast = vi.fn()) {
  return useFileManager({
    projectId,
    showToast,
    recordEdit: vi.fn(async () => {}),
    setRefreshKey: vi.fn(),
  });
}

async function mountTestFileManager(projectId = "project-a", showToast = vi.fn()) {
  const captured: { manager: ReturnType<typeof useFileManager> | null } = { manager: null };
  function Probe({ activeProjectId }: { activeProjectId: string }) {
    captured.manager = useTestFileManager(activeProjectId, showToast);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe activeProjectId={projectId} />));
  const manager = captured.manager;
  if (!manager) throw new Error("file manager did not render");
  return {
    get manager() { return captured.manager!; },
    root,
    rerender: async (nextProjectId: string) => {
      await act(async () => root.render(<Probe activeProjectId={nextProjectId} />));
    },
  };
}

async function mountOverwriteRequest(response: Response) {
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method !== "PUT") {
      throw new Error("overwrite unexpectedly performed a preflight read");
    }
    return Promise.resolve(response);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { ...(await mountTestFileManager()), fetchMock };
}

function createOverwriteConflict(currentVersion: string | null, currentContent: string | null) {
  return new StudioFileConflictError({
    filePath: "index.html",
    currentVersion,
    currentContent,
    attemptedContent: "STUDIO",
  });
}

describe("useFileManager project ownership", () => {
  afterEach(() => {
    resetStudioWriteTokens();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reconciles a human → Agent → human edit against the merged bytes without adopting a stale frame", async () => {
    const path = "intro.html";
    const base = '<h1 style="color:red">Hi</h1>';
    const human = base.replace("red", "blue");
    const predicted = human.replace("blue", "green");
    const merged = predicted.replace("Hi", "Agent");
    const [v0, v1, v3] = await Promise.all([base, human, merged].map(studioFileContentVersion));
    const command = { kind: "editElements" as const, patches: [] };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ version: v1, changedPaths: [path] }))
      .mockResolvedValueOnce(Response.json({ version: v3, rebased: true, changedPaths: [path] }))
      .mockResolvedValueOnce(Response.json({ version: v3, content: merged }));
    vi.stubGlobal("fetch", fetchMock);
    const mounted = await mountTestFileManager();
    const { manager, root } = mounted;
    const listener = vi.fn();
    const stop = onRebasedFileEdit(listener);
    try {
      await act(async () => { manager.setEditingFile({ path, content: base }); });
      await act(async () => { await manager.writeProjectFile(path, human, base, command); });
      expect(isolatedEditVersion("project-a", path, v0)).toBe(v1);
      expect(listener).not.toHaveBeenCalled();
      await act(async () => {
        expect(await manager.writeProjectFile(path, predicted, human, command)).toEqual({ path, changed: true, version: v3 });
      });
      expect(listener).toHaveBeenCalledOnce();
      expect(isolatedEditVersion("project-a", path, v0)).toBe(v0);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await act(async () => { manager.refreshOpenSource(path); });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[2]![0]).toBe("/api/projects/project-a/files/intro.html");
      // The live manager can now use both the Agent's text and the human's new color.
      expect(mounted.manager.editingFile?.content).toBe(merged);
      const next = merged.replace("green", "lime");
      fetchMock.mockResolvedValueOnce(Response.json({ version: await studioFileContentVersion(next) }));
      await act(async () => { await manager.writeProjectFile(path, next); });
      expect(new Headers(fetchMock.mock.calls[3]![1].headers).get("If-Match")).toBe(v3);
    } finally { stop(); await act(async () => root.unmount()); }
  });

  it("keeps delayed callbacks bound to the project that created them", async () => {
    let resolveProjectARead: ((value: Response) => void) | undefined;
    const projectARead = new Promise<Response>((resolve) => {
      resolveProjectARead = resolve;
    });
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith("/files/missing.html") && !init?.method) {
        return Promise.resolve({ ok: false, status: 404 } as Response);
      }
      if (url.includes("project-a") && !init?.method) return projectARead;
      if (!init?.method) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ content: "PROJECT_B", version: "b-v1" }),
        } as Response);
      }
      return Promise.resolve({ ok: true, json: async () => ({ version: "a-v2" }) } as Response);
    });
    vi.stubGlobal("fetch", fetchMock);

    const captured: { manager: ReturnType<typeof useFileManager> | null } = { manager: null };
    function Probe({ projectId }: { projectId: string }) {
      captured.manager = useTestFileManager(projectId);
      return null;
    }

    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Probe projectId="project-a/../other?x=1" />));
    const managerA = captured.manager;
    if (!managerA) throw new Error("project A manager did not render");
    const delayedRead = managerA.readProjectFile("index.html");

    await act(async () => root.render(<Probe projectId="project-b#fragment" />));
    const managerB = captured.manager;
    if (!managerB) throw new Error("project B manager did not render");
    expect(managerB.writeProjectFile).not.toBe(managerA.writeProjectFile);

    resolveProjectARead?.({
      ok: true,
      json: async () => ({ content: "PROJECT_A", version: "a-v1" }),
    } as Response);
    await expect(delayedRead).resolves.toBe("PROJECT_A");
    await managerA.writeProjectFile("index.html", "A_AFTER");
    await managerA.writeProjectFile("missing.html", "A_NEW");
    await expect(managerB.readProjectFile("index.html")).resolves.toBe("PROJECT_B");
    await expect(managerB.readOptionalProjectFile("index.html")).resolves.toBe("PROJECT_B");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/project-a%2F..%2Fother%3Fx%3D1/files/index.html",
      { credentials: "omit" },
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/project-a%2F..%2Fother%3Fx%3D1/files/index.html",
      expect.objectContaining({ method: "PUT", body: "A_AFTER" }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/project-a%2F..%2Fother%3Fx%3D1/files/missing.html",
      { credentials: "omit" },
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/project-a%2F..%2Fother%3Fx%3D1/files/missing.html",
      expect.objectContaining({ method: "PUT", body: "A_NEW" }),
    );
    expect(fetchMock).toHaveBeenCalledWith("/api/projects/project-b%23fragment/files/index.html", {
      credentials: "omit",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/projects/project-b%23fragment/files/index.html?optional=1",
      { credentials: "omit" },
    );

    await act(async () => root.unmount());
  });

  it("uses a fresh write token when a lost response retries a committed save", async () => {
    vi.useFakeTimers();
    let putAttempt = 0;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (!init?.method) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ content: "BEFORE", version: "v1" }),
        } as Response);
      }
      putAttempt += 1;
      if (putAttempt === 1) return Promise.reject(new TypeError("response lost"));
      return Promise.resolve({ ok: true, json: async () => ({ version: "v2" }) } as Response);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { manager, root } = await mountTestFileManager();
    await manager.readProjectFile("index.html");

    const write = manager.writeProjectFile("index.html", "AFTER");
    await vi.runAllTimersAsync();
    await write;

    const writeTokens = fetchMock.mock.calls
      .filter(([, init]) => init?.method === "PUT")
      .map(([, init]) => new Headers(init?.headers).get("X-Hyperframes-Write-Token"));
    expect(writeTokens).toHaveLength(2);
    expect(writeTokens[0]).toBeTruthy();
    expect(writeTokens[1]).not.toBe(writeTokens[0]);

    await act(async () => root.unmount());
  });

  it("overwrites the exact external content version with an If-Match precondition", async () => {
    const { manager, root, fetchMock } = await mountOverwriteRequest({
      ok: true,
      json: async () => ({ version: "v3" }),
    } as Response);
    const conflict = createOverwriteConflict("v2", "EXTERNAL");

    await manager.overwriteExternalConflict(conflict);

    const [, init] = fetchMock.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);
    expect(init).toMatchObject({ method: "PUT", body: "STUDIO" });
    expect(headers.get("If-Match")).toBe(await studioFileContentVersion("EXTERNAL"));
    expect(headers.get("If-None-Match")).toBeNull();
    await act(async () => root.unmount());
  });

  it("preserves a newer third-party edit when a content-less conflict version is stale", async () => {
    const { manager, root, fetchMock } = await mountOverwriteRequest({
      ok: false,
      status: 409,
      json: async () => ({ currentVersion: "v3", currentContent: "THIRD PARTY" }),
    } as Response);
    const conflict = createOverwriteConflict("v2", null);

    await expect(manager.overwriteExternalConflict(conflict)).rejects.toMatchObject({
      name: "StudioFileConflictError",
      currentVersion: "v3",
      currentContent: "THIRD PARTY",
      attemptedContent: "STUDIO",
    });

    const [, init] = fetchMock.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);
    expect(headers.get("If-Match")).toBe("v2");
    expect(headers.get("If-None-Match")).toBeNull();
    await act(async () => root.unmount());
  });

  it("uses create-only semantics when the conflicted file was deleted", async () => {
    const { manager, root, fetchMock } = await mountOverwriteRequest({
      ok: true,
      json: async () => ({ version: "v1" }),
    } as Response);
    const conflict = createOverwriteConflict(null, null);

    await manager.overwriteExternalConflict(conflict);

    const [, init] = fetchMock.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);
    expect(headers.get("If-Match")).toBeNull();
    expect(headers.get("If-None-Match")).toBe("*");
    await act(async () => root.unmount());
  });

  it("resolves an unknown version of existing content instead of creating the file", async () => {
    const project = "unknown-conflict-version", path = "index.html";
    const fixture = orderedEditFixture(project, { [path]: "EXTERNAL" });
    const version = await fixture.getVersion(path);
    const { manager, root } = await mountTestFileManager(project);
    try {
      await manager.readProjectFile(path);
      forgetSource(project, path);
      await manager.overwriteExternalConflict(createOverwriteConflict(null, "EXTERNAL"));
      expect(fixture.files[path]).toBe("STUDIO");
      expect(fixture.packets[0][0].files[0].baseVersion).toBe(version);
    } finally {
      await act(async () => root.unmount());
    }
  });
});

describe("useFileManager uploads", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function uploadClip(response: Record<string, unknown>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { ok: true, files: [], skipped: [], invalid: [], ...response },
          { status: 201 },
        ),
      ),
    );
    const showToast = vi.fn();
    const { manager, root } = await mountTestFileManager("project-a", showToast);
    const added = await act(() => manager.uploadProjectFiles([new File(["x"], "clip.mp4")]));
    await act(async () => root.unmount());
    return { added, showToast };
  }

  it("says which uploads were added without a media check, and why", async () => {
    const reason =
      "not checked: ffprobe was not found. Install FFmpeg or set HYPERFRAMES_FFPROBE_PATH.";
    const { added, showToast } = await uploadClip({
      files: ["clip.mp4"],
      unchecked: [{ name: "clip.mp4", reason }],
    });

    expect(added).toEqual(["clip.mp4"]);
    expect(showToast).toHaveBeenCalledWith("Added clip.mp4, Media checking is unavailable. The file was added, but playback has not been verified.", "info");
  });

  it("names invalid uploads without exposing validation diagnostics", async () => {
    const { added, showToast } = await uploadClip({
      invalid: [
        { name: "clip.mp4", reason: "no supported video stream found" },
        { name: "song.mp3", reason: "no supported audio stream found" },
      ],
    });

    expect(added).toEqual([]);
    expect(showToast).toHaveBeenCalledWith(
      'Cannot add "clip.mp4, song.mp3". Re-export or replace the file.',
      "error",
    );
  });

  it("asks users to change oversized files instead of retrying them", async () => {
    const { showToast } = await uploadClip({ skipped: ["large.mp4"] });
    expect(showToast).toHaveBeenCalledWith(
      '"large.mp4" exceeds the size limit. Compress or replace the file.', "error",
    );
  });
});


it("retains selected files on native preparation refusal and imports them only on explicit retry", async () => {
  let ready = false;
  const fetch = vi.fn(async () => Response.json(ready ? { ok: true, files: ['clip.mp4'] } : { code: 'NATIVE_RUNTIME_NOT_READY' }, { status: ready ? 201 : 409 }));
  vi.stubGlobal('fetch', fetch);
  const mounted = await mountTestFileManager('project-a'), file = new File(['x'], 'clip.mp4');
  await act(async () => { await mounted.manager.uploadProjectFiles([file]); });
  expect(mounted.manager.pendingImport?.files[0]).toBe(file);
  expect(fetch).toHaveBeenCalledTimes(1);
  ready = true;
  await act(async () => { await mounted.manager.retryPendingImport(); });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(mounted.manager.pendingImport).toBeNull();
  await act(async () => mounted.root.unmount());
  vi.unstubAllGlobals();
});

it("aborts in-flight project uploads and suppresses error toasts when switching projects (OPEND-6676)", async () => {
  let capturedSignal: AbortSignal | undefined;
  let rejectUpload!: (err: Error) => void;
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url.includes("/upload")) {
      capturedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        rejectUpload = reject;
      });
    }
    return Promise.resolve(Response.json({ files: [] }, { status: 200 }));
  });
  vi.stubGlobal("fetch", fetchMock);

  const showToast = vi.fn();
  const mounted = await mountTestFileManager("project-a", showToast);

  let uploadPromise!: Promise<string[]>;
  act(() => {
    uploadPromise = mounted.manager.uploadProjectFiles([new File(["hello"], "note.txt", { type: "text/plain" })]);
  });
  await act(async () => { await Promise.resolve(); });

  expect(capturedSignal).toBeInstanceOf(AbortSignal);
  expect(capturedSignal?.aborted).toBe(false);

  // Switch active project while the upload for project-a is still in flight.
  await mounted.rerender("project-b");
  expect(capturedSignal?.aborted).toBe(true);

  rejectUpload(new DOMException("Aborted", "AbortError"));
  await act(async () => { await uploadPromise; });

  expect(showToast).not.toHaveBeenCalled();
  await act(async () => mounted.root.unmount());
  vi.unstubAllGlobals();
});
