// @vitest-environment happy-dom

import React, { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanupMounted, mountHost } from "./mountHost.testHelpers";
import { Select } from "./Select";

afterEach(cleanupMounted);

const OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "name", label: "Name" },
];

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

it("renders the selected label while closed without mounting listbox options", () => {
  const host = mountHost(
    <Select label="Sort" value="oldest" options={OPTIONS} onCommit={vi.fn()} />,
  );

  const trigger = host.querySelector<HTMLElement>('[role="combobox"]');
  expect(trigger?.textContent).toContain("Oldest first");
  expect(trigger?.getAttribute("data-slot")).toBe("select-trigger");
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  expect(document.querySelectorAll(".om-select-option").length).toBe(0);
});

it("mounts options on open and commits the chosen value", async () => {
  const onCommit = vi.fn();
  const onTrack = vi.fn();
  const host = mountHost(
    <Select label="Sort" value="newest" options={OPTIONS} onCommit={onCommit} onTrack={onTrack} />,
  );

  const trigger = host.querySelector<HTMLElement>('[role="combobox"]')!;
  act(() => trigger.click());
  await settle();

  expect(document.querySelector('[data-slot="select-popup"]')).not.toBeNull();
  const items = Array.from(document.querySelectorAll<HTMLElement>('[data-slot="select-item"]'));
  expect(items.length).toBe(3);

  const target = items.find((item) => item.textContent?.includes("Name"));
  expect(target).toBeTruthy();
  act(() => target!.click());
  await settle();

  expect(onCommit).toHaveBeenCalledWith("name");
  expect(onTrack).toHaveBeenCalledTimes(1);
});

it("preserves closed-state keyboard typeahead and ArrowDown open after focusing trigger", async () => {
  const onCommit = vi.fn();
  const host = mountHost(
    <Select label="Sort" value="newest" options={OPTIONS} onCommit={onCommit} />,
  );

  const trigger = host.querySelector<HTMLElement>('[role="combobox"]')!;
  act(() => trigger.focus());
  await settle();

  // Closed-state typeahead commits matching option without requiring a prior click.
  act(() => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "o", bubbles: true }));
  });
  await settle();
  expect(onCommit).toHaveBeenCalledWith("oldest");

  // Pressing ArrowDown on a focused trigger opens the popup cleanly.
  act(() => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await settle();
  expect(document.querySelectorAll(".om-select-option").length).toBe(3);
});
