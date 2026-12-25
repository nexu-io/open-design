import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { it } from "node:test";

// next-ci builds before pnpm test. The release draft separately runs the
// dependency-free transport tests without installing the desktop workspace.
it("exercises the release client against the compiled v2 contract", () => {
  const test = new URL("../../../packaging/release/next-sync.integration.mjs", import.meta.url);
  execFileSync(process.execPath, ["--test", fileURLToPath(test)], {
    env: { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, SystemRoot: process.env.SystemRoot },
    stdio: "inherit",
  });
});
