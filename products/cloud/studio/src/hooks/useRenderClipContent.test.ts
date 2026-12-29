// @vitest-environment happy-dom

import { resetPublicBaseCache } from "../../../shared/public-base";
import { publicUrl } from "../utils/publicBase";
import React, { act, isValidElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { CompositionThumbnail, VideoThumbnail } from "../player";
import { AudioWaveform } from "../player/components/AudioWaveform";
import { AudibleVideoClipContent } from "../player/components/AudibleVideoClipContent";
import { ImageThumbnail } from "../player/components/ImageThumbnail";
import { TextClipContent } from "../player/components/TextClipContent";
import { ClipPeakMarks } from "../player/components/ClipPeakMarks";

function unwrapPeakMarks(node: ReactNode): ReactNode {
  return isValidElement<{ children?: ReactNode }>(node) && node.type === ClipPeakMarks
    ? node.props.children
    : node;
}
import type { TimelineClipRenderContext } from "../player/components/TimelineTypes";
import { usePlayerStore, type TimelineElement } from "../player/store/playerStore";
import { buildCompositionThumbnailUrl } from "../player/components/CompositionThumbnail";
import { compositionCardThumbnailUrl } from "../components/sidebar/CompositionsTab";
import { normalizeCompositionSrc } from "./useRenderClipContent";
import { useRenderClipContent } from "./useRenderClipContent";
import { StudioHostContext } from "../motion/StudioHost";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  usePlayerStore.setState({ thumbnailMode: "hidden", elements: [], thumbnailRevisions: {} });
  document.body.innerHTML = "";
});

describe("normalizeCompositionSrc", () => {
  const origin = "http://localhost:5190";
  const pid = "my-project";

  it("strips absolute preview URL to relative path", () => {
    const result = normalizeCompositionSrc(
      "http://localhost:5190/api/projects/my-project/preview/compositions/intro.html",
      pid,
      origin,
    );
    expect(result).toBe("compositions/intro.html");
  });

  it("preserves already-relative paths", () => {
    const result = normalizeCompositionSrc("compositions/intro.html", pid, origin);
    expect(result).toBe("compositions/intro.html");
  });

  it("preserves absolute URLs from different origins", () => {
    const result = normalizeCompositionSrc(
      "https://cdn.example.com/compositions/intro.html",
      pid,
      origin,
    );
    expect(result).toBe("https://cdn.example.com/compositions/intro.html");
  });

  it("preserves absolute URLs for different projects", () => {
    const result = normalizeCompositionSrc(
      "http://localhost:5190/api/projects/other-project/preview/compositions/intro.html",
      pid,
      origin,
    );
    expect(result).toBe(
      "http://localhost:5190/api/projects/other-project/preview/compositions/intro.html",
    );
  });

  it("handles nested composition paths", () => {
    const result = normalizeCompositionSrc(
      "http://localhost:5190/api/projects/my-project/preview/compositions/scenes/hero.html",
      pid,
      origin,
    );
    expect(result).toBe("compositions/scenes/hero.html");
  });
});

describe("useRenderClipContent", () => {
  function renderClipContent(
    el: TimelineElement,
    activePreviewUrl: string | null = "/api/projects/my-project/preview",
    context?: TimelineClipRenderContext,
    mvpEditor = false,
    fileTreeLoaded = true,
    fileTree?: readonly string[],
  ): ReactNode {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    let content: ReactNode = null;

    function Harness() {
      const render = useRenderClipContent({
        fileTreeLoaded,
        fileTree,
        projectIdRef: { current: "my-project" },
        compIdToSrc: new Map(),
        activePreviewUrl,
        effectiveTimelineDuration: 12,
      });
      content = render(el, { clip: "#222", label: "#fff" }, context);
      return null;
    }

    act(() => {
      root.render(
        React.createElement(
          StudioHostContext.Provider,
          { value: { mvpEditor } },
          React.createElement(Harness),
        ),
      );
    });
    act(() => root.unmount());
    return unwrapPeakMarks(content);
  }

  it("keeps one renderer while the timeline's elements change, so no clip redraws for it", () => {
    const projectIdRef = { current: "my-project" };
    const compIdToSrc = new Map<string, string>();
    const renderers: unknown[] = [];
    function Harness() {
      renderers.push(
        useRenderClipContent({
          fileTreeLoaded: true,
          projectIdRef,
          compIdToSrc,
          activePreviewUrl: null,
          effectiveTimelineDuration: 12,
        }),
      );
      return null;
    }
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(React.createElement(Harness)));
    act(() =>
      usePlayerStore.setState({
        elements: [{ id: "a", tag: "audio", start: 0, duration: 1, track: 1 }],
      }),
    );
    act(() => root.unmount());

    expect(new Set(renderers).size).toBe(1);
  });

  function renderRaw(el: TimelineElement): ReactNode {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    let content: ReactNode = null;
    function Harness() {
      const render = useRenderClipContent({
        fileTreeLoaded: true,
        projectIdRef: { current: "my-project" },
        compIdToSrc: new Map(),
        activePreviewUrl: null,
        effectiveTimelineDuration: 12,
      });
      content = render(el, { clip: "#222", label: "#fff" });
      return null;
    }
    act(() => root.render(React.createElement(Harness)));
    act(() => root.unmount());
    return content;
  }

  it("wraps a clip's waveform in peak marks at its own gain over its played source window", () => {
    const content = renderRaw({
      id: "voiceover",
      tag: "audio",
      start: 1,
      duration: 4,
      track: 1,
      src: "assets/voiceover.mp3",
      playbackStart: 2,
      playbackRate: 1.5,
      volume: 2,
    });
    expect(isValidElement(content) && content.type).toBe(ClipPeakMarks);
    if (isValidElement<Record<string, unknown>>(content)) {
      expect(content.props).toMatchObject({
        peaksUrl: "/api/projects/my-project/peaks/assets/voiceover.mp3",
        sourceWindow: { mediaStart: 2, sourceSpan: 6 },
        gain: 2,
      });
    }
  });

  it.each(["", "/studio", "/studio/_api/site"])("routes preview and waveform once with API prefix %j", (prefix) => {
    const meta = document.createElement("meta");
    if (prefix) {
      meta.name = "od-public-base";
      meta.content = "/studio";
      Object.assign(meta.dataset, { origin: location.origin, api: prefix, auth: prefix, assets: prefix });
      document.head.append(meta);
    }
    resetPublicBaseCache();
    try {
      const preview = `${prefix}/api/projects/my-project/preview/assets/a%20b.mp3`;
      const content = renderClipContent({
        id: "audio", tag: "audio", start: 0, duration: 4, track: 1, src: location.origin + preview,
      });
      if (!isValidElement<{ audioUrl: string; waveformUrl: string }>(content)) throw new Error("Missing waveform");
      expect(new URL(publicUrl(content.props.audioUrl), location.origin).pathname).toBe(preview);
      expect(publicUrl(content.props.waveformUrl)).toBe(`${prefix}/api/projects/my-project/waveform/assets/a%20b.mp3`);
    } finally {
      meta.remove();
      resetPublicBaseCache();
    }
  });

  it("renders audio clips as waveforms even when a composition preview URL is active", () => {
    const content = renderClipContent({
      id: "voiceover",
      tag: "audio",
      start: 1,
      duration: 4,
      track: 1,
      src: "assets/voiceover.mp3",
    });

    expect(isValidElement(content)).toBe(true);
    if (isValidElement<{ sourceKind: string }>(content)) {
      expect(content.type).toBe(AudioWaveform);
      expect(content.props.sourceKind).toBe("audio");
    }
  });

  it("treats detached audio that still points at a video file as a video source", () => {
    const content = renderClipContent({
      id: "talk-audio",
      tag: "audio",
      start: 0,
      duration: 4,
      track: 1,
      src: "assets/talk.mp4?v=2",
    });

    expect(isValidElement<{ sourceKind: string }>(content) && content.props.sourceKind).toBe("video");
  });

  it("routes root-relative iframe media back through the active project", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive" });
    const resolvedRootMedia = `${window.location.origin}/assets/clip.mp4`;
    const video = renderClipContent(
      {
        id: "video",
        tag: "video",
        start: 0,
        duration: 4,
        track: 0,
        src: resolvedRootMedia,
      },
      null,
    );
    const audio = renderClipContent({
      id: "audio",
      tag: "audio",
      start: 0,
      duration: 4,
      track: 1,
      src: resolvedRootMedia,
    });

    expect(isValidElement<{ videoSrc: string }>(video)).toBe(true);
    expect(isValidElement<{ audioUrl: string; waveformUrl: string }>(audio)).toBe(true);
    if (isValidElement<{ videoSrc: string }>(video)) {
      expect(video.props.videoSrc).toBe("/api/projects/my-project/preview/assets/clip.mp4");
    }
    if (isValidElement<{ audioUrl: string; waveformUrl: string }>(audio)) {
      expect(audio.props).toMatchObject({
        audioUrl: "/api/projects/my-project/preview/assets/clip.mp4",
        waveformUrl: "/api/projects/my-project/waveform/assets/clip.mp4",
      });
    }
  });

  it("marks hidden audio muted and leaves the link to the chain badge", () => {
    usePlayerStore.setState({
      thumbnailMode: "hidden",
      elements: [
        {
          id: "picture",
          tag: "video",
          start: 0,
          duration: 4,
          track: 0,
          src: "assets/clip.mp4",
        },
      ],
    });
    const linked = renderClipContent({
      id: "bed",
      tag: "audio",
      start: 0,
      duration: 4,
      track: 1,
      src: "assets/clip.mp4",
      link: "lk-1",
      hidden: true,
    });
    expect(isValidElement<{ linked?: boolean; muted: boolean }>(linked)).toBe(true);
    if (isValidElement<{ linked?: boolean; muted: boolean }>(linked)) {
      expect(linked.props.linked).toBeUndefined();
      expect(linked.props.muted).toBe(true);
    }
  });

  it("draws a waveform strip under the thumbnails of a video with sound", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive" });
    const content = renderClipContent(
      {
        id: "talk",
        tag: "video",
        start: 0,
        duration: 4,
        track: 0,
        src: "talk.mp4",
        hasAudio: true,
      },
      null,
    );
    expect(isValidElement<{ thumbnail: ReactNode; waveform: ReactNode }>(content)).toBe(true);
    if (!isValidElement<{ thumbnail: ReactNode; waveform: ReactNode }>(content)) return;
    expect(content.type).toBe(AudibleVideoClipContent);
    const { thumbnail } = content.props;
    const waveform = unwrapPeakMarks(content.props.waveform);
    expect(isValidElement(thumbnail) && thumbnail.type).toBe(VideoThumbnail);
    expect(isValidElement<{ waveformUrl: string }>(waveform) && waveform.props.waveformUrl).toBe(
      "/api/projects/my-project/waveform/talk.mp4",
    );
    expect(isValidElement<{ sourceKind: string }>(waveform) && waveform.props.sourceKind).toBe("video");
    expect(isValidElement<{ labelInset?: number }>(waveform) && waveform.props.labelInset).toBe(0);
  });

  it("shows only video frames in MVP while retaining independent audio waveforms", () => {
    const video: TimelineElement = {
      id: "talk",
      tag: "video",
      start: 0,
      duration: 4,
      track: 0,
      src: "talk.mp4",
      hasAudio: true,
    };
    usePlayerStore.setState({ thumbnailMode: "adaptive" });
    const content = renderClipContent(video, null, undefined, true);
    expect(isValidElement(content) && content.type).toBe(VideoThumbnail);
    for (const thumbnailMode of ["adaptive", "hidden"] as const) {
      usePlayerStore.setState({ thumbnailMode });
      const audio = renderClipContent(
        { ...video, id: "audio", tag: "audio", track: 1 },
        null,
        undefined,
        true,
      );
      expect(isValidElement(audio) && audio.type).toBe(AudioWaveform);
    }
    expect(renderClipContent(video, null, undefined, true)).toBeNull();
  });

  it("keeps a muted or silent video to thumbnails only", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive" });
    for (const extra of [{ hasAudio: true, muted: true }, { hasAudio: false }]) {
      const content = renderClipContent(
        { id: "b", tag: "video", start: 0, duration: 4, track: 0, src: "b.mp4", ...extra },
        null,
      );
      expect(isValidElement(content) && content.type).toBe(VideoThumbnail);
    }
  });

  it("still shows the sound strip when thumbnails are off", () => {
    const content = renderClipContent(
      {
        id: "talk",
        tag: "video",
        start: 0,
        duration: 4,
        track: 0,
        src: "talk.mp4",
        hasAudio: true,
      },
      null,
    );
    expect(isValidElement(content) && content.type).toBe(AudibleVideoClipContent);
    if (isValidElement<{ waveform: ReactNode }>(content)) {
      const waveform = unwrapPeakMarks(content.props.waveform);
      expect(isValidElement<{ sourceKind: string }>(waveform) && waveform.props.sourceKind).toBe("video");
    }
  });

  it("gives a layer spanning the whole film its own frame, whatever its id", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive" });
    for (const id of ["waves", "background-glyphs"]) {
      const content = renderClipContent({ id, tag: "div", start: 0, duration: 12, track: 0 }, null);
      expect(isValidElement(content) && content.type).toBe(CompositionThumbnail);
    }
  });

  it("draws a text layer's own words instead of capturing them", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive" });
    const content = renderClipContent(
      { id: "title", tag: "h1", start: 0, duration: 12, track: 0, text: { value: "Ship it" } },
      null,
    );
    expect(isValidElement(content) && content.type).toBe(TextClipContent);
  });

  it("waits for the file listing before mounting a composition filmstrip", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive" });
    const clip = { id: "intro", tag: "div", start: 0, duration: 4, track: 0, compositionSrc: "compositions/intro.html" };
    expect(renderClipContent(clip, null, undefined, false, false)).toBeNull();
    const ready = renderClipContent(clip, null, undefined, false, true);
    expect(isValidElement(ready) && ready.type).toBe(CompositionThumbnail);
  });

  it("passes empty labels to thumbnail content so TimelineClip owns clip names", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive" });

    const cases: Array<{ content: ReactNode; type: unknown }> = [
      {
        content: renderClipContent({
          id: "voiceover",
          tag: "audio",
          start: 1,
          duration: 4,
          track: 1,
          src: "assets/voiceover.mp3",
        }),
        type: AudioWaveform,
      },
      {
        content: renderClipContent({
          id: "nested",
          tag: "div",
          start: 0,
          duration: 4,
          track: 0,
          compositionSrc: "compositions/nested.html",
        }),
        type: CompositionThumbnail,
      },
      {
        content: renderClipContent(
          {
            id: "clip-video",
            tag: "video",
            start: 0,
            duration: 4,
            track: 0,
            src: "assets/clip.mp4",
          },
          null,
        ),
        type: VideoThumbnail,
      },
      {
        content: renderClipContent(
          {
            id: "headline",
            tag: "div",
            start: 1,
            duration: 4,
            track: 0,
          },
          null,
        ),
        type: CompositionThumbnail,
      },
    ];

    for (const item of cases) {
      expect(isValidElement<{ label: string }>(item.content)).toBe(true);
      if (isValidElement<{ label: string }>(item.content)) {
        expect(item.content.type).toBe(item.type);
        expect(item.content.props.label).toBe("");
      }
    }
  });

  it("forwards the viewport priority to video media work", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive", timelineSessionEpoch: 7 });

    const content = renderClipContent(
      {
        id: "clip-video",
        tag: "video",
        start: 0,
        duration: 4,
        track: 0,
        src: "assets/clip.mp4",
      },
      null,
      { priority: "interaction", rich: true },
    );

    expect(
      isValidElement<{
        projectId: string;
        sessionEpoch: number;
        priority: string;
      }>(content),
    ).toBe(true);
    if (isValidElement(content)) {
      expect(content.props).toMatchObject({
        projectId: "my-project",
        sessionEpoch: 7,
        priority: "interaction",
      });
      expect(content.props).not.toHaveProperty("rich");
    }
  });

  it.each(["img", "video"])("refreshes a mounted %s thumbnail after a same-path asset change", (tag) => {
    usePlayerStore.setState({ thumbnailMode: "adaptive", thumbnailRevisions: {} });
    const host = document.createElement("div");
    const root = createRoot(host);
    const source = `${window.location.origin}/api/projects/my-project/preview/assets/my%20clip.${tag === "img" ? "svg" : "mp4"}?v=original#frame`;
    let content: ReactNode = null;
    function Harness() {
      const render = useRenderClipContent({
        fileTreeLoaded: true,
        projectIdRef: { current: "my-project" }, compIdToSrc: new Map(),
        activePreviewUrl: null, effectiveTimelineDuration: 7,
      });
      content = render({ id: "clip", tag, src: source, start: 0, duration: 7, track: 0 }, { clip: "#222", label: "#fff" });
      return null;
    }
    const src = () => isValidElement<{ imageSrc?: string; videoSrc?: string }>(content)
      ? content.props.imageSrc ?? content.props.videoSrc : undefined;
    try {
      act(() => root.render(React.createElement(Harness)));
      expect(src()).toBe(source);
      act(() => usePlayerStore.getState().bumpThumbnailRevisions(null, "index.html"));
      expect(src()).toBe(source);
      const assetPath = tag === "img" ? "./assets/my clip.svg" : "assets\\my clip.mp4";
      act(() => usePlayerStore.getState().bumpThumbnailRevisions(null, assetPath));
      const updated = new URL(src()!);
      expect(updated.searchParams.get("revision")).toBe("1");
      expect(updated.searchParams.get("v")).toBe("original");
      expect(updated.hash).toBe("#frame");
      act(() => usePlayerStore.getState().bumpThumbnailRevisions(null, assetPath));
      expect(new URL(src()!).searchParams.get("revision")).toBe("2");
    } finally { act(() => root.unmount()); }
  });

  it.each(["https://cdn.example.com/clip.png?signature=keep", "data:image/png;base64,eA==", "blob:http://localhost/asset"])(
    "preserves non-project thumbnail source %s after a local edit", (src) => {
      usePlayerStore.setState({ thumbnailMode: "adaptive", thumbnailRevisions: { "*": 3 } });
      const content = renderClipContent({ id: "clip", tag: "img", src, start: 0, duration: 7, track: 0 }, null);
      expect(isValidElement(content) && content.props).toMatchObject({ imageSrc: src });
    },
  );

  it("finds the revision of a composition mounted with a ./ path", () => {
    usePlayerStore.setState({
      thumbnailMode: "adaptive",
      thumbnailRevisions: { "compositions/nested.html": 2 },
    });

    const content = renderClipContent({
      id: "nested",
      tag: "div",
      start: 0,
      duration: 4,
      track: 0,
      compositionSrc: "./compositions/nested.html",
    });

    expect(isValidElement(content) && content.props).toMatchObject({ contentRevision: 2 });
  });

  it("forwards persisted content revision to mounted composition thumbnails", () => {
    usePlayerStore.setState({
      thumbnailMode: "adaptive",
      timelineSessionEpoch: 7,
      thumbnailRevisions: { "*": 11, "compositions/nested.html": 2, "compositions/other.html": 5 },
    });

    const content = renderClipContent({
      id: "nested",
      tag: "div",
      start: 0,
      duration: 4,
      track: 0,
      compositionSrc: "compositions/nested.html",
    });

    expect(isValidElement(content)).toBe(true);
    if (isValidElement(content)) {
      expect(content.type).toBe(CompositionThumbnail);
      expect(content.props).toMatchObject({
        projectId: "my-project",
        sessionEpoch: 7,
        // its own composition's revision plus the all-compositions one, not a sibling's
        contentRevision: 13,
      });
    }
  });

  it.each(["compositions/scene-0.html", "compositions/scene [v2].html", "compositions/100%.html"])(
    "asks for the same thumbnail as the card of %s, so one render serves both",
    (compositionSrc) => {
      usePlayerStore.setState({
        thumbnailMode: "adaptive",
        thumbnailRevisions: { [compositionSrc]: 3 },
      });

      const content = renderClipContent({
        id: "scene-0",
        tag: "div",
        start: 10,
        duration: 5,
        track: 0,
        compositionSrc,
      });

      expect(isValidElement(content)).toBe(true);
      if (!isValidElement(content)) return;
      const clipUrl = buildCompositionThumbnailUrl({
        ...(content.props as Parameters<typeof buildCompositionThumbnailUrl>[0]),
        origin: window.location.origin,
      });
      expect(clipUrl).toBe(compositionCardThumbnailUrl("my-project", compositionSrc, 3));
    },
  );

  it("routes drilled-in <video> and <img> clips to native media thumbnails instead of CompositionThumbnail", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive" });
    const drilledPreview = "/api/projects/my-project/preview/comp/compositions/scene.html";

    const video = renderClipContent(
      {
        id: "hero-vid",
        tag: "video",
        start: 1,
        duration: 5,
        track: 0,
        src: "../assets/demo.mp4",
        sourceFile: "compositions/scene.html",
      },
      drilledPreview,
    );
    expect(isValidElement<{ videoSrc: string }>(video)).toBe(true);
    if (isValidElement<{ videoSrc: string }>(video)) {
      expect(video.type).toBe(VideoThumbnail);
      expect(video.props.videoSrc).toBe("/api/projects/my-project/preview/assets/demo.mp4");
    }

    const image = renderClipContent(
      {
        id: "hero-img",
        tag: "img",
        start: 0,
        duration: 4,
        track: 0,
        src: "../assets/banner.png",
        sourceFile: "compositions/scene.html",
      },
      drilledPreview,
    );
    expect(isValidElement<{ imageSrc: string }>(image)).toBe(true);
    if (isValidElement<{ imageSrc: string }>(image)) {
      expect(image.type).toBe(ImageThumbnail);
      expect(image.props.imageSrc).toBe("/api/projects/my-project/preview/assets/banner.png");
    }

    // Non-media elements inside a drilled-in composition still render via CompositionThumbnail.
    const box = renderClipContent(
      {
        id: "card",
        tag: "div",
        start: 0,
        duration: 4,
        track: 0,
        selector: "#card",
      },
      drilledPreview,
    );
    expect(isValidElement(box) && box.type).toBe(CompositionThumbnail);
  });

  it("keeps preview-root-relative bare media paths intact and only rebases sibling bare paths that exist in fileTree", () => {
    usePlayerStore.setState({ thumbnailMode: "adaptive" });
    const drilledPreview = "/api/projects/my-project/preview/comp/compositions/scene.html";
    const fileTree = [
      "index.html",
      "compositions/scene.html",
      "media/intro.mp4",
      "compositions/media/nested.mp4",
      "compositions/sibling.png",
    ];

    // Root-level bare path under media/ must stay root-relative (not compositions/media/intro.mp4).
    const rootMedia = renderClipContent(
      {
        id: "root-vid",
        tag: "video",
        start: 0,
        duration: 4,
        track: 0,
        src: "media/intro.mp4",
        sourceFile: "compositions/scene.html",
      },
      drilledPreview,
      undefined,
      false,
      true,
      fileTree,
    );
    expect(isValidElement<{ videoSrc: string }>(rootMedia) && rootMedia.type).toBe(VideoThumbnail);
    if (isValidElement<{ videoSrc: string }>(rootMedia)) {
      expect(rootMedia.props.videoSrc).toBe("/api/projects/my-project/preview/media/intro.mp4");
    }

    // Already-rewritten compositions/media/nested.mp4 must NOT be double-prefixed.
    const rewrittenMedia = renderClipContent(
      {
        id: "rewritten-vid",
        tag: "video",
        start: 0,
        duration: 4,
        track: 0,
        src: "compositions/media/nested.mp4",
        sourceFile: "compositions/scene.html",
      },
      drilledPreview,
      undefined,
      false,
      true,
      fileTree,
    );
    expect(isValidElement<{ videoSrc: string }>(rewrittenMedia) && rewrittenMedia.type).toBe(VideoThumbnail);
    if (isValidElement<{ videoSrc: string }>(rewrittenMedia)) {
      expect(rewrittenMedia.props.videoSrc).toBe(
        "/api/projects/my-project/preview/compositions/media/nested.mp4",
      );
    }

    // Bare sibling path that actually exists beside the composition resolves relative to sourceFile.
    const siblingImg = renderClipContent(
      {
        id: "sib-img",
        tag: "img",
        start: 0,
        duration: 3,
        track: 0,
        src: "sibling.png",
        sourceFile: "compositions/scene.html",
      },
      drilledPreview,
      undefined,
      false,
      true,
      fileTree,
    );
    expect(isValidElement<{ imageSrc: string }>(siblingImg) && siblingImg.type).toBe(ImageThumbnail);
    if (isValidElement<{ imageSrc: string }>(siblingImg)) {
      expect(siblingImg.props.imageSrc).toBe("/api/projects/my-project/preview/compositions/sibling.png");
    }

    // Dot-relative ./ paths always resolve relative to sourceFile even without fileTree.
    const dotImg = renderClipContent(
      {
        id: "dot-img",
        tag: "img",
        start: 0,
        duration: 3,
        track: 0,
        src: "./sibling.png",
        sourceFile: "compositions/scene.html",
      },
      drilledPreview,
    );
    expect(isValidElement<{ imageSrc: string }>(dotImg) && dotImg.type).toBe(ImageThumbnail);
    if (isValidElement<{ imageSrc: string }>(dotImg)) {
      expect(dotImg.props.imageSrc).toBe("/api/projects/my-project/preview/compositions/sibling.png");
    }
  });
});
