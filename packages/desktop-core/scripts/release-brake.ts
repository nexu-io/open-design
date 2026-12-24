// After pnpm build, pipe a single release snapshot to this offline evaluator.
// Exit 1 requests a brake, 2 indicates invalid input, 3 requires more evidence.
import { readFileSync } from "node:fs";
import { evaluateReleaseBrake } from "../dist/release/brake.js";

try {
  const result = evaluateReleaseBrake(JSON.parse(readFileSync(0, "utf8")));
  console.log(JSON.stringify(result));
  if (result.brake) process.exitCode = 1;
  else if ([result.immediate30m, result.onQuit72h].some((d) => d.status !== "healthy")) process.exitCode = 3;
} catch {
  console.error("Invalid release snapshot");
  process.exitCode = 2;
}
