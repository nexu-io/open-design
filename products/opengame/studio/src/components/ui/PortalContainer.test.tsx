// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { Button } from "open-design-ui/button";
import { cleanupMounted, mountHost } from "./mountHost.testHelpers";
import { StudioPortalProvider } from "./PortalContainer";
import { Popover } from "./Popover";
import { Select } from "./Select";

const product = document.createElement("div");
const explicit = document.createElement("div");
afterEach(() => {
  cleanupMounted();
  product.remove();
  explicit.remove();
  expect(document.querySelector("[data-game-directory]")).toBeNull();
});

it.each(["standalone", "mounted", "inline", "explicit"])("keeps the %s popover in its intended container", async (mode) => {
  document.body.append(product, explicit);
  const directory = (
    <Popover open onOpenChange={vi.fn()} initialFocus={false} aria-label="Platforms"
      container={mode === "inline" ? null : mode === "explicit" ? explicit : undefined}
      trigger={<Button type="button" variant="plain">View all</Button>}>
      <div data-game-directory="" />
    </Popover>
  );
  const host = mountHost(mode === "standalone" ? directory : (
    <StudioPortalProvider value={product}>{directory}</StudioPortalProvider>
  ));
  await act(async () => {});
  const panel = document.querySelector("[data-game-directory]");
  expect(panel).not.toBeNull();
  expect(product.contains(panel)).toBe(mode === "mounted");
  expect(explicit.contains(panel)).toBe(mode === "explicit");
  expect(host.contains(panel)).toBe(mode === "inline");
});

it("mounts the open select inside the product without locking the shell", async () => {
  const overflow = () => [document.body.style.overflowY, document.documentElement.style.overflowY];
  const initial = overflow();
  document.body.append(product);
  const host = mountHost(
    <StudioPortalProvider value={product}>
      <Select label="Sort" value="rank" options={[{ label: "Rank", value: "rank" }]} onCommit={vi.fn()} />
    </StudioPortalProvider>,
  );
  await act(async () => host.querySelector<HTMLElement>('[role="combobox"]')!.click());
  expect(product.querySelector('[data-slot="select-popup"]')).not.toBeNull();
  expect(overflow()).toEqual(initial);
});
