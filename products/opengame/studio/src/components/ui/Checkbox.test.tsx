// @vitest-environment happy-dom

import React, { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanupMounted, mountHost } from "./mountHost.testHelpers";
import { Checkbox } from "./Checkbox";

afterEach(cleanupMounted);

it("exposes role=checkbox, aria-label, and toggles checked state on click", () => {
  const onCheckedChange = vi.fn();
  const host = mountHost(
    <Checkbox aria-label="Select item" checked={false} onCheckedChange={onCheckedChange} />,
  );

  const box = host.querySelector<HTMLInputElement>('[role="checkbox"][aria-label="Select item"]');
  expect(box).not.toBeNull();
  expect(box?.getAttribute("aria-checked")).toBe("false");

  act(() => {
    box!.click();
  });

  expect(onCheckedChange).toHaveBeenCalledWith(true);
});

it("sets aria-checked=mixed and DOM indeterminate when mixed is true", () => {
  const host = mountHost(<Checkbox aria-label="Select visible" checked={false} mixed />);

  const box = host.querySelector<HTMLInputElement>('[role="checkbox"][aria-label="Select visible"]');
  expect(box).not.toBeNull();
  expect(box?.getAttribute("aria-checked")).toBe("mixed");
  expect(box?.indeterminate).toBe(true);
});
