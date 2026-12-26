import { z } from "zod";
import catalog from "./features.json" with { type: "json" };
import checklist from "./parity.json" with { type: "json" };
import { combinations, desktop, flows, pairwise, type Model } from "./index.ts";

const nonempty = z.string().trim().min(1);
export const levels = ["simulated","electron","packaged","signed"] as const;
const definition = z.strictObject({
  name: nonempty, flow: z.enum(Object.keys(flows) as (keyof typeof flows)[]),
  axes: z.array(nonempty.refine(k => Object.hasOwn(desktop.axes, k))).refine(a => new Set(a).size === a.length),
  risk: z.enum(["high","normal"]), evidence: z.enum(levels), cases: z.array(nonempty).min(1),
  surfaces: z.array(nonempty),
  exclusions: z.array(z.strictObject({ when: z.record(nonempty, nonempty), reason: nonempty })).optional(),
  sources: z.array(nonempty).optional(),
});
export const registry = z.record(z.string().regex(/^[\w-]+$/), definition);
export type Registry = z.infer<typeof registry>;
export function parseRegistry(raw: unknown) {
  const parsed = registry.safeParse(raw);
  if (!parsed.success) throw Error("Edit model/features.json: supply name, flow, axes, risk, evidence, surfaces and nonempty cases: " +
    parsed.error.issues.map(i => i.path.join(".") + " " + i.message).join(", "));
  return parsed.data;
}
export const product = parseRegistry(catalog);
export const parity = Object.keys(checklist);
export function inventory(records: Registry): Record<string, string[]> {
  return {
    ...Object.fromEntries(Object.entries(records).map(([k,v]) => [k, [v.name, v.cases.join(", ")]])),
    ...Object.fromEntries(Object.entries(checklist).map(([k,name]) => [k, [name]])),
  };
}
export const features = inventory(product);

export function project(axes: string[]): Model {
  return {
    axes: Object.fromEntries(axes.map(k => [k, desktop.axes[k]!])),
    exclusions: desktop.exclusions.filter(e => Object.keys(e.when).every(k => axes.includes(k))),
  };
}

export function buildPlan(definitions: Registry) {
  const rows = [];
  const exclusions = [];
  for (const [feature, spec] of Object.entries(definitions)) {
    const model = project(spec.axes);
    if (spec.exclusions) model.exclusions.push(...spec.exclusions);
    const size = Object.values(model.axes).reduce((n, values) => n * values.length, 1);
    const limit = spec.risk === "high" ? 512 : 256;
    if (spec.risk === "high" && size > limit)
      throw Error(feature + ": " + size + " combinations exceed " + limit + ". Review axes in model/features.json");
    const generated = spec.risk === "high" ? [...combinations(model)] : pairwise(model);
    if (!generated.length || generated.length > limit || generated.length + rows.length > 4096)
      throw Error(feature + ": invalid plan size " + generated.length + " (feature limit " + limit +
        ", total limit 4096). Review axes in model/features.json");
    for (const rule of model.exclusions) exclusions.push({ feature, ...rule });
    for (const axes of generated) rows.push({ feature, flow: spec.flow, risk: spec.risk, axes,
      cases: spec.cases, evidence: spec.evidence });
  }
  return { rows, exclusions };
}

export type Identity = {
  id: string; flow?: string | undefined; suite?: string | undefined; axes?: Record<string,string> | undefined; features?: string[] | undefined;
};
// Remove only the producer-specific variant (seed, locale, host, path hash).
// Case-to-feature assignments stay in features.json. Never trust a result tag
// or a broad flow name as a substitute for a registered case.
function producerSelector({ id, suite, flow }: Identity): string | undefined {
  if (id.startsWith("studio.") && (!suite || suite === "journey")) {
    // Studio identifies each journey by platform, locale, theme and step.
    const step = /^studio\.(?:linux-x64|win32-x64|darwin-(?:arm64|x64))\.(?:en|zh-CN)-(?:light|dark)\.([a-z]+(?:-[a-z]+)*|pair-\d+)$/.exec(id)?.[1];
    if (step) return "studio." + (/^pair-\d+$/.test(step) ? "pair" : step);
  }
  if (id.startsWith("edge.")) {
    const key = id.replace(/\.(?:linux-x64|win32-x64|darwin-arm64|darwin-x64)$/, "");
    if (suite === "risk" && key.startsWith("edge.files.")) {
      if (/^edge\.files\.disk@\d+\.\d+$/.test(key)) return "edge.files.disk:" + flow;
      if (/^edge\.files\.recursive\.[\w-]+\.\d+$/.test(key)) return "edge.files.recursive";
      if (/^edge\.files\.history\.[\w.-]+$/.test(key)) return "edge.files.history";
    }
    if (suite === "risk" || suite === "journey") {
      const action = /^edge\.mac\.([\w-]+)\.[a-f0-9]{16}$/.exec(key)?.[1];
      if (action) return "edge.mac." + action;
    }
    if (suite === "journey") {
      const action = /^edge\.windows\.([a-z]+)\.[\w-]+\.[a-f0-9]{16}$/.exec(key)?.[1];
      if (action) return "edge.windows." + action;
    }
  }
  if (suite !== "smoke") return;
  const env = /^env:([\w-]+)@[\w.-]+$/.exec(id)?.[1];
  if (env) return "env:" + env.replace(/^seed-\d+-\d+$/, "seed");
  const chaos = /^chaos-(?:linux-x64|win32-x64|darwin-arm64|darwin-x64)-([\w-]+)-\d+$/.exec(id)?.[1];
  if (chaos) return "chaos:" + chaos.replace(/^soak-\d+$/, "soak");
  const upgrade = /^smoke:upgrade:([\w-]+):(?:linux-x64|win32-x64|darwin-arm64|darwin-x64)$/.exec(id)?.[1];
  if (upgrade) return "upgrade:" + upgrade.replace(/^seed-\d+-\d+$/, "seed")
    .replace(/-(?:truncate|empty|garbage|future|readonly)$/, "");
  const probe = /^smoke:audit@([\w-]+)-(?:linux-x64|win32-x64|darwin-arm64|darwin-x64)$/.exec(id)?.[1];
  if (probe) return "audit:" + probe.replace(/^sequence-\d+-\d+$/, "sequence");
  const group = /^smoke:input@(config-agent|config-settings|[a-z]+)-[\w-]+-(?:linux-x64|win32-x64|darwin-arm64|darwin-x64)$/.exec(id)?.[1];
  if (group) return "input:" + group;
}

export function selectors(c: Identity) {
  const ids = new Set([c.id, c.id.replace(/\.(?:linux-x64|win32-x64|darwin-x64|darwin-arm64)$/, "")]);
  const producer = producerSelector(c);
  if (producer) ids.add(producer);
  if (c.suite === "journey") {
    const mode = /^mac\.(?:replace|feed)\.(\w+)\.darwin-(?:arm64|x64)$/.exec(c.id);
    if (mode) ids.add("mac." + mode[1]);
  }
  // A stable case family can declare one executable and vary its concrete inputs.
  const family = /^([\w.-]+)@[\w.-]+$/.exec(c.id)?.[1];
  if (family) ids.add(family);
  const a = c.axes ?? {};
  if (c.suite === "smoke" && a.fixture) {
    ids.add("smoke:" + a.fixture);
    ids.add("smoke:" + a.fixture + ":" + a.mode);
  }
  if (c.suite === "pairs") {
    const step = /^pairs-\d+-([a-z]+)(?:\.|$)/.exec(c.id)?.[1];
    if (step) ids.add("pairs:" + step);
    if (step === "project" && a.entry === "resume") ids.add("pairs:resume");
  }
  if (c.suite === "risk") {
    if (Number(a.windows) > 1) ids.add("risk:windows");
    for (const key of ["activity", "login", "draft"]) if (a[key]) ids.add("risk:" + a[key]);
  }
  return ids;
}
export function featureKeys(c: Identity, records: Registry = product) {
  const keys = new Set(c.features);
  const ids = selectors(c);
  if (c.axes?.feature) keys.add(c.axes.feature);
  for (const [key, spec] of Object.entries(records)) if (spec.cases.some(id => ids.has(id))) keys.add(key);
  return keys;
}
