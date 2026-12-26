import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function register(add) {
  for (const [locale, scale, zone] of [["zh-TW", "2", "Asia/Taipei"], ["en-US", "1", "America/Los_Angeles"],
    ["th-TH-u-ca-buddhist-hc-h23", "1.5", "Asia/Bangkok"], ["ar-SA-u-ca-islamic-hc-h12", "1.25", "Asia/Riyadh"]]) {
    add("display-" + locale, "recover", { locale, scale, zone, gpu: "disabled" },
      "Visible recovery action, correct certificate, clock, DNS and proxy instructions, working local proxy", () => {
        const root = mkdtempSync(join(tmpdir(), "od-env-"));
        try {
          const executable = createRequire(import.meta.url)("electron");
          const child = spawnSync(executable, [join(import.meta.dirname, "display.mjs"), "--lang=" + locale,
            "--force-device-scale-factor=" + scale, "--disable-gpu"], {
            env: { ...process.env, TZ: zone, OD_SMOKE_ROOT: root, OD_TEST_LOCALE: locale }, timeout: 45000, encoding: "utf8",
          });
          if (child.status !== 0 || !child.stdout.includes("DISPLAY_OK"))
            return child.stdout.match(/FAILED [a-z-]+/)?.[0] ?? "Electron display probe did not finish";
        } finally { rmSync(root, { recursive: true, force: true, maxRetries: 4 }); }
      }, "electron");
  }
}
