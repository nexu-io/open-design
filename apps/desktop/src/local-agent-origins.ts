import { targets } from "./cloud-build.js";

// The staging target exists only in development and private team builds. Public
// staging replaces cloud-build.js with an empty target map.
export function stagingStudioOrigin(): string | null {
  const target: unknown = (targets as Record<string, unknown>).test;
  if (typeof target !== "string" || target.length === 0) return null;
  try {
    return new URL(target).origin;
  } catch {
    // fail-open: unexpected target configuration grants no staging access
    return null;
  }
}
