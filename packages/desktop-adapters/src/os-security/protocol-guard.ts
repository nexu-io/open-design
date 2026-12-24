/**
 * Band 0 (os-security): Windows `--` protocol argv-smuggling guard & external `od://`
 * untrusted-input boundary (strictly focus-and-route or confirm-ui, never silent side effects).
 */
const DANGEROUS_FLAG_PREFIXES: readonly string[] = [
  "--no-sandbox",
  "--disable-web-security",
  "--remote-debugging-port",
  "--remote-debugging-pipe",
  "--js-flags",
  "--gpu-launcher",
  "--renderer-cmd-prefix",
  "--utility-cmd-prefix",
  "--inspect",
  "--inspect-brk",
  "--enable-blink-features",
];

const FORBIDDEN_SILENT_HOSTS_OR_PATHS: readonly string[] = [
  "export-legacy",
  "switch-account",
  "switch-env",
  "spawn-l3",
  "reset-profile",
  "admin",
];

const MAX_DEEPLINK_LENGTH = 2_048;

export interface ParsedExternalDeepLink {
  readonly ok: true;
  readonly scheme: string;
  readonly host: string;
  readonly pathname: string;
  readonly normalizedUrl: string;
  readonly disposition: "focus-and-route" | "confirm-ui";
}

export interface RejectedExternalDeepLink {
  readonly ok: false;
  readonly reason:
    | "too_long"
    | "control_chars"
    | "invalid_url"
    | "scheme_not_allowed"
    | "path_traversal";
}

export type ExternalDeepLinkResult = ParsedExternalDeepLink | RejectedExternalDeepLink;

/**
 * Generates Windows registry shell\open\command with mandatory `--` terminator
 * preventing Chromium/Electron flag smuggling via custom protocol invocations.
 */
export function buildWindowsProtocolCommand(exePath: string): string {
  if (exePath.length === 0 || /[\r\n\0"]/.test(exePath)) {
    throw new Error("Invalid Windows executable path for protocol registration");
  }
  return `"${exePath}" -- "%1"`;
}

export interface SanitizedArgvResult {
  readonly rejectedFlags: readonly string[];
  readonly deepLinks: readonly string[];
}

export function sanitizeProcessArgv(
  argv: readonly string[],
  allowedProtocols: readonly string[],
): SanitizedArgvResult {
  const rejectedFlags: string[] = [];
  const deepLinks: string[] = [];
  const allowedSchemes = new Set(allowedProtocols.map((p) => `${p.toLowerCase()}:`));

  let seenTerminator = false;
  for (const arg of argv) {
    if (!seenTerminator && arg === "--") {
      seenTerminator = true;
      continue;
    }
    const lower = arg.toLowerCase();
    if (!seenTerminator && DANGEROUS_FLAG_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
      rejectedFlags.push(arg);
      continue;
    }
    if (!arg.startsWith("-")) {
      const colonIdx = arg.indexOf(":");
      if (colonIdx > 0 && allowedSchemes.has(arg.slice(0, colonIdx + 1).toLowerCase())) {
        deepLinks.push(arg);
      }
    }
  }

  return { rejectedFlags, deepLinks };
}

/**
 * Validates untrusted external protocol links (`od://`, `opendesign://`, `openmotion://`).
 * External deep links NEVER silently execute privileged operations; sensitive routes
 * are downgraded to `confirm-ui` requiring explicit native HITL confirmation.
 */
export function parseExternalDeepLink(
  rawUrl: string,
  allowedProtocols: readonly string[],
): ExternalDeepLinkResult {
  if (rawUrl.length === 0 || rawUrl.length > MAX_DEEPLINK_LENGTH) {
    return { ok: false, reason: "too_long" };
  }
  if (/[\u0000-\u001f\u007f]/.test(rawUrl)) {
    return { ok: false, reason: "control_chars" };
  }

  // Check raw & percent-decoded URL BEFORE WHATWG URL() normalizes dot segments away.
  let decodedRaw = rawUrl;
  try {
    decodedRaw = decodeURIComponent(rawUrl);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$|\?|#)/.test(rawUrl) || /(?:^|[\\/])\.\.(?:[\\/]|$|\?|#)/.test(decodedRaw)) {
    return { ok: false, reason: "path_traversal" };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }

  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  const allowed = new Set(allowedProtocols.map((p) => p.toLowerCase()));
  if (!allowed.has(scheme)) {
    return { ok: false, reason: "scheme_not_allowed" };
  }

  const decodedPath = decodeURIComponent(parsed.pathname);

  const host = parsed.hostname.toLowerCase();
  const lowerPath = decodedPath.toLowerCase();
  const requiresConfirmation =
    host === "auth" ||
    FORBIDDEN_SILENT_HOSTS_OR_PATHS.some(
      (token) => host.includes(token) || lowerPath.includes(token),
    );

  return {
    ok: true,
    scheme,
    host,
    pathname: parsed.pathname,
    normalizedUrl: parsed.toString(),
    disposition: requiresConfirmation ? "confirm-ui" : "focus-and-route",
  };
}
