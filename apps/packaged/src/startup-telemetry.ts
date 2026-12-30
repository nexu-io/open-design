// Main-process direct PostHog capture for daemon/web STARTUP failures.
//
// Why this exists separately from apps/daemon/src/analytics.ts: the daemon is
// the PostHog client's host. When the daemon never reports status (e.g. a
// missing native module — see issue #4638, where `better-sqlite3` vanished
// from the app bundle and the daemon died with ERR_MODULE_NOT_FOUND), the
// daemon/web sidecars are not running, so NOTHING emits telemetry and the
// whole "startup failed before the daemon came up" class is invisible on every
// dashboard. This module lets the packaged MAIN process emit one structured
// event on the fatal-exit path.
//
// No import-time startup side-effects:
//  - No work at import time (pure helpers + one async fn; no client, no I/O).
//  - Failure reports run on the fatal path. Launch timing reports reuse the
//    bounded transport without awaiting network on the startup critical path.
//  - capture() is fetch-based (no posthog-node SDK, no new dependency), wrapped
//    in Promise.race with a hard timeout, and swallows every error — it can
//    neither block nor crash the exit.
//
// Stability events use the safety channel independently of metrics consent.
//
// Payload PII: the free-form crash fields (error_message, error_stack) and every
// path we send (log_path, native_module_path) run through `scrubUserPaths` to
// strip the user's home dir, and the free-form text is length-capped. Startup
// errors are module-resolution / daemon-exit messages, not user content, so this
// bounds the exposure to build/OS strings rather than anything the user typed.

import { daemonExitObservationSchema, type DaemonExitObservation, buildClientTelemetryParams, isClientMetricEventName, parseClientMetricEvent, processExitMetricFields, classifyProcessExit } from "@open-design/contracts/analytics";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { release } from "node:os";

const DEFAULT_HOST = "https://us.i.posthog.com";
// Real-machine e2e (local packaged build → delete better-sqlite3 → launch →
// query PostHog) proved a 1.5s cap silently DROPPED the event: a cold DNS+TLS
// handshake to us.i.posthog.com from a fresh main process exceeds 1.5s, so the
// race timed out and process.exit(1) killed the in-flight POST before it
// landed. 5s gives the one request room to complete on a cold connection.
// A genuinely offline machine still exits fast — fetch rejects on DNS failure,
// so `send` resolves early and we don't burn the full bound; only a black-hole
// network pays the full 5s, which on an already-crashing exit is acceptable.
const DEFAULT_TIMEOUT_MS = 5000;
const LOG_TAIL_MAX_BYTES = 16_384;

export const STARTUP_FAILURE_EVENT = "packaged_runtime_failed";

// Shared safety-event envelope constants. `captureSafety` in
// apps/daemon/src/analytics.ts stamps these on every stability event; we mirror
// them here so env/schema-filtered dashboards bucket packaged_runtime_failed
// beside the rest of the analytics stream instead of dropping it.
//
// EVENT_SCHEMA_VERSION must stay in lockstep with
// packages/contracts/src/analytics/public-params.ts. It is replicated (not
// imported) because apps/packaged does not depend on @open-design/contracts and
// a single integer isn't worth a new cross-package dependency that also
// complicates the daemon-chunk externalization.
const EVENT_SCHEMA_VERSION = 2;
const CLIENT_TYPE = "packaged_main";
const CAPTURE_SOURCE = "packaged/startup";

// Resolve the same `env` bucket as the daemon events this main process's own
// sidecars emit. The daemon child is ALWAYS spawned with NODE_ENV=production
// (see spawnSidecarChild in sidecars.ts), so daemon/web events report
// `production` — but the packaged MAIN process's own NODE_ENV is unset, so the
// old `development` default mislabeled every packaged_runtime_failed as dev
// (100% 'development' in prod), hiding real startup crashes from the
// env=production dashboards. apps/packaged only ever runs as a packaged build,
// so an unset NODE_ENV here means packaged production, not dev; treat anything
// that isn't an explicit development marker as production so the two sides
// match. Explicit overrides (OD_TELEMETRY_ENV / OPEN_DESIGN_ENV / POSTHOG_ENV /
// LANGFUSE_ENVIRONMENT) still win for anyone who needs to force a bucket
// (e.g. a maintainer smoke-testing a local packaged build).
function resolveTelemetryEnv(env: NodeJS.ProcessEnv = process.env): string {
  const explicit =
    env.OD_TELEMETRY_ENV?.trim() ||
    env.OPEN_DESIGN_ENV?.trim() ||
    env.POSTHOG_ENV?.trim() ||
    env.LANGFUSE_ENVIRONMENT?.trim();
  if (explicit) return explicit;
  if (env.NODE_ENV === "development") return "development";
  return "production";
}

// Mirrors apps/daemon/src/analytics.ts randomInsertId. $insert_id is PostHog's
// dedup key; event_id carries the same value.
function randomInsertId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export type StartupFailureKind =
  | "daemon-start"
  | "web-start"
  | "path-access"
  | "status-timeout"
  | "spawn-failed"
  | "unknown";

export interface StartupFailureClassification {
  failureKind: StartupFailureKind;
  exitCode: number | null;
  signal: string | null;
  logPath: string | null;
}

// `waitForStatus` (apps/packaged/src/sidecars.ts:206-208) throws:
//   "daemon exited before reporting status (code=1, signal=none); see <logPath> for details"
// The literal word is always "daemon" even for the web sidecar, so we
// distinguish daemon-vs-web by the LOG PATH segment, not the message text.
const EXIT_RE =
  /exited before reporting status \(code=(.*?), signal=(.*?)\); see (.*?) for details/;

// `waitForStatus` (apps/packaged/src/sidecars.ts) throws this when the wait
// budget expires with the child still ALIVE — the daemon/web pipe never bound in
// time (the win32 first-launch AV-scan case), as opposed to EXIT_RE's dead
// child. There is no daemon log path in this message, so no log tail is read.
const STATUS_TIMEOUT_RE = /^timed out waiting for sidecar status at /;

// Node's message for a spawn that never became a process (`spawn UNKNOWN`,
// `spawn C:\…\Open Design.exe ENOENT`). Message shape is the fallback; the
// error object's `syscall` is the primary signal since it survives an empty
// message.
const SPAWN_RE = /^spawn\b/;

export function classifyStartupFailure(
  error: unknown,
  isPathAccess: boolean,
): StartupFailureClassification {
  if (isPathAccess) {
    return { failureKind: "path-access", exitCode: null, signal: null, logPath: null };
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  const match = EXIT_RE.exec(message);
  if (!match) {
    // Distinguish a slow-but-alive sidecar (budget exhausted) from a truly
    // opaque failure so the status-timeout bucket is measurable on its own —
    // it is the signal for whether the win32 budget raise drained these.
    if (STATUS_TIMEOUT_RE.test(message)) {
      return { failureKind: "status-timeout", exitCode: null, signal: null, logPath: null };
    }
    // The process was never created. Prefer the syscall on the error object: it
    // is present even when the message is empty, which is exactly the case the
    // message-only classifier used to lose.
    if (readErrnoFields(error).syscall === "spawn" || SPAWN_RE.test(message)) {
      return { failureKind: "spawn-failed", exitCode: null, signal: null, logPath: null };
    }
    return { failureKind: "unknown", exitCode: null, signal: null, logPath: null };
  }
  const rawCode = match[1];
  const rawSignal = match[2];
  const logPath = match[3] && match[3] !== "<no log path>" ? match[3] : null;
  const parsedCode = rawCode === "null" ? null : Number.parseInt(rawCode, 10);
  const exitCode = parsedCode == null || Number.isNaN(parsedCode) ? null : parsedCode;
  const signal = rawSignal === "none" ? null : rawSignal;
  // `startPackagedSidecars` builds the watched log path with path.join, which is
  // backslash-separated on Windows (`...\logs\web\latest.log`). Normalize before
  // the segment check so a web-sidecar failure isn't misreported as daemon-start
  // on Windows — exactly the platform split this field exists to capture.
  const normalizedLogPath = logPath?.replace(/\\/g, "/") ?? null;
  const failureKind: StartupFailureKind = normalizedLogPath?.includes("/web/")
    ? "web-start"
    : "daemon-start";
  return { failureKind, exitCode, signal, logPath };
}

// A thrown-error headline in a log tail: `SqliteError: database disk image is
// malformed`, `TypeError: x is not a function`, `Error [ERR_X]: …`. Anchored on
// a leading identifier that ends in Error/Exception so stack frames (`    at …`)
// and our own bracketed prefixes (`[open-design packaged] exited …`) never match.
const DAEMON_ERROR_LINE_RE =
  /^(?:\s*(?:Uncaught|Unhandled)\s+)?[A-Za-z_$][\w$]*(?:Error|Exception)(?:\s*\[[^\]]+\])?\s*:\s*.+$/;

// Pull the real error code + missing module out of a sidecar log tail. Pure
// function so it can be fed the #4638 log text verbatim in tests.
//
// `daemonError` is the attribution backstop: the `ERR_*` match only names
// module-resolution-shaped deaths, so a daemon that threw anything else
// (SQLite corruption, EPERM, a plain throw) used to report an empty parse even
// though its reason was printed in the very tail we just read. The LAST
// matching line wins — the tail is chronological, so the fatal throw is the one
// nearest the exit.
export function parseDaemonLogTail(logText: string): {
  errorCode?: string;
  missingModule?: string;
  daemonError?: string;
} {
  const out: { errorCode?: string; missingModule?: string; daemonError?: string } = {};
  const errMatch = /\bERR_[A-Z0-9_]+/.exec(logText);
  if (errMatch) out.errorCode = errMatch[0];
  const modMatch =
    /Cannot find package '([^']+)'|Cannot find module '([^']+)'/.exec(logText);
  if (modMatch) out.missingModule = modMatch[1] ?? modMatch[2];
  for (const line of logText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (DAEMON_ERROR_LINE_RE.test(trimmed)) out.daemonError = trimmed;
  }
  return out;
}

// Bounds for the raw-tail fallback below. 40 lines is enough to carry a thrown
// stack plus the lines around it; 4000 chars is the hard cap — 2x ERROR_STACK_MAX
// because for this bucket the tail is the ONLY signal (there is no parsed error
// and no stack worth sending), while still staying far under the 16 KiB we read
// off disk so a chatty daemon cannot balloon the payload.
const LOG_TAIL_SAMPLE_MAX_LINES = 40;
const LOG_TAIL_SAMPLE_MAX = 4000;

// The fallback for logs `parseDaemonLogTail` cannot name.
//
// Production (14 days to 2026-08-22): the single largest startup-failure bucket
// is macOS `daemon-start` — 968 events across 293 people — where the daemon
// exits code=1, the native module IS present, and error_code / missing_module /
// daemon_error all come back null. The reason was printed in a log tail we had
// already read and then discarded, because the parser only names shapes we
// already know. Shipping the tail itself turns that bucket from undiagnosable
// into readable.
//
// Scrub BEFORE truncating so no username can survive in the slice, and keep the
// END of the tail: it is chronological, so the fatal line sits nearest the exit
// (the same reasoning that makes parseDaemonLogTail take the LAST match).
export function buildDaemonLogTailSample(logText: string): string | null {
  const lines = logText.split(/\r?\n/);
  while (lines.length > 0 && (lines[lines.length - 1] ?? "").trim() === "") lines.pop();
  if (lines.length === 0) return null;
  const scrubbed = scrubUserPaths(lines.slice(-LOG_TAIL_SAMPLE_MAX_LINES).join("\n"));
  if (scrubbed.length <= LOG_TAIL_SAMPLE_MAX) return scrubbed;
  const dropped = scrubbed.length - LOG_TAIL_SAMPLE_MAX;
  return `…[+${dropped} chars]${scrubbed.slice(-LOG_TAIL_SAMPLE_MAX)}`;
}

// Reduce `syscall` to the bare operation token.
//
// Node does NOT guarantee this is only the operation name: a failed
// child_process.spawn sets it to the whole invocation —
// `spawn /Users/alice/.../tool`, or `spawn C:\Users\Alice\...` on Windows.
// Forwarding it verbatim would put the local username and install path into a
// safety event that is retained even for opted-out users, while every other
// path this module sends is scrubbed. The operation is the entire analytic
// value here (the path is already available, scrubbed, via error_message), so
// keep the first token and scrub what survives as a second line of defence.
function normalizeSyscall(syscall: string): string | null {
  const token = syscall.trim().split(/\s+/, 1)[0] ?? "";
  if (!token) return null;
  return scrubUserPaths(token).slice(0, 40);
}

// Node's system-error triplet, read off the thrown object rather than its
// message. `spawn UNKNOWN` (win32 CreateProcess refused) and friends carry the
// only usable cause here; the message alone cannot separate them.
export function readErrnoFields(error: unknown): {
  code: string | null;
  errno: number | null;
  syscall: string | null;
} {
  if (error == null || typeof error !== "object") {
    return { code: null, errno: null, syscall: null };
  }
  const e = error as NodeJS.ErrnoException;
  return {
    code: typeof e.code === "string" && e.code.length > 0 ? e.code.slice(0, 40) : null,
    errno: typeof e.errno === "number" ? e.errno : null,
    syscall:
      typeof e.syscall === "string" && e.syscall.length > 0
        ? normalizeSyscall(e.syscall)
        : null,
  };
}

// apps/web/src/analytics/scrub.ts only rewrites paths containing an
// apps/|packages/|tools/ segment, so it does NOT touch a user's home dir
// (verified empirically against the #4638 log). The packaged main process
// can't import the web module anyway, so we ship a focused scrubber here.
export function scrubUserPaths(value: string): string {
  return value
    // Windows profile dirs FIRST, either separator style (`C:\Users\…` or the
    // slash-normalized `C:/Users/…` that JS/Electron/Node diagnostics commonly
    // emit). Consume the WHOLE segment up to the next slash/backslash — a
    // profile dir can contain spaces ("John Doe"), and a whitespace boundary
    // would leak the tail ("<redacted> Doe/…"). Anchored on `<drive>:` so it
    // only fires on a real Windows home path; `\r\n` in the class stops it from
    // running across lines in a multi-line stack. Runs before the POSIX rule
    // because that rule also matches the "/Users/" inside a `C:/Users/` path.
    .replace(/([A-Za-z]:[\\/]Users[\\/])[^\\/\r\n]+/g, "$1<redacted>")
    // POSIX home dirs. Real macOS/Linux home segments cannot contain spaces, so
    // the whitespace boundary is correct here and avoids over-redacting a
    // following word in free-form crash text.
    .replace(/\/(Users|home)\/[^/\s]+/g, "/$1/<redacted>");
}

function osName(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") return "Mac OS X";
  if (platform === "win32") return "Windows";
  if (platform === "linux") return "Linux";
  return platform;
}

// Stable-ish distinct id for the crash event. Best-effort reads the persistent
// installationId (survives a namespace data reset); falls back to a synthetic
// per-namespace id. Person identity is not critical for crash-distribution
// analysis — we segment on os/version/channel, not per-user funnels.
//
// `installationRoot` must be passed explicitly from `paths.installationRoot`:
// OD_INSTALLATION_DIR is only set in the daemon CHILD env, never in the packaged
// main process, so relying on the env here would always fall through to the
// synthetic id. The env is kept as a secondary fallback only.
export function resolveStartupDistinctId(
  namespace: string,
  installationRoot?: string | null,
): string {
  const dir = installationRoot?.trim() || process.env.OD_INSTALLATION_DIR?.trim();
  try {
    if (dir) {
      const raw = readFileSync(join(dir, "installation.json"), "utf8");
      const parsed = JSON.parse(raw) as { installationId?: unknown };
      if (typeof parsed.installationId === "string" && parsed.installationId.length > 0) {
        return parsed.installationId;
      }
    }
  } catch {
    // fall through to synthetic
  }
  return `packaged-${namespace}`;
}

async function defaultReadLogTail(path: string): Promise<string | null> {
  try {
    const buf = await readFile(path);
    return buf.length > LOG_TAIL_MAX_BYTES
      ? buf.subarray(buf.length - LOG_TAIL_MAX_BYTES).toString("utf8")
      : buf.toString("utf8");
  } catch {
    return null;
  }
}

// Keep the message/stack payload bounded (a stack can be arbitrarily long).
const ERROR_MESSAGE_MAX = 1000;
const ERROR_STACK_MAX = 2000;

function truncateForTelemetry(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…[+${value.length - max} chars]` : value;
}

// Best-effort probe: does the native module actually exist on THIS machine, and
// how big is it? The field crash is a subset of machines rather than a build
// defect (the shipped .node is present + signed + resolvable), so per-machine
// existence/size is the signal that separates "file missing" from "file present
// but unloadable (arch/quarantine/AV)".
function defaultStatNativeModule(path: string): { size: number } | null {
  try {
    const s = statSync(path);
    return s.isFile() ? { size: s.size } : null;
  } catch {
    return null;
  }
}

export interface CaptureDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => string;
  insertId?: string;
  /** Called only for a successful response received within the transport budget. */
  onCaptured?: () => void;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function normalizeTracertUuid(candidate: string): string {
  const lowered = candidate.trim().toLowerCase();
  return UUID_RE.test(lowered) ? lowered : randomUUID();
}

function normalizeTracertEnv(env: string): "prod" | "test" {
  const normalized = env.trim().toLowerCase();
  return normalized === "prod" || normalized === "production" ? "prod" : "test";
}

function sanitizeTracertProps(input: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (depth >= 7) return out;
  let count = 0;
  for (const [key, value] of Object.entries(input)) {
    if (count >= 256 || !key || key.length > 128) continue;
    if (value === undefined) continue;
    if (value === null || typeof value === "boolean") {
      out[key] = value;
      count += 1;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
      count += 1;
    } else if (typeof value === "string") {
      out[key] = [...value].length > 4096 ? [...value].slice(0, 4096).join("") : value;
      count += 1;
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 100).map((item) => {
        if (item === null || typeof item === "boolean") return item;
        if (typeof item === "number" && Number.isFinite(item)) return item;
        if (typeof item === "string") return [...item].length > 4096 ? [...item].slice(0, 4096).join("") : item;
        return null;
      });
      count += 1;
    } else if (typeof value === "object") {
      out[key] = sanitizeTracertProps(value as Record<string, unknown>, depth + 1);
      count += 1;
    }
  }
  return out;
}

const MAX_COLLECTOR_EVENT_BYTES = 16_384;

function truncateCodePoints(value: string, max: number): string {
  const chars = [...value];
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

function fitCollectorEventBytes<T extends { properties: Record<string, unknown> }>(envelope: T): T {
  if (Buffer.byteLength(JSON.stringify(envelope), "utf8") <= MAX_COLLECTOR_EVENT_BYTES) {
    return envelope;
  }

  // Pass 1: cap long string fields (log tails, stacks, messages) to 512 chars.
  const pass1Props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(envelope.properties)) {
    pass1Props[k] = typeof v === "string" ? truncateCodePoints(v, 512) : v;
  }
  pass1Props._tracert_truncated = true;
  const pass1 = { ...envelope, properties: pass1Props };
  if (Buffer.byteLength(JSON.stringify(pass1), "utf8") <= MAX_COLLECTOR_EVENT_BYTES) {
    return pass1;
  }

  // Pass 2: drop raw log tail / stack while keeping error summary & metadata.
  const pass2Props: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(pass1Props)) {
    if (k === "daemon_log_tail" || k === "error_stack") continue;
    pass2Props[k] = typeof v === "string" ? truncateCodePoints(v, 256) : v;
  }
  pass2Props._tracert_truncated = true;
  const pass2 = { ...envelope, properties: pass2Props };
  if (Buffer.byteLength(JSON.stringify(pass2), "utf8") <= MAX_COLLECTOR_EVENT_BYTES) {
    return pass2;
  }

  // Pass 3: keep only bounded core crash classification fields.
  const minimalProps: Record<string, unknown> = { _tracert_truncated: true };
  for (const key of [
    "event_id",
    "$insert_id",
    "device_id",
    "app_version",
    "env",
    "failure_kind",
    "error_name",
    "error_code",
    "reason",
    "platform",
  ]) {
    const val = pass2Props[key];
    if (val !== undefined) minimalProps[key] = typeof val === "string" ? truncateCodePoints(val, 256) : val;
  }
  return { ...envelope, properties: minimalProps };
}

// Fire a single startup/safety capture to PostHog and/or Tracert independently
// over plain HTTPS. No-op when neither destination is configured; never throws;
// never blocks longer than `timeoutMs`.
export async function captureStartupFailure(
  args: {
    posthogKey: string | null;
    posthogHost: string | null;
    tracertSpmA?: string | null;
    tracertEndpoint?: string | null;
    distinctId: string;
    event: string;
    properties: Record<string, unknown>;
    occurredAt?: string;
  },
  deps: CaptureDeps = {},
): Promise<void> {
  const key = args.posthogKey?.trim();
  const tracertDisabled = process.env.TRACERT_ENABLED?.trim().toLowerCase() === "false";
  const tracertSpmA = tracertDisabled ? undefined : args.tracertSpmA?.trim();
  const tracertEndpoint = tracertDisabled ? undefined : args.tracertEndpoint?.trim().replace(/\/+$/, "");
  const hasPosthog = Boolean(key);
  const hasTracert = Boolean(tracertSpmA && tracertEndpoint);
  if (!hasPosthog && !hasTracert) return; // fork builds / unconfigured → no-op, zero network
  const host = (args.posthogHost?.trim() || DEFAULT_HOST).replace(/\/+$/, "");
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = deps.now ?? (() => new Date().toISOString());
  const insertId = deps.insertId ?? randomInsertId();
  const occurredAt = args.occurredAt ?? now();
  const telemetryEnv = resolveTelemetryEnv();
  const appVersion =
    typeof args.properties.app_version === "string" ? args.properties.app_version : null;
  const metric = isClientMetricEventName(args.event) ? parseClientMetricEvent(args.event, args.properties) : null;
  if (isClientMetricEventName(args.event) && !metric) return;
  const enrichedProperties: Record<string, unknown> = metric
    ? { ...metric, $insert_id: insertId }
    : {
        ...args.properties,
        // Shared safety-event envelope, mirroring captureSafety in
        // apps/daemon/src/analytics.ts. posthog-node-style manual enrichment:
        // the SDK auto-fills $os/$insert_id for posthog-js but not for server
        // emits, and dashboards filter on env / event_schema_version.
        event_id: insertId,
        event_schema_version: EVENT_SCHEMA_VERSION,
        env: telemetryEnv,
        device_id: args.distinctId,
        client_type: CLIENT_TYPE,
        capture_source: CAPTURE_SOURCE,
        ui_version: appVersion,
        $os: osName(),
        $os_version: release(),
        $insert_id: insertId,
      };

  let acceptingResponse = true;
  let capturedNotified = false;
  const notifyCaptured = (): void => {
    if (!acceptingResponse || capturedNotified) return;
    capturedNotified = true;
    deps.onCaptured?.();
  };

  const sends: Array<Promise<void>> = [];

  if (hasPosthog && key) {
    const body = JSON.stringify({
      api_key: key,
      event: args.event,
      distinct_id: args.distinctId,
      properties: enrichedProperties,
      timestamp: occurredAt,
    });
    sends.push(
      (async () => {
        try {
          const response = await fetchImpl(`${host}/capture/`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
          });
          if (response.ok) notifyCaptured();
        } catch {
          // analytics failure must never look like a product error
        }
      })(),
    );
  }

  if (hasTracert && tracertSpmA && tracertEndpoint) {
    const parsedTime = new Date(occurredAt);
    const isoTime = Number.isFinite(parsedTime.getTime()) ? parsedTime.toISOString() : new Date().toISOString();
    const tracertEnvelope = fitCollectorEventBytes({
      schema_version: 1 as const,
      type: "capture" as const,
      id: normalizeTracertUuid(insertId),
      event: args.event,
      event_version: 1,
      occurred_at: isoTime,
      identity: {
        anonymous_id: args.distinctId.slice(0, 256),
        device_id: args.distinctId.slice(0, 256),
        user_id: null,
        session_id:
          typeof enrichedProperties.app_session_id === "string" && enrichedProperties.app_session_id
            ? enrichedProperties.app_session_id.slice(0, 256)
            : null,
      },
      context: {
        environment: normalizeTracertEnv(process.env.TRACERT_ENVIRONMENT?.trim() || telemetryEnv),
        sdk: {
          name: "open-design-packaged",
          version: "1",
          behavior_version: "1",
        },
        ...(appVersion && appVersion.trim() ? { app_version: appVersion.trim().slice(0, 128) } : {}),
      },
      properties: sanitizeTracertProps(enrichedProperties),
    });
    const tracertBody = JSON.stringify({
      schema_version: 1,
      spmA: tracertSpmA,
      batch: [tracertEnvelope],
    });
    sends.push(
      (async () => {
        try {
          const response = await fetchImpl(tracertEndpoint, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: tracertBody,
          });
          if (response.ok) notifyCaptured();
        } catch {
          // analytics failure must never look like a product error
        }
      })(),
    );
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  await Promise.race([Promise.all(sends), timeout]);
  acceptingResponse = false;
  if (timer) clearTimeout(timer);
}

// CS02-local event names pending CS01 registry alignment. Unlike the legacy
// crash path, launch denominators require a real installation identity: never
// group unrelated installations under the synthetic namespace fallback.
export async function reportLaunchEvent(args: {
  posthogKey: string | null;
  posthogHost: string | null;
  tracertSpmA?: string | null;
  tracertEndpoint?: string | null;
  installationRoot: string | null;
  dataRoot?: string | null;
  namespace: string;
  appVersion: string | null;
  channel: string;
  event: "client_launch_attempt" | "client_business_ready" | "client_launch_result";
  properties: Record<string, unknown>;
}, deps: CaptureDeps = {}): Promise<void> {
  try {
    const hasDestination = Boolean(
      args.posthogKey?.trim() || (args.tracertSpmA?.trim() && args.tracertEndpoint?.trim()),
    );
    if (!hasDestination || !args.installationRoot) return;
    const identity = JSON.parse(readFileSync(join(args.installationRoot, "installation.json"), "utf8")) as { installationId?: unknown };
    if (typeof identity.installationId !== "string" || !identity.installationId.trim()) return;
    const occurredAt = args.properties.occurred_at;
    const eventId = args.properties.event_id;
    if (typeof occurredAt !== "string" || typeof eventId !== "string") return;
    const common = buildClientTelemetryParams(args.properties, {
      eventId, deviceId: identity.installationId, appVersion: args.appVersion,
      channel: args.channel, clientType: 'desktop', captureSource: CAPTURE_SOURCE,
      env: resolveTelemetryEnv(), platform: process.platform, arch: process.arch,
      osVersion: typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : null,
      reportedAt: (deps.now ?? (() => new Date().toISOString()))(),
    });
    const properties = parseClientMetricEvent(args.event, { ...args.properties, ...common });
    if (!properties) return;
    await captureStartupFailure({ ...args, distinctId: identity.installationId, occurredAt, properties },
      { ...deps, insertId: eventId });
  } catch { /* Missing identity or telemetry must never break startup. */ }
}

export interface ReportStartupFailureArgs {
  dataRoot?: string | null;
  launchContext?: { app_session_id: string; launch_attempt_id: string };
  error: unknown;
  isPathAccess: boolean;
  posthogKey: string | null;
  posthogHost: string | null;
  tracertSpmA?: string | null;
  tracertEndpoint?: string | null;
  distinctId: string;
  appVersion: string | null;
  namespace: string;
  source: string;
  // Absolute path to the daemon's better-sqlite3 native binding, so the report
  // can probe whether that .node exists on this machine. Optional: null skips
  // the probe (fields report null).
  nativeModulePath?: string | null;
}

export interface ReportDeps extends CaptureDeps {
  readLogTail?: (path: string) => Promise<string | null>;
  statNativeModule?: (path: string) => { size: number } | null;
}

// The single entry point index.ts's fatal-exit catch calls. Orchestrates
// classify → read log tail → parse error code → scrub → capture. Wrapped so it
// can NEVER become a new startup-failure source.
export async function reportStartupFailure(
  args: ReportStartupFailureArgs,
  deps: ReportDeps = {},
): Promise<void> {
  try {
    const classification = classifyStartupFailure(args.error, args.isPathAccess);
    let errorCode: string | undefined;
    let missingModule: string | undefined;
    let daemonError: string | undefined;
    // Only populated when the parse above found NOTHING (see
    // buildDaemonLogTailSample). Narrow on purpose: when we can already name the
    // cause, the raw tail is bytes and privacy surface for no new information,
    // and keeping it narrow makes the field itself a signal — its presence means
    // "this log defeated the parser".
    let daemonLogTail: string | null = null;
    if (classification.logPath) {
      const tail = await (deps.readLogTail ?? defaultReadLogTail)(classification.logPath);
      if (tail) {
        const parsed = parseDaemonLogTail(tail);
        errorCode = parsed.errorCode;
        missingModule = parsed.missingModule;
        daemonError = parsed.daemonError;
        if (!errorCode && !missingModule && !daemonError) {
          daemonLogTail = buildDaemonLogTailSample(tail);
        }
      }
    }
    const rawMessage =
      args.error instanceof Error
        ? args.error.message
        : args.error == null
          ? ""
          : String(args.error);
    const rawStack =
      args.error instanceof Error && typeof args.error.stack === "string"
        ? args.error.stack
        : null;
    const errorName = args.error instanceof Error ? args.error.name : "unknown";
    const sys = readErrnoFields(args.error);
    // A thrown error must never reach PostHog as error_message=null. The field
    // black hole was an Error with BOTH an empty `.message` and no `.stack`:
    // every free-form field went null and the event became uncountable residue
    // indistinguishable from "no error at all". Name it instead, folding in the
    // system code when there is one, so the leftover stays a measurable bucket.
    const resolvedMessage =
      rawMessage.length > 0
        ? truncateForTelemetry(scrubUserPaths(rawMessage), ERROR_MESSAGE_MAX)
        : args.error == null
          ? null
          : sys.code
            ? `<${errorName} without message, code=${sys.code}>`
            : `<${errorName} without message>`;
    // Probe the native module on THIS machine (existence + size). This is the
    // signal the `unknown` bucket (no daemon log to parse) otherwise lacks, and
    // it distinguishes "file missing" from "file present but unloadable".
    let nativeModulePresent: boolean | null = null;
    let nativeModuleSize: number | null = null;
    let nativeModulePath: string | null = null;
    if (args.nativeModulePath) {
      const stat = (deps.statNativeModule ?? defaultStatNativeModule)(args.nativeModulePath);
      nativeModulePresent = stat != null;
      nativeModuleSize = stat?.size ?? null;
      nativeModulePath = scrubUserPaths(args.nativeModulePath);
    }
    const properties: Record<string, unknown> = {
      ...args.launchContext,
      event_id: `${args.launchContext?.launch_attempt_id ?? randomInsertId()}:failure`,
      occurred_at: (deps.now ?? (() => new Date().toISOString()))(),
      exit_reason: classifyProcessExit(classification.signal === 'SIGKILL' || classification.signal === 'SIGTERM' ? 'killed'
        : classification.signal === 'SIGABRT' || classification.signal === 'SIGSEGV' || (classification.exitCode != null && classification.exitCode !== 0) ? 'crash' : 'unknown'),
      failure_kind: classification.failureKind,
      exit_code: classification.exitCode,
      signal: classification.signal,
      error_name: errorName,
      error_code: errorCode ?? null,
      missing_module: missingModule ?? null,
      daemon_error: daemonError
        ? truncateForTelemetry(scrubUserPaths(daemonError), ERROR_MESSAGE_MAX)
        : null,
      daemon_log_tail: daemonLogTail,
      sys_code: sys.code,
      sys_errno: sys.errno,
      sys_syscall: sys.syscall,
      // Scrub every path we send (message/stack/log/native path) so a user's
      // home dir never reaches PostHog; truncate free-form text to bound the
      // payload. These crash-scene fields are why the mac subset can't resolve
      // the module and what the Windows `unknown` bucket actually threw.
      error_message: resolvedMessage,
      error_stack: rawStack
        ? truncateForTelemetry(scrubUserPaths(rawStack), ERROR_STACK_MAX)
        : null,
      native_module_present: nativeModulePresent,
      native_module_size: nativeModuleSize,
      native_module_path: nativeModulePath,
      log_path: classification.logPath ? scrubUserPaths(classification.logPath) : null,
      app_version: args.appVersion,
      namespace: args.namespace,
      source: args.source,
      platform: process.platform,
    };
    const legacySend = captureStartupFailure(
      {
        posthogKey: args.posthogKey,
        posthogHost: args.posthogHost,
        tracertSpmA: args.tracertSpmA ?? null,
        tracertEndpoint: args.tracertEndpoint ?? null,
        distinctId: args.distinctId,
        event: STARTUP_FAILURE_EVENT,
        properties,
      },
      { fetchImpl: deps.fetchImpl, timeoutMs: deps.timeoutMs, now: deps.now, insertId: properties.event_id as string },
    );
    const common = buildClientTelemetryParams(properties, {
      eventId: `${properties.event_id}:exit`, deviceId: args.distinctId.startsWith("packaged-") ? null : args.distinctId, appVersion: args.appVersion,
      clientType: 'desktop', captureSource: CAPTURE_SOURCE, env: resolveTelemetryEnv(),
      platform: process.platform, arch: process.arch, reportedAt: (deps.now ?? (() => new Date().toISOString()))(),
    });
    const exit = parseClientMetricEvent('client_process_exit', { ...common,
      ...processExitMetricFields(STARTUP_FAILURE_EVENT, properties), event_id: `${properties.event_id}:exit` });
    const metricSend = exit ? captureStartupFailure({ ...args, event: 'client_process_exit', properties: exit },
      { fetchImpl: deps.fetchImpl, timeoutMs: deps.timeoutMs, now: deps.now, insertId: exit.event_id as string }) : Promise.resolve();
    await Promise.all([legacySend, metricSend]);
  } catch {
    // Reporting a startup failure must NEVER itself break the exit path.
  }
}


/** Same explicit fatal/log evidence as daemon replay; signal or RSS alone is insufficient. */
function observedDaemonOom(dataRoot: string, instanceId: string, logPath?: string): boolean {
  try {
    const checkpoint = JSON.parse(readFileSync(join(dataRoot, 'diagnostics', 'daemon-health.json'), 'utf8')) as {
      bootId?: string; pid?: number; startedAt?: number;
    };
    if (checkpoint.bootId !== instanceId || typeof checkpoint.startedAt !== 'number') return false;
    const reports = join(dataRoot, 'diagnostics', 'fatal-reports');
    let names: string[] = [];
    try { names = readdirSync(reports).filter(name => name.endsWith('.json')).sort().slice(-5); } catch {}
    for (const name of names.reverse()) {
      try {
        const file = join(reports, name);
        const stat = statSync(file);
        if (stat.size > 8 * 1024 * 1024 || stat.mtimeMs < checkpoint.startedAt - 1000) continue;
        const report = JSON.parse(readFileSync(file, 'utf8')) as { header?: { processId?: number; trigger?: string; event?: string } };
        if (report.header?.processId === checkpoint.pid && (report.header?.trigger === 'OOMError'
          || /heap out of memory/i.test(report.header?.event ?? ''))) return true;
      } catch {}
    }
    if (logPath) {
      const stat = statSync(logPath);
      if (stat.mtimeMs < checkpoint.startedAt - 1000) return false;
      const length = Math.min(stat.size, 64 * 1024);
      const buffer = Buffer.alloc(length);
      const fd = openSync(logPath, 'r');
      try { readSync(fd, buffer, 0, length, stat.size - length); } finally { closeSync(fd); }
      return buffer.toString('utf8').includes('JavaScript heap out of memory');
    }
  } catch {}
  return false;
}

/** Runtime safety capture survives a dead daemon; persist before attempting delivery. */
export async function reportDaemonExit(args: {
  dataRoot: string;
  installationRoot: string;
  namespace: string;
  posthogKey: string | null;
  posthogHost: string | null;
  tracertSpmA?: string | null;
  tracertEndpoint?: string | null;
  observation: DaemonExitObservation;
  logPath?: string;
}, deps: CaptureDeps = {}): Promise<void> {
  try {
    const observation = daemonExitObservationSchema.parse(args.observation);
    if (observation.reason !== 'clean-exit' && observedDaemonOom(args.dataRoot, observation.process_instance_id, args.logPath)) {
      observation.reason = 'oom';
    }
    const directory = join(args.dataRoot, 'diagnostics');
    const path = join(directory, 'daemon-exit-observation.json');
    const persist = (value: DaemonExitObservation): void => {
      mkdirSync(directory, { recursive: true });
      writeFileSync(`${path}.tmp`, JSON.stringify(value), { mode: 0o600 });
      renameSync(`${path}.tmp`, path);
    };
    // Disk failure must not prevent the direct safety capture.
    try { persist(observation); } catch {}
    const distinctId = resolveStartupDistinctId(args.namespace, args.installationRoot);
    const eventId = `${observation.process_instance_id}-unclean-exit:exit`;
    const common = buildClientTelemetryParams(observation, {
      eventId, deviceId: distinctId.startsWith('packaged-') ? null : distinctId,
      appVersion: observation.app_version, clientType: 'desktop', captureSource: 'packaged/runtime',
      env: resolveTelemetryEnv(), platform: process.platform, arch: process.arch,
      reportedAt: (deps.now ?? (() => new Date().toISOString()))(), preserveUnknownAppVersion: true,
    });
    const metric = parseClientMetricEvent('client_process_exit', { ...common,
      ...processExitMetricFields('daemon_unclean_exit', { ...observation, previous_app_version: observation.app_version,
        occurrence_time_source: 'observed', is_backfill: false }),
    });
    if (!metric) return;
    await captureStartupFailure({ ...args, distinctId, event: 'client_process_exit', properties: metric,
      occurredAt: observation.occurred_at }, { ...deps, insertId: eventId, onCaptured: () => {
        try {
          const current = daemonExitObservationSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
          // A restart may already have consumed the observation. Never resurrect it
          // or overwrite the next generation's evidence after an asynchronous send.
          if (current.process_instance_id === observation.process_instance_id) persist({ ...current, delivered: true });
        } catch {}
      } });
  } catch { /* Observability must never change process supervision. */ }
}
