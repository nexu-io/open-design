// The simulated receiver signals that startup has been persisted. There is
// no polling, test runner or extra keepalive handle during shutdown.
import { startReports } from "../dist/telemetry/reporting.js";

const host = { root: process.argv[2], version: "1.0.0-beta.3", arch: "arm64", packaged: true,
  platform: "darwin", translated: false, product: "opendesign-unified", testBuild: false, online: () => true };
const startupTimeout = setTimeout(() => process.exit(2), 4000);
const reports = startReports(host, JSON.parse(process.argv[3]), async (_, packet) => {
  if (packet.kind === "init") {
    clearTimeout(startupTimeout);
    await reports.finish(true);
    process.exit(0);
  }
  return { status: 200, retryAfterMs: 0 };
});
reports.record("shown");
reports.record("loaded");
