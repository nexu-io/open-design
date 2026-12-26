import { releaseChanges } from "../model/changes.ts";
import { inspect } from "../model/audit.ts";
import { parseArgs } from "node:util";
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, relative, isAbsolute } from "node:path";
import { exceptions, manifest, merge, result, sha, verifyFeatures } from "./results.ts";
import { html, featureMap } from "./view.ts";

function files(path) {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && e.name === "results.jsonl").map(e => join(e.parentPath, e.name)).sort();
}

function image(root, path) {
  if (/^(?:[a-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(path)) throw Error("Unsafe image path");
  const base = realpathSync(root);
  const file = realpathSync(join(base, path.replaceAll("\\", "/")));
  const local = relative(base, file);
  if (isAbsolute(local) || local.startsWith("..") || !statSync(file).isFile()) throw Error("Unsafe image path");
  const bytes = readFileSync(file);
  const magic = bytes.subarray(0, 8).toString("hex");
  const type = magic === "89504e470d0a1a0a" ? "png" : magic.startsWith("ffd8ff") ? "jpeg" :
    magic.startsWith("52494646") && bytes.toString("ascii", 8, 12) === "WEBP" ? "webp" : null;
  if (!type) throw Error("Unsupported image format");
  return "data:image/" + type + ";base64," + bytes.toString("base64");
}

function main() {
  const [mode, ...args] = process.argv.slice(2);
  const { values: v, positionals } = parseArgs({ args, allowPositionals: true, options: {
    results: { type: "string", multiple: true }, expected: { type: "string", multiple: true },
    commit: { type: "string" }, exceptions: { type: "string" }, out: { type: "string" },
    previous: { type: "string" },
    shard: { type: "string", default: "1/1" },
  } });
  if (v.previous && !v.commit) throw Error("Supply --commit with --previous");
  const changes = v.previous ? releaseChanges(v.previous, v.commit) : undefined;
  if (mode === "features" && v.out) {
    mkdirSync(v.out, { recursive: true });
    if (changes) writeFileSync(join(v.out, "changes.json"), JSON.stringify(changes, null, 2) + "\n");
    const plan = inspect(v.commit);
    writeFileSync(join(v.out, "feature-plan.json"), JSON.stringify(plan, null, 2) + "\n");
    console.log(plan.surfaces, "surfaces,", plan.rows.length, "requirements");
    if (plan.errors.length) {
      console.error(plan.errors.join("\n"));
      process.exitCode = 1;
    }
    return;
  }
  if (!["report", "gate"].includes(mode) || !sha.safeParse(v.commit).success || !v.out ||
      v.shard !== "1/1" || (mode === "gate" && !v.expected))
    throw Error("report|gate --out DIR --commit SHA --expected plan.json --results DIR|results.jsonl (aggregate all shards using 1/1)");
  const read = file => JSON.parse(readFileSync(file, "utf8"));
  const plan = (v.expected ?? []).flatMap(file => {
    const raw = read(file);
    return manifest.parse(raw.cases ?? raw);
  });
  const allowed = v.exceptions ? exceptions.parse(read(v.exceptions)) : [];
  const paths = [...v.results ?? [], ...positionals];
  if (!paths.length) mkdirSync(v.out, { recursive: true });
  const data = [];
  const images = new Map();
  for (const file of (paths.length ? paths : [v.out]).flatMap(files)) {
    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    for (const [i, line] of lines.entries()) {
      if (!line.trim()) continue;
      try {
        const row = result.parse(JSON.parse(line));
        for (const step of row.steps) if (step.shot) images.set(step, image(dirname(file), step.shot));
        data.push(row);
      } catch (error) {
        const reason = error.issues?.map(x => x.path.join(".")).join(", ") || "invalid JSON or screenshot";
        throw Error(basename(file) + ":" + (i + 1) + " " + reason);
      }
    }
  }
  const checked = inspect(v.commit);
  const report = merge(plan, data, allowed, v.commit, undefined, checked.definitions);
  mkdirSync(v.out, { recursive: true });
  const write = (file, body) => writeFileSync(resolve(v.out, file), body);
  if (changes) write("changes.json", JSON.stringify(changes, null, 2) + "\n");
  const proof = verifyFeatures(report, checked.definitions);
  write("feature-plan.json", JSON.stringify(checked, null, 2) + "\n");
  write("feature-coverage.json", JSON.stringify(proof, null, 2) + "\n");
  report.errors.push(...checked.errors);
  for (const gap of proof.missing)
    report.errors.push(gap.feature + " " + JSON.stringify(gap.axes) + " needs an assertion at " +
      gap.evidence + " or higher from " + gap.cases.join(", "));
  const { cases, ...summary } = report;
  if (mode === "report") {
    write("index.html", html(report, images, changes, proof, checked.definitions));
    const mapping = featureMap(cases, v.commit, checked.definitions).map(({ linked, executed, ...entry }) => ({
      ...entry, plannedOrReported: linked.map(c => c.id), executed: executed.map(c => c.id),
    }));
    write("features.json", JSON.stringify(mapping, null, 2) + "\n");
    let serial = 0;
    const merged = [];
    for (const c of cases) for (const a of c.attempts) {
      const steps = a.steps.map(step => {
        const src = images.get(step);
        if (!src) return step;
        const [mime, content] = src.split(",");
        const shot = "merged-shots/" + (++serial) + "." + mime.slice(11, -7);
        mkdirSync(join(v.out, "merged-shots"), { recursive: true });
        write(shot, Buffer.from(content, "base64"));
        return { ...step, shot };
      });
      merged.push(JSON.stringify({ ...a, steps }) + "\n");
    }
    write("merged.jsonl", merged.join(""));
  }
  write(mode + ".json", JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary));
  if (mode === "gate" && summary.errors.length) process.exitCode = 1;
}

try { main(); }
catch (error) {
  console.error(error.issues ? "Invalid manifest " + error.issues.map(x => x.path.join(".")) : error.code ?? error.message);
  process.exitCode = 2;
}
