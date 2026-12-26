export type StudioCause = "network" | "server" | "certificate" | "date" | "proxy" | "denied" | "missing" | "timeout" | "limited";

function studioCause(code: number): StudioCause {
  if (code === 404) return "missing";
  if (code === 408) return "timeout";
  if (code === 429) return "limited";
  if (code === -201) return "date";
  // Chromium reserves -200 through -299 for certificate errors.
  if (code <= -200 && code > -300) return "certificate";
  if (code >= 500 && code < 600) return "server";
  if ([-111, -115, -127, -130, -136, -140, 407].includes(code)) return "proxy";
  return code === 403 ? "denied" : "network";
}

export function studioFailure(raw: string, code: number, inStudio: boolean): {
  cause: StudioCause; detail: string; resumeAfterLogin: boolean; retryOnline: boolean;
} {
  const cause = studioCause(code);
  const url = code && !inStudio ? URL.parse(raw) : null;
  return {
    cause,
    // Non-Studio addresses are display-only, without credentials, query or fragment.
    detail: url && ["http:", "https:"].includes(url.protocol) ? url.origin + url.pathname + " (" + code + ")" : "",
    // A guest request can return 404 before the same account finishes signing in.
    resumeAfterLogin: cause === "missing" || cause === "network",
    retryOnline: [-7, -21, -100, -101, -102, -103, -104, -105, -106, -109, -118, -137].includes(code),
  };
}
