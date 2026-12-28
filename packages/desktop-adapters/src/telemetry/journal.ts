import type { CodeFrame } from "./frames.js";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import {
  admitFault, dailyFaultLimit, dailyResultLimit, healthBudget, healthDayMs, healthFaults, nextHealthRequest, retryHealth, advanceHealth, type WindowFact, type StabilityOutcome,
  hourlyWait, updateFacts, updateOutcome, type UpdateFact, type UpdateResult, type HealthFault,
} from "@open-design/desktop-core";
import { SafeJsonFile } from "../storage/safe-json-file.js";
import { count, shellVersion, summaryJson } from "./summary.js";

const integer = z.number().refine(n => count(n) !== null);
const time = integer.max(8_640_000_000_000_000);
const version = z.string().refine(v => shellVersion(v) !== null);
const arch = z.enum(["arm64", "x64"]);
const session = z.strictObject({
  sid: z.uuidv4(), version, platform: z.enum(["win32", "darwin"]).default("darwin"), arch, chip: arch, started: time, errors: integer,
});
const fault = z.enum(healthFaults);
const updateResult = z.enum([...updateFacts.filter(f => f !== "handoff"), "upgrade-success", "upgrade-different"]);
const frames = z.array(z.strictObject({
  id: z.uuidv4(), line: integer.min(1).max(1_000_000), column: integer.min(1).max(1_000_000),
  name: z.int().min(-1).max(65535),
})).min(1).max(8);
const packet = z.strictObject({
  frames: frames.optional(),
  id: z.uuidv4(), at: time, attempt: integer.max(3), session,
  targetVersion: version.optional(),
  kind: z.union([fault, updateResult, z.enum(["success", "failure", "init", "exited", "crashed", "abnormal"])]),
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
  handoff: z.strictObject({ previous: version, next: version, at: time }).optional(),
  hourly: z.array(time).max(10).default([]),
  updates: z.array(z.tuple([version, version, updateResult])).max(dailyResultLimit).default([]),
  grant: z.uuidv4().nullable(), target: z.string().regex(/^[a-f0-9]{64}$/),
  current: session.extend({ phase: z.enum(["pending", "shown", "loaded", "running"]) }).nullable(), queue: z.array(packet).max(20), budget,
});

type Arch = "arm64" | "x64";
export interface Packet {
  id: string;
  at: number;
  attempt: number;
  session: { sid: string; version: string; platform: "darwin" | "win32"; arch: Arch; chip: Arch; started: number; errors: number };
  kind: HealthFault | "init" | StabilityOutcome | UpdateResult;
  targetVersion?: string | undefined;
  frames?: CodeFrame[] | undefined;
}
export type Instance = Pick<Packet["session"], "version" | "arch" | "chip" | "platform"> & {
  root: string; target: string; channel: "test" | "beta"; hourlyLimit: 10 | undefined;
};
export type Command = WindowFact | "offline" | "open" | "allow" | "revoke" | "next" | "exit" | "interrupted" | HealthFault |
  { fault: HealthFault; frames: CodeFrame[] } | { update: UpdateFact; version: string } | { id: string; status: number; retryAfterMs: number };
export type Result = "on" | "off" | "failed" | "saved" | "partial" | { send: Packet } | { wait: number };

function file<T>(root: string, name: string, schema: z.ZodType<T>, lockTimeoutMs = 150): SafeJsonFile<T> {
  return new SafeJsonFile({ filePath: join(root, name), schema, currentReaderVersion: 1, currentWriterVersion: 1,
    lockTimeoutMs, maxRenameAttempts: 1 });
}

// Synchronous storage runs exclusively in the journal worker. The independent
// marker must agree with the journal; neither file alone can authorize replay.
export function createJournal(instance: Instance): (command: Command, now: number) => Result {
  const { root, target, channel, hourlyLimit, ...build } = instance;
  // Never inherit the old shared grant. Keep locks, replay and budgets local
  // to the channel, even when test and beta share a profile and destination.
  const name = channel === "test" ? "health-test" : "health-beta";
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

  function append(kind: Packet["kind"], now: number, targetVersion?: string, frames?: CodeFrame[]): void {
    if (!canSend(kind)) return;
    if (!kind.includes(".")) {
      if (state.budget.resultItems + cost(kind) > dailyResultLimit) return;
      state.budget.resultItems += cost(kind);
    }
    const { phase: _, ...snapshot } = state.current!;
    state.queue.push({ kind, targetVersion, frames, at: now, attempt: 0, id: randomUUID(), session: snapshot });
    while (state.queue.length > 20 || Buffer.byteLength(summaryJson(state.queue)) > 65_536) {
      const ordinary = state.queue.findIndex(p => fault.safeParse(p.kind).success && !p.kind.startsWith("main."));
      state.queue.splice(Math.max(0, ordinary), 1);
    }
  }

  function outcome(kind: UpdateResult, next: string, now: number): void {
    const version = state.current!.version;
    if (state.updates.some(([v, n, k]) => v === version && n === next && k === kind)) return;
    if (state.updates.length >= dailyResultLimit) return;
    state.updates.push([version, next, kind]);
    append(kind, now, next);
  }

  function reset(now: number, saved?: typeof state) {
    return { target, current: null, queue: [], budget: healthBudget(now, saved?.budget),
      hourly: saved?.hourly ?? [],
      updates: saved && Math.floor(now / healthDayMs) <= saved.budget.day ? saved.updates : [] };
  }

  function renew(now: number): void {
    if (Math.floor(now / healthDayMs) > state.budget.day) state.updates = [];
    state.budget = healthBudget(now, state.budget);
    state.hourly = state.hourly.filter(at => at + 3_600_000 > now);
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
        journal.write({ grant: null, ...reset(now, state ?? journal.read()?.data) });
        return stopped ? "saved" : "partial";
      } catch { return stopped ? "partial" : "failed"; }
    }
    if (command === "open" || command === "allow") {
      const allow = command === "allow";
      const consent = marker.read();
      if (!allow && !consent?.data) return "off";
      const saved = journal.read();
      if ((consent && consent.writerVersion !== 1) || (saved && saved.writerVersion !== 1)) throw Error("Future format");
      if (!allow && (!saved || saved.data.grant !== consent?.data || saved.data.target !== target)) {
        // Persist the veto even if a later build returns to the old receiver.
        marker.write(null);
        journal.write({ grant: null, ...reset(now, saved?.data) });
        return "off";
      }
      state = allow
        ? { grant: randomUUID(), ...reset(now, saved?.data) }
        : saved!.data;
      renew(now);
      if (state.current && state.current.started <= now && now - state.current.started < healthDayMs) advance("interrupted", now);
      state.current = { ...session.parse({ ...build, sid: randomUUID(), started: now, errors: 0 }), phase: "pending" };
      trackingOutcome = !allow;
      const pending = state.handoff;
      delete state.handoff;
      if (pending && pending.at <= now && now - pending.at < healthDayMs) {
        const result = updateOutcome(pending.previous, pending.next, build.version);
        outcome(result === "installed" ? "upgrade-success" : result === "unchanged" ? "upgrade-failure" : "upgrade-different",
          pending.next, now);
      }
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
      renew(now);
    }
    state.queue = state.queue.filter(p => p.at <= now && now - p.at < healthDayMs && p.attempt < 3);
    let result: Result = "on";
    const captured = typeof command === "object" && "fault" in command ? command.frames : undefined;
    if (typeof command === "object" && "fault" in command) command = command.fault;
    if (command === "offline") {
      // Discard the interruption marker too. A subsequent restart must not
      // recreate an offline session as an abnormal termination.
      trackingOutcome = false;
      delete state.handoff;
      state.queue = [];
    } else if (command === "next") {
      const head = state.queue[0];
      if (head) {
        const wait = Math.max(state.budget.day * healthDayMs, nextHealthRequest(state.budget),
          hourlyLimit ? hourlyWait(state.hourly, cost(head.kind), hourlyLimit) : 0) - now;
        if (wait > 0) return { wait };
        if (head.kind.includes(".")) state.budget.faultAttempts++;
        else state.budget.resultAttempts += cost(head.kind);
        if (hourlyLimit) for (let i = 0; i < cost(head.kind); i++) state.hourly.push(now);
        state.budget.requests++;
        state.budget.recent.push(now);
        head.attempt++;
        // No retry of a possibly accepted first session count, even after a crash.
        if (head.kind === "init") state.queue.shift();
        result = { send: head };
      }
    } else if (typeof command === "object" && "update" in command) {
      if (command.update === "handoff") state.handoff = { previous: build.version, next: command.version, at: now };
      else outcome(command.update, command.version, now);
    } else if (typeof command === "object") {
      const head = state.queue.find(p => p.id === command.id);
      const delay = retryHealth(command.status, head?.attempt ?? 3, command.retryAfterMs);
      const backoff = Math.max(delay ?? 0, command.retryAfterMs);
      if (backoff > 0) state.budget.retryAt = Math.max(state.budget.retryAt, Math.min(8_640_000_000_000_000, now + backoff));
      if (!delay || head?.attempt === 3) state.queue = state.queue.filter(p => p !== head);
    } else if (command !== "open" && command !== "allow" && state.current) {
      const code = fault.safeParse(command);
      if (code.success) {
        state.current.errors++;
        const admitted = admitFault(state.budget, state.current.version, code.data);
        if (admitted) { state.budget = admitted; append(code.data, now, undefined, captured); }
      }
      if (trackingOutcome) advance(command, now);
    }
    // Drop exhausted items in the same durable write that charges the last
    // attempt, even if the process dies before receiving a response.
    state.queue = state.queue.filter(p => canSend(p.kind));
    const writer = command === "allow" ? journal : updates;
    writer.write(JSON.parse(summaryJson(record.parse(trackingOutcome ? state : { ...state, current: null }))));
    return result;
  };
}
