// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";
import { loadStylesheet, STYLES_DIR } from "../../styles/styleSources";
import { createHappyDomRootHarness } from "./testRootHarness";
import { AudibleVideoClipContent } from "./AudibleVideoClipContent";

const harness = createHappyDomRootHarness();

async function studioCss() {
  const compiled = await compile(
    '@import "./studio.css";\n@import "./components.css";',
    {
      base: STYLES_DIR,
      loadStylesheet: async (id, base) => loadStylesheet(id, base),
    },
  );
  return compiled.build([]);
}

async function renderStrip(wave: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  await act(async () => {
    harness
      .mount(host)
      .render(<AudibleVideoClipContent thumbnail={<span>frames</span>} waveform={wave} />);
  });
  return host;
}

describe("AudibleVideoClipContent", () => {
  it("draws the sound on the audio clip's own surface, under half the clip", async () => {
    const host = await renderStrip(<span>wave</span>);
    const strip = host.querySelector<HTMLElement>('[data-testid="audible-video-wave"]');
    expect(strip?.textContent).toBe("wave");
    expect(strip?.style.backgroundColor).toBe("var(--timeline-video-wave-bg)");
    expect(strip?.style.height).toBe("50%");
    expect(strip?.previousElementSibling?.getAttribute("style")).toContain("bottom: 50%");
  });

  it("keeps only the peak mark in the strip, above the waveform canvas layer", async () => {
    const style = document.createElement("style");
    style.textContent = await studioCss();
    document.head.appendChild(style);
    const host = await renderStrip(
      <span data-peak-badge>
        ▲<span data-peak-text> peaks +0.7 dBFS</span>
      </span>,
    );
    const badge = host.querySelector<HTMLElement>("[data-peak-badge]")!;
    const text = host.querySelector<HTMLElement>("[data-peak-text]")!;
    expect(getComputedStyle(text).display).toBe("none");
    // The waveform canvas sits in a z-index 10 layer (AudioWaveform).
    expect(Number(getComputedStyle(badge).zIndex)).toBeGreaterThan(10);
    style.remove();
  });
});
