import { randomBytes, randomUUID, verify, type KeyObject } from "node:crypto";
import { healthDayMs, healthFaults, retryHealth, type HealthFault, type WindowFact } from "@open-design/desktop-core";
import { z } from "zod";
import { shellVersion, summaryJson } from "./summary.js";

const minute = 60_000;
const interval = 6 * 60 * minute;
const time = z.int().nonnegative().max(8_640_000_000_000_000);
export const navigation = ["new-window", "new", "settings", "help", "back", "forward", "reload"] as const;
export type Navigation = typeof navigation[number];
const step = z.strictObject({
  at: time, version: z.string().refine(v => shellVersion(v) !== null),
  code: z.enum([...healthFaults, ...navigation, "shown", "loaded", "failed", "window-crash", "start", "exit", "interrupted"]),
});
const pull = z.strictObject({
  scope: z.literal("desktop-health-v1"), installId: z.uuidv4(), requestId: z.uuidv4(),
  issued: time, expires: time, signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
});
interface Pull {
  scope: "desktop-health-v1"; installId: string; requestId: string; issued: number; expires: number; signature: string;
}
export type Decision = "accept" | "decline" | "ignore";
export interface UploadTarget { origin: string; publicKey: string }
export interface UploadHost {
  fetch(url: string, options: RequestInit): Promise<Response>;
  notice(previouslyOff: boolean): Promise<boolean>;
  ask(signal: AbortSignal): Promise<Decision>;
}

// No URL, selector, text, account or command supplied by the operator.
export function verifyPull(input: unknown, key: KeyObject, installId: string, now: number): Pull | undefined {
  const parsed = pull.safeParse(input);
  if (!parsed.success || key.asymmetricKeyType !== "ed25519") return;
  const { scope, installId: to, requestId, issued, expires, signature } = parsed.data;
  if (to !== installId || issued > now || expires <= now || expires - issued > 60 * minute) return;
  const bytes = Buffer.from(JSON.stringify([scope, to, requestId, issued, expires]));
  if (verify(null, bytes, key, Buffer.from(signature, "base64url"))) return parsed.data;
}

const report = z.strictObject({
  schema: z.literal(1), installId: z.uuidv4(), uploadId: z.uuidv4(),
  incidentId: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{8}$/), at: time,
  mode: z.enum(["manual", "scheduled", "requested"]), requestId: z.uuidv4().nullable(),
  platform: z.enum(["darwin", "win32"]), arch: z.enum(["arm64", "x64"]),
  channel: z.enum(["test", "beta", "stable"]), version: z.string().refine(v => shellVersion(v) !== null),
  online: z.boolean(), steps: z.array(step).max(64),
});
interface Report {
  schema: 1; installId: string; uploadId: string; incidentId: string; at: number;
  mode: "manual" | "scheduled" | "requested"; requestId: string | null;
  platform: "darwin" | "win32"; arch: "arm64" | "x64"; channel: "test" | "beta" | "stable";
  version: string; online: boolean;
  steps: { at: number; version: string; code: HealthFault | WindowFact | Navigation | "start" | "exit" | "interrupted" }[];
}
type Build = Pick<Report, "platform" | "arch" | "channel" | "version">;
const audit = z.strictObject({
  at: time, id: z.uuidv4(),
  action: z.enum(["prompt", "accept", "decline", "ignore", "queued", "attempt", "received", "dropped"]),
});
const schema = z.strictObject({
  installId: z.uuidv4(), pollAt: time, scheduledAt: time, retryAt: time, promptAt: time,
  dirty: z.boolean(), steps: z.array(step).max(64), history: z.array(audit).max(64),
  queue: z.array(z.strictObject({ report, request: pull.nullable(), expires: time, attempts: z.int().min(0).max(3) })).max(4),
  pending: pull.nullable(), recent: z.array(time).max(10),
});
export interface UploadState {
  installId: string; pollAt: number; scheduledAt: number; retryAt: number; promptAt: number;
  dirty: boolean; steps: Report["steps"]; pending: Pull | null;
  history: { at: number; id: string; action: Decision | "prompt" | "queued" | "attempt" | "received" | "dropped" }[];
  queue: { report: Report; request: Pull | null; expires: number; attempts: number }[];
  recent: number[];
}
export const uploadSchema: z.ZodType<UploadState> = schema;
export type UploadCommand =
  | { op: "offline" }
  | { op: "manual"; online: boolean }
  | { op: "prompt"; pull: Pull }
  | { op: "decision"; requestId: string; decision: Decision; online: boolean }
  | { op: "ack"; id: string; status: number; retryAfterMs: number };
export type Transfer = { upload: Report; request: Pull | null } | { poll: string };
export type UploadResult = Transfer | { incidentId: string } | { wait: number } | "prompt" | "saved" | "full";

export function newUploads(now: number): UploadState {
  return { installId: randomUUID(), pollAt: now, scheduledAt: now + interval, retryAt: 0, promptAt: 0,
    dirty: false, steps: [], history: [], queue: [], pending: null, recent: [] };
}

function log(state: UploadState, at: number, id: string, action: z.infer<typeof audit>["action"]) {
  state.history = [...state.history, { at, id, action }].slice(-64);
}

// Runs in the existing consent journal transaction, including reservation of
// attempts. Each small snapshot is an atomic, independently resumable unit.
export function updateUploads(state: UploadState, build: Build, now: number,
  command: UploadCommand | HealthFault | WindowFact | Navigation | "start" | "exit" | "interrupted" | "next"): UploadResult {
  const recent = ({ at }: { at: number }) => at <= now && now - at < healthDayMs;
  state.history = state.history.filter(recent);
  state.steps = state.steps.filter(recent);
  state.queue = state.queue.filter(item => {
    if (recent(item.report) && item.expires > now && (item.attempts < 3 || command !== "next")) return true;
    log(state, now, item.report.uploadId, "dropped");
    return false;
  });
  function enqueue(mode: Report["mode"], online: boolean, request?: Pull): UploadResult {
    if (state.queue.length >= 4) return "full";
    const incidentId = Array.from(randomBytes(8), n => "0123456789ABCDEFGHJKMNPQRSTVWXYZ"[n & 31]).join("");
    const uploadId = randomUUID();
    const snapshot = report.parse({ ...build, schema: 1, installId: state.installId, uploadId, incidentId, at: now,
      mode, requestId: request?.requestId ?? null, online, steps: state.steps });
    const expires = Math.min(request?.expires ?? Infinity, (snapshot.steps[0]?.at ?? now) + healthDayMs);
    state.queue.push({ report: snapshot, request: request ?? null, expires, attempts: 0 });
    log(state, now, uploadId, "queued");
    return { incidentId };
  }
  function schedule(online: boolean) {
    if (now < state.scheduledAt) return;
    if (state.dirty && state.steps.length && enqueue("scheduled", online) !== "full") state.dirty = false;
    state.scheduledAt = now + interval;
  }
  if (typeof command === "object") {
    switch (command.op) {
      case "offline": schedule(false); return "saved";
      case "manual": return enqueue("manual", command.online);
      case "prompt": {
        const request = command.pull;
        if (state.promptAt > now || request.expires <= now || request.installId !== state.installId ||
            state.history.some(h => h.id === request.requestId && h.action === "prompt")) return "saved";
        state.pending = request;
        state.promptAt = now + 60 * minute;
        log(state, now, request.requestId, "prompt");
        return "prompt";
      }
      case "decision": {
        const request = state.pending;
        if (request?.requestId !== command.requestId) return "saved";
        state.pending = null;
        const decision = request.expires > now ? command.decision : "ignore";
        log(state, now, request.requestId, decision);
        return decision === "accept" ? enqueue("requested", command.online, request) : "saved";
      }
      case "ack": {
        const { id, status, retryAfterMs } = command;
        const item = state.queue.find(q => q.report.uploadId === id);
        const retry = retryHealth(status, item?.attempts ?? 3, retryAfterMs);
        state.retryAt = Math.max(state.retryAt, now + Math.max(retryAfterMs, retry ?? 0));
        if (item && (!retry || item.attempts >= 3)) {
          state.queue = state.queue.filter(q => q !== item);
          log(state, now, id, status === 204 ? "received" : "dropped");
        }
        return "saved";
      }
    }
  }
  if (command === "start" && state.pending) {
    log(state, now, state.pending.requestId, "ignore");
    state.pending = null;
  }
  if (command !== "next") {
    state.dirty = true;
    state.steps = [...state.steps, { at: now, version: build.version, code: command }].slice(-64);
    return "saved";
  }
  schedule(true);
  if (state.retryAt > now) return { wait: state.retryAt - now };
  state.recent = state.recent.filter(at => at + minute > now);
  if (state.recent.length >= 10) return { wait: state.recent[0]! + minute - now };
  const head = state.queue[0];
  if (head) {
    state.recent.push(now);
    head.attempts++;
    log(state, now, head.report.uploadId, "attempt");
    return { upload: head.report, request: head.request };
  }
  if (now >= state.pollAt) {
    state.pollAt = now + 15 * minute;
    return { poll: state.installId };
  }
  return { wait: Math.min(state.pollAt, state.scheduledAt) - now };
}

export async function transfer(target: UploadTarget, host: UploadHost, key: KeyObject, next: Transfer,
  signal: AbortSignal): Promise<{ ack: UploadCommand; request?: Pull | undefined }> {
  const upload = "upload" in next;
  const id = upload ? next.upload.uploadId : next.poll;
  if (upload && next.upload.mode === "requested") {
    const request = verifyPull(next.request, key, next.upload.installId, Date.now());
    if (!request || request.requestId !== next.upload.requestId) {
      return { ack: { op: "ack", id, status: 410, retryAfterMs: 0 } };
    }
  }
  const body = summaryJson(upload ? report.parse(next.upload) : { schema: 1, installId: id });
  if (Buffer.byteLength(body) > 16_384) throw Error("Oversize diagnostics");
  const response = await host.fetch(target.origin + (upload ? "/v1/reports" : "/v1/poll"), {
    method: "POST", redirect: "error", credentials: "omit", cache: "no-store",
    headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  const retry = response.headers.get("retry-after") ?? "";
  const ms = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
  const retryAfterMs = Math.min(healthDayMs, Math.max(0, ms || 0));
  const ack: UploadCommand = { op: "ack", id, status: response.status, retryAfterMs };
  if (!upload && response.status === 200 && response.body) {
    const reader = response.body.getReader();
    let data = Buffer.alloc(0);
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        if (data.length + part.value.length > 1024) return { ack };
        data = Buffer.concat([data, part.value]);
      }
      return { ack, request: verifyPull(JSON.parse(data.toString()), key, id, Date.now()) };
    } finally { void reader.cancel().catch(() => {}); }
  }
  void response.body?.cancel().catch(() => {});
  return { ack };
}
