import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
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
          if (child.error || child.signal || child.status !== 0 || child.stdout?.split(/\r?\n/).filter(line => line.startsWith("PASS ")).join("\n") !== "PASS DISPLAY_OK")
            return child.stdout?.match(/FAILED [a-z-]+/)?.[0] ?? "Electron display probe did not finish";
        } finally { rmSync(root, { recursive: true, force: true, maxRetries: 4 }); }
      }, "electron");
  }
}

export function network(add) {
  for (const mode of ["fixed", "pac", "auth", "portal"]) {
    add("network-" + mode, "update", { mode, service: "loopback" },
      "Local update bytes through the configured proxy, or reject auth/portal without accepting content", () => {
        const root = mkdtempSync(join(tmpdir(), "od-net-"));
        try {
          const start = performance.now();
          const child = spawnSync(createRequire(import.meta.url)("electron"), [join(import.meta.dirname, "network.mjs")],
            { env: { ...process.env, OD_NETWORK: mode, OD_SMOKE_ROOT: root }, timeout: 30000, encoding: "utf8" });
          if (process.env.OD_PROXY_TRACE) {
            const stderr = (child.stderr ?? "")
              .replace(/(?:https?:\/\/|file:\/\/|[A-Za-z]:\\|\/|\S+@)\S+/gi, "[redacted]")
              .replace(/(authorization|cookie|token)[:=].*/gi, "$1 [redacted]");
            appendFileSync(process.env.OD_PROXY_TRACE, JSON.stringify({
              event: "exit", ms: Math.round(performance.now() - start), status: child.status,
              signal: child.signal, error: child.error?.code, stderr,
              markers: child.stdout?.split(/\r?\n/).filter(line => line === "PASS NETWORK_OK").length,
            }) + "\n");
          }
          if (child.error || child.signal || child.status !== 0 || child.stdout?.split(/\r?\n/).filter(line => line.startsWith("PASS ")).join("\n") !== "PASS NETWORK_OK") return "Update proxy outcome failed for " + mode;
        } finally { rmSync(root, { recursive: true, force: true, maxRetries: 4 }); }
      }, "electron");
  }
}
