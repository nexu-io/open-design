import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import {
  admitFault, dailyFaultLimit, dailyResultLimit, healthBudget, healthDayMs, healthFaults, nextHealthRequest, retryHealth, advanceHealth, type WindowFact, type StabilityOutcome,
  type HealthFault,
} from "@open-design/desktop-core";
import { SafeJsonFile } from "../storage/safe-json-file.js";
import { navigation, type Navigation, newUploads, updateUploads, uploadSchema, type UploadCommand, type UploadResult } from "./upload.js";
import { count, shellVersion, summaryJson } from "./summary.js";

const integer = z.number().refine(n => count(n) !== null);
const time = integer.max(8_640_000_000_000_000);
const version = z.string().refine(v => shellVersion(v) !== null);
const arch = z.enum(["arm64", "x64"]);
const session = z.strictObject({
  platform: z.enum(["win32", "darwin"]).optional(), sid: z.uuidv4(), version, arch, chip: arch, started: time, errors: integer,
});
const fault = z.enum(healthFaults);
const packet = z.strictObject({
  id: z.uuidv4(), at: time, attempt: integer.max(3), session,
  kind: z.union([fault, z.enum(["success", "failure", "init", "exited", "crashed", "abnormal"])]),
});
const fingerprint = z.string().max(64).refine(key => {
  const [v, code, ...rest] = key.split(":");
  return !rest.length && shellVersion(v) && fault.safeParse(code).success;
});
const budget = z.strictObject({
  faultAttempts: integer.max(dailyFaultLimit), resultItems: integer.max(dailyResultLimit),
  resultAttempts: integer.max(dailyResultLimit),
  day: integer, ordinary: z.array(fingerprint).max(12), fatal: z.array(fingerprint).max(3),
  requests: integer.max(60), recent: z.array(time).max(10), retryAt: time,
});
const record = z.strictObject({
  uploads: uploadSchema.nullable().optional(),
  grant: z.uuidv4().nullable(), target: z.string().regex(/^[a-f0-9]{64}$/),
  current: session.extend({ phase: z.enum(["pending", "shown", "loaded", "running"]) }).nullable(), queue: z.array(packet).max(20), budget,
});

type Arch = "arm64" | "x64";
export interface Packet {
  id: string;
  at: number;
  attempt: number;
  session: { platform?: "darwin" | "win32" | undefined; sid: string; version: string; arch: Arch; chip: Arch; started: number; errors: number };
  kind: HealthFault | "init" | StabilityOutcome;
}
export type Instance = Pick<Packet["session"], "version" | "arch" | "chip"> & { root: string; target: string; channel: "test" | "beta" | "stable";
  diagnostics?: { platform: "win32" | "darwin"; sentry: boolean } };
export type Command = Navigation | UploadCommand | WindowFact | "open" | "allow" | "revoke" | "next" | "exit" | "interrupted" | HealthFault |
  { id: string; status: number; retryAfterMs: number };
export type Result = "notice" | "notice-off" | UploadResult | "on" | "off" | "failed" | "saved" | "partial" | { send: Packet } | { wait: number };

function isNavigation(value: string): value is Navigation {
  return navigation.some(code => value === code);
}

function file<T>(root: string, name: string, schema: z.ZodType<T>, lockTimeoutMs = 150): SafeJsonFile<T> {
  return new SafeJsonFile({ filePath: join(root, name), schema, currentReaderVersion: 1, currentWriterVersion: 1,
    lockTimeoutMs, maxRenameAttempts: 1 });
}

// Synchronous storage runs exclusively in the journal worker. The independent
// marker must agree with the journal; neither file alone can authorize replay.
export function createJournal(instance: Instance): (command: Command, now: number) => Result {
  const { root, target, channel, diagnostics, ...build } = instance;
  // Never inherit the old shared grant. Keep locks, replay and budgets local
  // to the channel, even when test and beta share a profile and destination.
  const name = "health-" + channel;
  const metadata = diagnostics && { version: build.version, arch: build.arch, platform: diagnostics.platform, channel };
  const marker = file(root, name + "-consent.json", z.uuidv4().nullable());
  const journal = file(root, name + ".json", record);
  // One worker serializes routine writes. Try the lock once so descheduling
  // cannot turn successful acquisition into a timeout. Keep the bounded wait
  // for consent changes, including withdrawal and receiver rotation.
  const updates = file(root, name + ".json", record, 0);
  let state: z.infer<typeof record>;
  let enabled = false;
  // A grant created mid-run can report subsequent faults, but cannot
  // retroactively authorize a session or leave an interrupted-session marker.
  let trackingOutcome = false;

  function cost(kind: Packet["kind"]): number {
    // Each terminal session envelope also carries a structured outcome log.
    return kind === "exited" || kind === "abnormal" || kind === "crashed" ? 2 : 1;
  }

  function canSend(kind: Packet["kind"]): boolean {
    return kind.includes(".") ? state.budget.faultAttempts < dailyFaultLimit :
      state.budget.resultAttempts + cost(kind) <= dailyResultLimit;
  }

  function append(kind: Packet["kind"], now: number): void {
    if (diagnostics?.sentry === false || !canSend(kind)) return;
    if (!kind.includes(".")) {
      if (state.budget.resultItems + cost(kind) > dailyResultLimit) return;
      state.budget.resultItems += cost(kind);
    }
    const { phase: _, ...snapshot } = state.current!;
    state.queue.push({ kind, at: now, attempt: 0, id: randomUUID(), session: snapshot });
    while (state.queue.length > 20 || Buffer.byteLength(summaryJson(state.queue)) > 65_536) {
      const ordinary = state.queue.findIndex(p => fault.safeParse(p.kind).success && !p.kind.startsWith("main."));
      state.queue.splice(Math.max(0, ordinary), 1);
    }
  }

  function advance(command: WindowFact | HealthFault | "exit" | "interrupted", now: number): void {
    if (!state.current) return;
    const { phase, outcome } = advanceHealth(state.current.phase, command);
    if (outcome) append(outcome, now);
    if (outcome === "success") append("init", now);
    if (phase) state.current.phase = phase;
    else {
      // Keep the anonymous context for later faults in this process only.
      // No more outcomes or durable interruption marker after settlement.
      trackingOutcome = false;
    }
  }

  return (command, now) => {
    if (command === "revoke") {
      enabled = false;
      let stopped = false;
      try { marker.write(null); stopped = true; } catch { /* Try the journal independently. */ }
      try {
        journal.write({ ...(diagnostics && { uploads: null }), grant: null, target, current: null, queue: [], budget: healthBudget(now, state?.budget ?? journal.read()?.data.budget) });
        return stopped ? "saved" : "partial";
      } catch { return stopped ? "partial" : "failed"; }
    }
    if (command === "open" || command === "allow") {
      const allow = command === "allow";
      const consent = marker.read();
      const saved = journal.read();
      if ((consent && consent.writerVersion !== 1) || (saved && saved.writerVersion !== 1)) throw Error("Future format");
      if (!allow && diagnostics && (saved?.data.uploads === undefined || saved.data.target !== target)) {
        // A legacy grant covered only Sentry. A legacy veto remains a veto.
        const shared = file(root, "health-consent.json", z.uuidv4().nullable()).read();
        return consent?.data === null || saved?.data.grant === null || shared?.data === null ? "notice-off" : "notice";
      }
      if (!allow && !consent?.data) return "off";
      if (!allow && (!saved || saved.data.grant !== consent?.data || saved.data.target !== target)) {
        // Persist the veto even if a later build returns to the old receiver.
        marker.write(null);
        journal.write({ ...(diagnostics && { uploads: null }), grant: null, target, current: null, queue: [], budget: healthBudget(now, saved?.data.budget) });
        return "off";
      }
      state = allow
        ? { ...(diagnostics && { uploads: newUploads(now) }), grant: randomUUID(), target, queue: [], current: null, budget: healthBudget(now, saved?.data.budget) }
        : saved!.data;
      state.budget = healthBudget(now, state.budget);
      if (state.current && state.uploads && metadata && state.current.started <= now && now - state.current.started < healthDayMs) {
        updateUploads(state.uploads, { ...metadata, version: state.current.version }, now, "interrupted");
      }
      if (state.current && state.current.started <= now && now - state.current.started < healthDayMs) advance("interrupted", now);
      state.current = { ...build, ...(diagnostics && { platform: diagnostics.platform }), sid: randomUUID(), started: now, errors: 0, phase: "pending" };
      trackingOutcome = !allow;
      if (allow) marker.write(state.grant);
      enabled = true;
    }
    if (!enabled) return "off";
    // Recheck the durable veto before any mutation, including settlement of a
    // late response. A missing or changed record can never recreate a grant.
    if (command !== "allow" && command !== "open") {
      const consent = marker.read();
      const saved = journal.read();
      if (!state.grant || consent?.writerVersion !== 1 || consent.data !== state.grant ||
          saved?.writerVersion !== 1 || saved.data.grant !== state.grant || saved.data.target !== target) {
        enabled = false;
        return "failed";
      }
    }
    if (typeof command === "object" && "op" in command && command.op === "offline" &&
        state.uploads && state.uploads.scheduledAt > now && !state.uploads.queue.some(q => q.expires <= now)) return "on";
    state.budget = healthBudget(now, state.budget);
    state.queue = state.queue.filter(p => p.at <= now && now - p.at < healthDayMs && p.attempt < 3);
    let result: Result = "on";
    if (metadata && state.uploads && !(typeof command === "object" && !("op" in command))) {
      result = updateUploads(state.uploads, metadata, now, command === "open" || command === "allow" ? "start" : command);
      if (command === "open" || command === "allow" || result === "saved") result = "on";
    }
    if (command === "next") {
      const head = state.queue[0];
      if (head && (result === "on" || (typeof result === "object" && "wait" in result))) {
        const wait = Math.max(state.budget.day * healthDayMs, nextHealthRequest(state.budget)) - now;
        if (wait > 0) return { wait: typeof result === "object" && "wait" in result ? Math.min(result.wait, wait) : wait };
        if (head.kind.includes(".")) state.budget.faultAttempts++;
        else state.budget.resultAttempts += cost(head.kind);
        state.budget.requests++;
        state.budget.recent.push(now);
        head.attempt++;
        // No retry of a possibly accepted first session count, even after a crash.
        if (head.kind === "init") state.queue.shift();
        result = { send: head };
      }
    } else if (typeof command === "object" && !("op" in command)) {
      const head = state.queue.find(p => p.id === command.id);
      const delay = retryHealth(command.status, head?.attempt ?? 3, command.retryAfterMs);
      const backoff = Math.max(delay ?? 0, command.retryAfterMs);
      if (backoff > 0) state.budget.retryAt = Math.max(state.budget.retryAt, Math.min(8_640_000_000_000_000, now + backoff));
      if (!delay || head?.attempt === 3) state.queue = state.queue.filter(p => p !== head);
    } else if (typeof command === "string" && command !== "open" && command !== "allow" && state.current) {
      const code = fault.safeParse(command);
      if (code.success) {
        state.current.errors++;
        const admitted = admitFault(state.budget, state.current.version, code.data);
        if (admitted) { state.budget = admitted; append(code.data, now); }
      }
      if (trackingOutcome && !isNavigation(command)) advance(command, now);
    }
    // Drop exhausted items in the same durable write that charges the last
    // attempt, even if the process dies before receiving a response.
    state.queue = state.queue.filter(p => canSend(p.kind));
    const writer = command === "allow" ? journal : updates;
    const json = summaryJson(record.parse(trackingOutcome ? state : { ...state, current: null }));
    if (Buffer.byteLength(json) > 160 * 1024) throw Error("Oversize journal");
    writer.write(JSON.parse(json));
    return result;
  };
}
