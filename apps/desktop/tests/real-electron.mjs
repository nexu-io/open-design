// Run after building, inside a display: node tests/real-electron.mjs <group> [--repeat=N] [electron switches]
// Every case gets a new Electron process and a new profile. A failed case is never retried.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron";

const smoke = (name, modes = [""]) => modes.map(mode => ({ name: `${name}-smoke.mjs`, mode }));
// These scripts start Electron themselves and check state across restarts.
const restart = name => [{ name, node: true }];
const groups = {
  quit: [
    ...smoke("quit", ["", "windows", "power", "stall", "throw", "busy", "checkpoint-failure", "upgrade-drain", "upgrade-stop"]),
    ...smoke("quit-flush", ["discard", "retry", "throw"]),
    ...smoke("close"),
  ],
  draft: [
    ...smoke("leave", ["flush", "iframe", "inpage", "quit", "unresponsive"]),
    ...smoke("unsent", ["synthetic", "synthetic-frame", "drop", "composition", "undo", "paste", "beforeinput",
      "frame-sandbox", "frame-cross-origin", "frame-nested", "frame-controls", "frame-open", "frame-early", "early", "filters",
      "quit", "quit-clean", "quit-frame", "quit-rich", "close", "close-clean", "close-both"]),
    ...restart("draft-restart.mjs"),
  ],
  update: restart("update-restart.mjs"),
  // storage-smoke checks denied writes, so it cannot pass as root.
  download: [...smoke("storage"), ...smoke("download-resume"), ...smoke("download-feedback"), ...smoke("electron")],
};

const [group, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(groups, group)) throw new Error("Choose a group: " + Object.keys(groups).join(", "));
const repeat = Number(rest.find(arg => arg.startsWith("--repeat="))?.slice(9) ?? 1);
if (!Number.isInteger(repeat) || repeat < 1) throw new Error("--repeat needs a positive integer");
const switches = rest.filter(arg => !arg.startsWith("--repeat="));

let failed = 0;
for (let round = 1; round <= repeat; round++) {
  for (const { name, mode = "", node } of groups[group]) {
    const file = fileURLToPath(new URL(name, import.meta.url));
    const root = mkdtempSync(join(tmpdir(), "od-electron-"));
    const started = performance.now();
    const [command, args] = node ? [process.execPath, [file, ...switches]]
      : [electron, [...switches, "--user-data-dir=" + root, file, ...(mode ? [mode] : [])]];
    const result = spawnSync(command, args, {
      env: { ...process.env, OD_SMOKE_ROOT: root }, encoding: "utf8", timeout: node ? 300_000 : 45_000, killSignal: "SIGKILL",
    });
    const passed = result.status === 0 && /PASS/.test(result.stdout);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`${passed ? "ok" : "FAILED"} ${name} ${mode} ${seconds}s`);
    if (!passed) {
      failed++;
      console.log(`exit ${result.status ?? result.signal} ${result.error?.message ?? ""}\n${result.stdout}\n${result.stderr}`);
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
console.log(failed ? `${failed} failed` : "All passed");
process.exitCode = failed ? 1 : 0;
