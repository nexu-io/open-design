/**
 * Band 0 (os-security): Windows `--` protocol argv-smuggling guard & external `od://`
 * untrusted-input boundary (strictly focus-and-route or confirm-ui, never silent side effects).
 */
const DANGEROUS_FLAG_PREFIXES: readonly string[] = [
  "--no-sandbox",
  "--no-zygote",
  "--disable-web-security",
  "--disable-site-isolation-trials",
  "--disable-features",
  "--allow-running-insecure-content",
  "--unsafely-treat-insecure-origin-as-secure",
  "--remote-debugging-port",
  "--remote-debugging-pipe",
  "--js-flags",
  "--gpu-launcher",
  "--renderer-cmd-prefix",
  "--utility-cmd-prefix",
  "--inspect",
  "--inspect-brk",
  "--enable-blink-features",
  "--proxy-server",
  "--proxy-pac-url",
  "--proxy-bypass-list",
  "--ignore-certificate-errors",
  "--ignore-certificate-errors-spki-list",
  "--user-data-dir",
  "--disk-cache-dir",
  "--host-resolver-rules",
  "--load-extension",
  "--node-options",
  "--require",
  "--import",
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
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const PATH_TRAVERSAL_RE = /(?:^|[\\/])\.\.(?:[\\/]|$|\?|#)/;
const PERCENT_ENCODING_RE = /%[0-9a-fA-F]{2}/;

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

function isDangerousFlag(lowerArg: string): boolean {
  return DANGEROUS_FLAG_PREFIXES.some(
    (prefix) => lowerArg === prefix || lowerArg.startsWith(`${prefix}=`),
  );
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
    if (!seenTerminator && isDangerousFlag(lower)) {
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

function decodeLayers(value: string, maxRounds = 5): readonly string[] | null {
  const layers: string[] = [value];
  let current = value;
  for (let round = 0; round < maxRounds; round += 1) {
    const hasEncodedPercent =
      round === 0 ? current.includes("%") : PERCENT_ENCODING_RE.test(current);
    if (!hasEncodedPercent) break;
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (decoded === current) break;
    layers.push(decoded);
    current = decoded;
  }
  return layers;
}

/**
 * Validates untrusted external protocol links (`od://`, `opendesign://`, `openmotion://`).
 * External deep links NEVER silently execute privileged operations; sensitive routes,
 * queries, and fragments are downgraded to `confirm-ui` requiring explicit native HITL confirmation.
 */
export function parseExternalDeepLink(
  rawUrl: string,
  allowedProtocols: readonly string[],
): ExternalDeepLinkResult {
  if (rawUrl.length === 0 || rawUrl.length > MAX_DEEPLINK_LENGTH) {
    return { ok: false, reason: "too_long" };
  }
  if (CONTROL_CHAR_RE.test(rawUrl)) {
    return { ok: false, reason: "control_chars" };
  }

  // Check raw & iteratively percent-decoded layers BEFORE WHATWG URL() normalizes dot segments away.
  const decodedLayers = decodeLayers(rawUrl);
  if (decodedLayers === null) {
    return { ok: false, reason: "invalid_url" };
  }
  for (const layer of decodedLayers) {
    if (CONTROL_CHAR_RE.test(layer)) {
      return { ok: false, reason: "control_chars" };
    }
    if (PATH_TRAVERSAL_RE.test(layer)) {
      return { ok: false, reason: "path_traversal" };
    }
  }
  // Reject residual encoded smuggling (e.g., >5 layers of %2525...2e).
  if (PERCENT_ENCODING_RE.test(decodedLayers[decodedLayers.length - 1]!)) {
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

  const pathLayers = decodeLayers(parsed.pathname) ?? [parsed.pathname];
  const searchLayers = decodeLayers(parsed.search) ?? [parsed.search];
  const hashLayers = decodeLayers(parsed.hash) ?? [parsed.hash];

  const host = parsed.hostname.toLowerCase();
  const inspectableSurfaces = [
    host,
    ...pathLayers.map((s) => s.toLowerCase()),
    ...searchLayers.map((s) => s.toLowerCase()),
    ...hashLayers.map((s) => s.toLowerCase()),
  ];

  const requiresConfirmation =
    host === "auth" ||
    FORBIDDEN_SILENT_HOSTS_OR_PATHS.some((token) =>
      inspectableSurfaces.some((surface) => surface.includes(token)),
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

// Compare the original bytes before URL normalization can hide an extra action.
export function activationRequest(args: readonly string[], scheme: string): "plain" | "open" | "reject" {
  if (!args.length) return "plain";
  if (scheme !== "opendesign-next" && scheme !== "opendesign-next-test") return "reject";
  const values = args[0] === "--" ? args.slice(1) : args;
  if (values.length !== 1) return "reject";
  const expected = scheme + "://open";
  return values[0] === expected || values[0] === expected + "/" ? "open" : "reject";
}
