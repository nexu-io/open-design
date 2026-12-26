import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { flows, platforms } from "../model/index.ts";
import { features } from "../model/features.ts";

const nonempty = z.string().trim().min(1);
export const sha = z.string().regex(/^[a-f0-9]{40}$/);
export const statuses = ["pass", "fail", "blocked", "not-run", "invalid"] as const;
const status = z.enum(statuses);
const identity = z.object({
  id: nonempty, suite: z.enum(["risk", "pairs", "journey", "smoke"]),
  flow: z.enum(Object.keys(flows) as (keyof typeof flows)[]), platform: z.enum(platforms),
  axes: z.record(nonempty, z.string()),
});
const tags = z.array(nonempty.refine(k => Object.hasOwn(features, k))).optional();
const expected = identity.partial().extend({ id: nonempty, features: tags });
export const manifest = z.array(z.union([nonempty.transform(id => ({ id })), expected])).min(1);
export type Expected = z.infer<typeof expected>;
export const result = identity.extend({
  v: z.literal(1), commit: sha, status, evidence: z.enum(["simulated", "electron", "packaged", "signed"]),
  ms: z.int().nonnegative(), attempt: z.int().positive(), reason: z.string().optional(), features: tags,
  steps: z.array(z.object({ name: nonempty, status, shot: nonempty.nullable() })),
}).refine(r => r.status === "pass" ? r.steps.every(s => s.status === "pass") : !!r.reason?.trim())
  .refine(r => !["signed", "packaged"].includes(r.evidence) ||
    (r.platform !== "linux-x64" && !Object.values(r.axes).includes("simulated")));
export type Result = z.infer<typeof result>;
export const exceptions = z.array(z.object({
  id: nonempty, reason: nonempty, expires: z.iso.date(), status: status.exclude(["pass"]).optional(),
}).strict());
export type Exception = z.infer<typeof exceptions>[number];
export type Case = Expected & {
  attempts: Result[]; status: Result["status"]; flaky: boolean; waiver?: Exception | undefined;
};

function byId<T extends { id: string }>(items: T[]) {
  const index = new Map(items.map(x => [x.id, x]));
  if (index.size !== items.length) throw Error("Duplicate manifest id");
  return index;
}
export function merge(plan: Expected[], data: Result[], allowed: Exception[], commit: string,
  today = new Date().toISOString().slice(0, 10)) {
  const planned = byId(plan);
  const waivers = byId(allowed);
  const groups = new Map<string, Result[]>(plan.map(p => [p.id, []]));
  const errors: string[] = [];
  for (const rule of allowed) {
    if (!planned.has(rule.id) || rule.expires < today) errors.push(rule.id + " expired or unknown exception");
  }
  for (const r of data) {
    if (r.commit !== commit) errors.push(r.id + " commit mismatch");
    const rows = groups.get(r.id) ?? [];
    rows.push(r);
    groups.set(r.id, rows);
  }
  const cases: Case[] = [];
  for (const [id, attempts] of groups) {
    attempts.sort((a, b) => a.attempt - b.attempt);
    const p = planned.get(id);
    const first = attempts[0];
    for (const [i, r] of attempts.entries()) {
      if (r.attempt !== i + 1) throw Error(id + " duplicate or missing attempt");
      for (const k of ["suite", "platform", "flow", "axes"] as const) {
        if (!isDeepStrictEqual(first?.[k], r[k]) || (p?.[k] !== undefined && !isDeepStrictEqual(p[k], r[k])))
          throw Error(id + " identity mismatch " + k);
      }
    }
    const failed = attempts.some(r => r.status === "fail");
    const flaky = failed && attempts.some(r => r.status === "pass");
    const outcome = failed ? "fail" : attempts.at(-1)?.status ?? "not-run";
    const rule = waivers.get(id);
    const waiver = rule && p && rule.expires >= today && outcome !== "pass" &&
      (!rule.status || rule.status === outcome) ? rule : undefined;
    if (outcome !== "pass" && !waiver) errors.push(id + " " + outcome);
    cases.push({ ...identity.partial().parse(first ?? {}), ...p, id, attempts, status: outcome, flaky,
      features: p?.features ?? first?.features ?? [], waiver });
  }
  const counts = Object.fromEntries(statuses.map(s => [s, cases.filter(c => c.status === s).length]));
  return { commit, total: cases.length, counts, cases, errors, expected: plan.length };
}
export type Report = ReturnType<typeof merge>;
