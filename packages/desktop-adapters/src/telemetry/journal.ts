import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import {
  admitFault, healthBudget, healthDayMs, healthFaults, nextHealthRequest, retryHealth, terminalHealth,
  type HealthFault,
} from "@open-design/desktop-core";
import { SafeJsonFile } from "../storage/safe-json-file.js";
import { count, shellVersion, summaryJson } from "./summary.js";

const integer = z.number().refine(n => count(n) !== null);
const time = integer.max(8_640_000_000_000_000);
const version = z.string().refine(v => shellVersion(v) !== null);
const arch = z.enum(["arm64", "x64"]);
const session = z.strictObject({
  sid: z.uuidv4(), version, arch, chip: arch, started: time, errors: integer,
});
const fault = z.enum(healthFaults);
const packet = z.strictObject({
  id: z.uuidv4(), at: time, attempt: integer.max(3), session,
  kind: z.union([fault, z.enum(["init", "exited", "crashed", "abnormal"])]),
});
const fingerprint = z.string().max(64).refine(key => {
  const [v, code, ...rest] = key.split(":");
  return !rest.length && shellVersion(v) && fault.safeParse(code).success;
});
const budget = z.strictObject({
  day: integer, ordinary: z.array(fingerprint).max(12), fatal: z.array(fingerprint).max(3),
  requests: integer.max(60), recent: z.array(time).max(10), retryAt: time,
});
const record = z.strictObject({
  grant: z.uuidv4().nullable(), target: z.string().regex(/^[a-f0-9]{64}$/),
  current: session.nullable(), queue: z.array(packet).max(20), budget,
});

type Arch = "arm64" | "x64";
export interface Packet {
  id: string;
  at: number;
  attempt: number;
  session: { sid: string; version: string; arch: Arch; chip: Arch; started: number; errors: number };
  kind: HealthFault | "init" | "exited" | "crashed" | "abnormal";
}
export type Instance = Pick<Packet["session"], "version" | "arch" | "chip"> & { root: string; target: string };
export type Command = "open" | "allow" | "revoke" | "next" | "exit" | "interrupted" | HealthFault |
  { id: string; status: number; retryAfterMs: number };
export type Result = "on" | "off" | "failed" | "saved" | "partial" | { send: Packet } | { wait: number };

function file<T>(root: string, name: string, schema: z.ZodType<T>): SafeJsonFile<T> {
  return new SafeJsonFile({ filePath: join(root, name), schema, currentReaderVersion: 1, currentWriterVersion: 1,
    lockTimeoutMs: 150, maxRenameAttempts: 1 });
}

// Synchronous storage runs exclusively in the journal worker. The independent
// marker must agree with the journal; neither file alone can authorize replay.
export function createJournal(instance: Instance): (command: Command, now: number) => Result {
  const { root, target, ...build } = instance;
  const marker = file(root, "health-consent.json", z.uuidv4().nullable());
  const journal = file(root, "health.json", record);
  let state: z.infer<typeof record>;
  let enabled = false;

  function append(kind: Packet["kind"], now: number): void {
    state.queue.push({ kind, at: now, attempt: 0, id: randomUUID(), session: { ...state.current! } });
    while (state.queue.length > 20 || Buffer.byteLength(summaryJson(state.queue)) > 65_536) {
      const ordinary = state.queue.findIndex(p => fault.safeParse(p.kind).success && !p.kind.startsWith("main."));
      state.queue.splice(Math.max(0, ordinary), 1);
    }
  }

  return (command, now) => {
    if (command === "revoke") {
      enabled = false;
      let stopped = false;
      try { marker.write(null); stopped = true; } catch { /* Try the journal independently. */ }
      try {
        journal.write({ grant: null, target, current: null, queue: [], budget: healthBudget(now, state?.budget) });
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
        journal.write({ grant: null, target, current: null, queue: [], budget: healthBudget(now, saved?.data.budget) });
        return "off";
      }
      state = allow
        ? { grant: randomUUID(), target, queue: [], current: null, budget: healthBudget(now, saved?.data.budget) }
        : saved!.data;
      if (state.current && state.current.started <= now && now - state.current.started < healthDayMs) append("abnormal", now);
      state.current = { ...build, sid: randomUUID(), started: now, errors: 0 };
      append("init", now);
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
    state.budget = healthBudget(now, state.budget);
    state.queue = state.queue.filter(p => p.at <= now && now - p.at < healthDayMs && p.attempt < 3);
    let result: Result = "on";
    if (command === "next") {
      const head = state.queue[0];
      if (head) {
        const wait = nextHealthRequest(state.budget) - now;
        if (wait > 0) return { wait };
        state.budget.requests++;
        state.budget.recent.push(now);
        head.attempt++;
        // No retry of a possibly accepted first session count, even after a crash.
        if (head.kind === "init") state.queue.shift();
        result = { send: head };
      }
    } else if (typeof command === "object") {
      const head = state.queue.find(p => p.id === command.id);
      const delay = retryHealth(command.status, head?.attempt ?? 3, command.retryAfterMs);
      const backoff = Math.max(delay ?? 0, command.retryAfterMs);
      if (backoff > 0) state.budget.retryAt = Math.max(state.budget.retryAt, now + backoff);
      if (!delay || head?.attempt === 3) state.queue = state.queue.filter(p => p !== head);
    } else if (command !== "open" && command !== "allow" && state.current) {
      if (command !== "exit" && command !== "interrupted") {
        state.current.errors++;
        const admitted = admitFault(state.budget, state.current.version, command);
        if (admitted) { state.budget = admitted; append(command, now); }
      }
      const end = terminalHealth(command);
      if (end) { append(end, now); state.current = null; }
    }
    journal.write(JSON.parse(summaryJson(record.parse(state))));
    return result;
  };
}
