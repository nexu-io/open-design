// @vitest-environment happy-dom

import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupMounted, mountHost } from "./mountHost.testHelpers";
import { Skeleton } from "./Skeleton";

afterEach(cleanupMounted);

describe("Skeleton", () => {
  it("renders a span host wrapping open-design-ui SkeletonBlock with aria-hidden and animation enabled by default", () => {
    const host = mountHost(<Skeleton className="h-10 w-16" style={{ opacity: 0.8 }} />);
    const wrapper = host.querySelector<HTMLElement>('span[aria-hidden="true"]');
    const block = wrapper?.querySelector<HTMLElement>('[data-odui-component="skeleton"][data-slot="skeleton-block"]');

    expect(wrapper).not.toBeNull();
    expect(wrapper?.getAttribute("data-animated")).toBe("true");
    expect(wrapper?.className).toContain("h-10");
    expect(wrapper?.className).toContain("w-16");
    expect(wrapper?.className).toContain("rounded-md");
    expect(wrapper?.style.opacity).toBe("0.8");
    expect(block).not.toBeNull();
    expect(block?.getAttribute("aria-hidden")).toBe("true");
    expect(block?.getAttribute("data-animation")).toBe("true");
  });

  it("omits animation attributes when animated is false and lets consumer radius override default", () => {
    const host = mountHost(<Skeleton animated={false} className="rounded-full" />);
    const wrapper = host.querySelector<HTMLElement>('span[aria-hidden="true"]');
    const block = wrapper?.querySelector<HTMLElement>('[data-odui-component="skeleton"][data-slot="skeleton-block"]');

    expect(wrapper).not.toBeNull();
    expect(wrapper?.getAttribute("data-animated")).toBeNull();
    expect(wrapper?.className).toContain("rounded-full");
    expect(wrapper?.className).not.toContain("rounded-md");
    expect(block).not.toBeNull();
    expect(block?.getAttribute("aria-hidden")).toBe("true");
    expect(block?.getAttribute("data-animation")).toBeNull();
  });
});
