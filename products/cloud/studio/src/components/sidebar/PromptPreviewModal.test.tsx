// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from "vitest";
import { PromptPreviewModal } from "./PromptPreviewModal";
import { cleanupMounted, mountHost } from "../ui/mountHost.testHelpers";

afterEach(cleanupMounted);

describe("PromptPreviewModal", () => {
  it("gives the prompt editor a stable accessible name", () => {
    const prompt = "Change the title";
    const title = "Example";
    mountHost(<PromptPreviewModal title={title} prompt={prompt} onClose={() => {}} />);
    const dialog = document.querySelector('[role="dialog"]');
    const labelledBy = dialog?.getAttribute("aria-labelledby");
    const dialogName = dialog?.getAttribute("aria-label")
      ?? (labelledBy ? document.getElementById(labelledBy)?.textContent?.trim() : null);
    const textarea = document.querySelector("textarea");

    expect(dialogName).toBe("Ask agent: Example");
    expect(textarea?.getAttribute("aria-label")).toBe("Prompt");
    expect(textarea?.getAttribute("aria-label")).not.toBe(prompt);
    expect(textarea?.getAttribute("aria-label")).not.toBe(dialogName);
  });
});
