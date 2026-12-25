// Entry of the packaged Linux headless runtime when the app binary runs as
// plain Node. `od mcp` starts it directly, so no Chromium process is created.
import { resolveSidecarLauncherExitCode } from "@open-design/sidecar";

import { loadLinuxNodeApp, readPackagedConfig } from "./config.js";
import { parsePackagedHeadlessRequest } from "./headless-runtime.js";
import { runLinuxHeadless } from "./linux-headless.js";

async function main(): Promise<void> {
  const appArgs = process.argv.slice(2);
  const request = parsePackagedHeadlessRequest(appArgs);
  const exitCode = await runLinuxHeadless(await readPackagedConfig(loadLinuxNodeApp), request, appArgs);
  if (exitCode != null) process.exit(exitCode);
}

void main().catch((error: unknown) => {
  console.error("packaged runtime failed", error);
  process.exit(resolveSidecarLauncherExitCode(error));
});
