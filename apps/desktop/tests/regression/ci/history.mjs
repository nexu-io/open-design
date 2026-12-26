import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { batch, edge } from "./plan.mjs";

// Only data from next is saved. Never restore executable files or entire
// producer directories. The same snapshot is used by every shard in a run.
export function remember(root, jobs, dir) {
  const read = path => JSON.parse(readFileSync(path, "utf8"));
  const profile = join(dir, "timing-profile.json");
  const rates = existsSync(profile) ? read(profile) : {};
  const totals = new Map();
  const timings = new Map();
  for (const { artifact, key, suite } of jobs) {
    if (!edge(suite)) continue;
    const from = join(root, artifact);
    const to = join(dir, key);
    mkdirSync(to, { recursive: true });
    const ms = join(from, "duration.json");
    const summary = totals.get(key) ?? { time: 0, complete: true };
    if (existsSync(ms)) summary.time += read(ms);
    else summary.complete = false;
    totals.set(key, summary);
    const measurements = join(from, "timings.json");
    if (existsSync(measurements)) {
      const samples = timings.get(key) ?? new Map();
      for (const [id, value] of Object.entries(read(measurements))) {
        if (!Number.isFinite(value) || value <= 0) continue;
        samples.set(id, Math.max(samples.get(id) ?? 0, value));
      }
      timings.set(key, samples);
    }
    const failures = join(from, "failures");
    if (!existsSync(failures)) continue;
    for (const name of readdirSync(failures)) {
      if (!name.endsWith(".json") || name === "seeds.json") continue;
      const entry = read(join(failures, name));
      // Preserve the first input as well as the minimized reproducer.
      const variants = [];
      if (suite === "edge-mac" && entry.action && Array.isArray(entry.parts))
        for (const parts of [entry.parts, entry.original ?? entry.parts]) variants.push({ action: entry.action, parts });
      if (suite === "edge-windows" && entry.axes)
        for (const axes of [entry.axes, entry.original ?? entry.axes]) variants.push({ axes });
      if (suite === "edge-files" && name === "replay.json" && Object.keys(entry).length) variants.push(entry);
      for (const variant of variants) {
        const json = JSON.stringify(variant);
        const id = createHash("sha256").update(json).digest("hex");
        writeFileSync(join(to, id + ".json"), json);
      }
    }
  }
  for (const [key, samples] of timings)
    writeFileSync(join(dir, key + ".json"), JSON.stringify(Object.fromEntries(samples)));
  for (const [key, { time, complete }] of totals) {
    if (complete && time > 0) rates[key] = Math.ceil(1.25 * time / batch(false));
    else rates[key] = 2 * (rates[key] ?? 18000);
  }
  writeFileSync(profile, JSON.stringify(rates));
}
