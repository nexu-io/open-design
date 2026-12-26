import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { desktop, invalidReason, flows, platforms } from "../model/index.ts";
import { features, levels, selectors, product, buildPlan, type Registry } from "../model/features.ts";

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
  steps: z.array(z.object({ name: nonempty, status, shot: nonempty.nullable(), assertion: nonempty.optional() })),
  assertions: z.array(z.object({ name: nonempty, status: z.enum(["pass","fail"]) })).optional(),
}).refine(r => r.status === "pass" ? r.steps.every(s => s.status === "pass") && !r.assertions?.some(a => a.status === "fail") : !!r.reason?.trim())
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
function exclusionFor(c: Expected, definitions: Registry) {
  const values = c.platform ? { ...c.axes, platform: c.platform } : c.axes ?? {};
  const global = invalidReason(desktop, values);
  if (global) return global;
  const ids = selectors(c);
  const specs = Object.values(definitions).filter(spec => spec.cases.some(id => ids.has(id)));
  const reasons = specs.map(spec => invalidReason({ axes: {}, exclusions: spec.exclusions ?? [] }, values));
  if (reasons.length && reasons.every(Boolean)) return [...new Set(reasons)].join(" / ");
}

export function merge(plan: Expected[], data: Result[], allowed: Exception[], commit: string,
  today = new Date().toISOString().slice(0, 10), definitions: Registry = product) {
  const all = byId(plan);
  const excluded = new Map<string,string>();
  for (const p of plan) {
    const reason = exclusionFor(p, definitions);
    if (reason) excluded.set(p.id, reason);
  }
  const planned = byId(plan.filter(p => !excluded.has(p.id)));
  const waivers = byId(allowed);
  const groups = new Map<string, Result[]>([...planned.keys()].map(id => [id, []]));
  const errors: string[] = [];
  for (const rule of allowed) {
    if (!planned.has(rule.id) || rule.expires < today) errors.push(rule.id + " expired or unknown exception");
  }
  for (const r of data) {
    if (r.commit !== commit) errors.push(r.id + " commit mismatch");
    const exclusion = exclusionFor(r, definitions);
    if (r.status === "invalid" && exclusion && (!all.has(r.id) || excluded.has(r.id))) {
      excluded.set(r.id, exclusion);
      continue;
    }
    if (exclusion && r.status !== "invalid") errors.push(r.id + " contradicts model: " + exclusion);
    const rows = groups.get(r.id) ?? [];
    rows.push(r);
    groups.set(r.id, rows);
  }
  const cases: Case[] = [];
  for (const [id, attempts] of groups) {
    attempts.sort((a, b) => a.attempt - b.attempt);
    const p = all.get(id);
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
  return { commit, total: cases.length, counts, cases, errors, expected: planned.size, excluded: [...excluded].map(([id, reason]) => ({ id, reason })) };
}
export type Report = ReturnType<typeof merge>;

// Side-by-side harnesses can record a control build under the candidate run.
function candidateEvidence(r: Result) {
  const { source, host } = r.axes;
  if (source && sha.safeParse(source).success && source !== r.commit) return false;
  if (host === "stock-electron" && ["packaged","signed"].includes(r.evidence)) return false;
  return true;
}

export function witnessed(c: Case, minimum: Result["evidence"], commit?: string) {
  return c.attempts.some(r => candidateEvidence(r) && (!commit || r.commit === commit) && ["pass","fail"].includes(r.status) &&
    levels.indexOf(r.evidence) >= levels.indexOf(minimum) &&
    (r.assertions?.length || r.steps.some(s => !!s.assertion && ["pass","fail"].includes(s.status))));
}

// Require a registered selector AND the actual producer axes. Feature tags alone
// are useful for navigation but cannot satisfy a release requirement.
export function verifyFeatures(report: Report, definitions: Registry = product) {
  const index = report.cases.map(c => ({ c, ids: selectors(c) }));
  const { rows, exclusions } = buildPlan(definitions);
  const missing = [];
  const witnesses = [];
  for (const row of rows) {
    const found = index.find(({ c, ids }) => row.cases.some(id => ids.has(id)) &&
      Object.entries(row.axes).every(([k,v]) => k === "platform" ? c.platform === v : c.axes?.[k] === v) &&
      witnessed(c, row.evidence, report.commit));
    if (found) witnesses.push({ feature: row.feature, axes: row.axes, id: found.c.id });
    else missing.push(row);
  }
  return { total: rows.length, missing, witnesses, exclusions };
}
