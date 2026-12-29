// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  PREVIEW_RASTER_ATTR,
  RUNTIME_STAMPED_ATTR,
  STUDIO_PREVIEW_LAZY_ATTR,
} from "@hyperframes/core/studio-preview-mark";
import { ensureHfIds as nativeIds } from "@hyperframes/parsers/hf-ids";
import { ensureHfIds } from "../../../packages/edit-core/hf-ids.ts";
import { liveMarkupWithoutPreviewMarks, parseSavedSource } from "./authoredSource";

vi.mock("../../../packages/edit-core/hf-ids.ts", { spy: true });

it("parses the exact native preview bytes for repeated elements and a reserved ID", () => {
  const twins = "<div>item5448</div><div>item11942</div>".repeat(16);
  const html = `${twins}<template data-composition-id="scene"><div data-hf-id="hf-fqbm"></div></template>`;
  const expected = nativeIds(html);
  const doc = parseSavedSource(html);
  expect(ensureHfIds).toHaveReturnedWith(expected);
  expect(doc.body.innerHTML).toBe(new DOMParser().parseFromString(expected, "text/html").body.innerHTML);
});

describe("liveMarkupWithoutPreviewMarks", () => {
  it("drops the preview's raster mark from an element and its descendants", () => {
    const live = document.createElement("div");
    live.innerHTML = `<div class="line" ${PREVIEW_RASTER_ATTR}><span class="word">LOUD</span></div>`;
    live.setAttribute(PREVIEW_RASTER_ATTR, "");
    expect(liveMarkupWithoutPreviewMarks(live)).toBe(
      '<div><div class="line"><span class="word">LOUD</span></div></div>',
    );
    expect(live.hasAttribute(PREVIEW_RASTER_ATTR)).toBe(true);
  });

  it("gives a lazily previewed image back its authored loading", () => {
    const live = document.createElement("div");
    live.innerHTML = `<img src="a.png" loading="lazy" ${STUDIO_PREVIEW_LAZY_ATTR}>`;
    expect(liveMarkupWithoutPreviewMarks(live)).toBe('<div><img src="a.png"></div>');
  });

  it("drops the runtime's stamp so copied markup cannot carry it into a project file", () => {
    const live = document.createElement("div");
    live.innerHTML = `<div id="title" data-start="0" data-duration="10" ${RUNTIME_STAMPED_ATTR}="1"></div>`;
    live.setAttribute(RUNTIME_STAMPED_ATTR, "1");
    expect(liveMarkupWithoutPreviewMarks(live)).toBe(
      '<div><div id="title" data-start="0" data-duration="10"></div></div>',
    );
  });
});
