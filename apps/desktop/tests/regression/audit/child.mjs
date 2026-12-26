import { exercise } from "./exercise.mjs";
import { search } from "./random.mjs";

const [key, root, flow, ops] = process.argv.slice(2);
try {
  if (key.startsWith("check-")) {
    const { scan } = await import("./checks.mjs");
    const hits = scan().filter(hit => "check-" + hit.rule === key);
    if (hits.length) {
      console.log(JSON.stringify({ failure: key, location: hits.map(h => h.file + "#" + h.line).join(",") }));
      process.exitCode = 1;
    }
  } else if (ops) {
    const error = search(root, ops.split(","));
    if (error) { console.log(JSON.stringify(error)); process.exitCode = 1; }
  } else await exercise(key, root, flow);
  if (!process.exitCode) console.log("PASS " + key);
} catch (error) {
  const location = /audit[\\/]([a-z-]+\.mjs:\d+)/.exec(error.stack)?.[1];
  console.log(JSON.stringify({ failure: Number.isInteger(error.exit) ? "folder preflight " + error.exit
    : error.code === "ERR_ASSERTION" ? "assertion" : error.code === "ETIMEDOUT" ? "timeout" : "unexpected error", location }));
  process.exitCode = 1;
}
