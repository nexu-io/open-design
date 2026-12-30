// @vitest-environment happy-dom

import React, { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import "./EditorShellTestMocks";
import { EditorShell } from "./EditorShell";
import { usePreviewReadOnly } from "./editor/previewReadOnlyContext";
import { StudioHostContext } from "../motion/StudioHost";
import { setCachedCloudDisklessMode } from "../utils/cloudRuntime";
import { setCloudFeatureOverridesForTest } from "../utils/cloudFeatures";
import { I18nProvider } from "../i18n/I18n";
import { Dock } from "./dock/Dock";

const hookMocks = vi.hoisted(() => ({
  useTimelineSelectionPreviewSync: vi.fn(),
}));
const previewOverlaysProbe = vi.hoisted(() => ({ readOnly: null as boolean | null }));
const dockHostProbe = vi.hoisted(() => ({ width: undefined as (() => number) | undefined }));

vi.mock("./dock/Dock", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./dock/Dock")>();
  return { ...actual, Dock: { ...actual.Dock, Root: (props: ComponentProps<typeof actual.Dock.Root>) => {
    dockHostProbe.width = props.dockWidth;
    return <actual.Dock.Root {...props} />;
  } } };
});

vi.mock("../hooks/useTimelineSelectionPreviewSync", () => hookMocks);
vi.mock("./nle/PreviewPane", () => ({
  // Renders its previewOverlay prop for real, so the mocked PreviewOverlays
  // below (which reads the read-only context) actually mounts.
  PreviewPane: (props: { previewOverlay?: React.ReactNode }) => props.previewOverlay ?? null,
}));
vi.mock("./nle/PreviewOverlays", () => ({
  PreviewOverlays: () => {
    previewOverlaysProbe.readOnly = usePreviewReadOnly();
    return null;
  },
}));

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

afterEach(() => {
  document.body.innerHTML = "";
  hookMocks.useTimelineSelectionPreviewSync.mockClear();
});

const shell = (readOnlyPreview?: boolean, panels: React.ReactNode = null) => (
  <EditorShell
    panels={panels}
    timelineToolbar={null}
    renderClipContent={() => null}
    handleTimelineElementDelete={vi.fn()}
    handleTimelineAssetDrop={vi.fn()}
    handleTimelineFileDrop={vi.fn()}
    handleTimelineElementMove={vi.fn()}
    handleTimelineElementsMove={vi.fn()}
    handleTimelineElementResize={vi.fn()}
    handleTimelineGroupResize={vi.fn()}
    handleToggleTrackHidden={vi.fn()}
    setAudioGroupAttribute={{ setLive: vi.fn(), setQuiet: vi.fn() }}
    handleBlockedTimelineEdit={vi.fn()}
    handleTimelineElementSplit={vi.fn()}
    handleRazorSplit={vi.fn()}
    handleRazorSplitAll={vi.fn()}
    onCopyClip={vi.fn(() => false)}
    onPasteClip={vi.fn(async () => {})}
    onDuplicateClip={vi.fn(async () => false)}
    canPasteClip={vi.fn(() => false)}
    setCompIdToSrc={vi.fn()}
    setCompositionLoading={vi.fn()}
    shouldShowMotionPath={false}
    shouldShowSelectedDomBounds={false}
    readOnlyPreview={readOnlyPreview}
  />
);

describe("EditorShell transcript tab", () => {
  it.each([
    { cloud: true, asr: false, transcript: false },
    { cloud: true, asr: true, transcript: true },
    { cloud: false, asr: false, transcript: true },
  ])("keeps Captions available with cloud=$cloud and hosted ASR=$asr", ({ cloud, asr, transcript }) => {
    setCachedCloudDisklessMode(cloud);
    if (asr) setCloudFeatureOverridesForTest({ asr: true });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      act(() => root.render(
        <I18nProvider initialLocale="zh-CN">
          <StudioHostContext.Provider value={{ mvpEditor: true }}>
            {shell(false, <>
              <Dock.Panel id="captions">{null}</Dock.Panel>
              <Dock.Panel id="transcript">{null}</Dock.Panel>
            </>)}
          </StudioHostContext.Provider>
        </I18nProvider>
      ));
      const tabs = [...host.querySelectorAll('[data-panel-zone="left"] .hf-dock-tab-label')].map(tab => tab.textContent);
      expect(tabs.includes("转写")).toBe(transcript);
      expect(tabs).toContain("字幕");
    } finally {
      act(() => root.unmount());
      setCloudFeatureOverridesForTest(null);
      setCachedCloudDisklessMode(null);
    }
  });
});

describe("EditorShell timeline selection sync", () => {
  it("reports a hidden editor as zero width instead of fitting it to the browser window", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(shell()));
    const editor = host.querySelector('div.flex[tabindex="-1"]')!;
    // Happy DOM has no layout engine. Emulate display:none while the workspace
    // shows model settings, keeping the same mounted editor and callback.
    Object.defineProperty(editor, "clientWidth", { get: () => host.hidden ? 0 : 980 });
    expect(dockHostProbe.width?.()).toBe(980);
    host.hidden = true;
    expect(dockHostProbe.width?.()).toBe(0);
    host.hidden = false;
    expect(dockHostProbe.width?.()).toBe(980);
    act(() => root.unmount());
  });

  it("keeps the timeline store mirrored into the preview selection", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(shell());
    });

    expect(hookMocks.useTimelineSelectionPreviewSync).toHaveBeenCalledOnce();
    expect(hookMocks.useTimelineSelectionPreviewSync).toHaveBeenCalledWith(
      expect.objectContaining({
        activeCompPath: "index.html",
        timelineElements: [],
        domEditSelection: null,
        domEditGroupSelections: [],
      }),
    );

    act(() => root.unmount());
  });

  it("threads the read-only prop into descendants via context, and follows it across renders", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => root.render(shell(true)));
    expect(previewOverlaysProbe.readOnly).toBe(true);
    act(() => root.render(shell(false)));
    expect(previewOverlaysProbe.readOnly).toBe(false);
    act(() => root.render(shell(true)));
    expect(previewOverlaysProbe.readOnly).toBe(true);
    act(() => root.unmount());
  });
});
