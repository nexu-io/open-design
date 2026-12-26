import { exercise } from "./exercise.mjs";
import { search } from "./random.mjs";

const [key, root, flow, ops] = process.argv.slice(2);
try {
  if (ops) {
    const error = search(root, ops.split(","));
    if (error) { console.log(JSON.stringify(error)); process.exitCode = 1; }
  } else await exercise(key, root, flow);
} catch (error) {
  const location = /audit[\\/]([a-z-]+\.mjs:\d+)/.exec(error.stack)?.[1];
  console.log(JSON.stringify({ failure: error.code === "ERR_ASSERTION" ? "assertion" : "unexpected error", location }));
  process.exitCode = 1;
}
