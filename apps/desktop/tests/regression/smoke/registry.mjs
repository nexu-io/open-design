import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const tests = fileURLToPath(new URL("../../", import.meta.url));
const registry = [];
// Counts are per process, in launch order. Each remaining mode emits one PASS.
const counts = {
  "account-switch": { reauth: 2, recovery: 9, resume: 2 },
  "browser-login": 6, clipboard: 3, close: 2, "download-feedback": 3, "download-resume": 6,
  electron: { default: [23, 3] }, jobs: 9, menu: 3, "native-options": 4, preferences: 3,
  "project-windows": { default: 6, slow: 6, "slow-clean": 5, continue: [7, 1], "hidden-editor": 4, "mac-editor": 9 },
  storage: 7, "studio-recovery": 4, update: 36,
};
export function expectedPasses(c, index, platform) {
  const modes = counts[c.name];
  const value = typeof modes === "number" ? modes : modes?.[c.mode] ?? 1;
  const count = Array.isArray(value) ? value[index] : value;
  if (!Number.isInteger(count) || count < 1) throw Error("Unregistered PASS count");
  return count + Number(c.name === "electron" && c.mode === "default" && !index && platform.startsWith("darwin-"));
}
function add(flow, name, modes = "default", options = {}) {
  for (const mode of modes.split(" ")) {
    registry.push({ name, flow, mode, file: name + "-smoke.mjs",
      stages: [mode === "default" ? [] : [mode]], timeout: 45000, ...options });
  }
}

add("account", "account-switch", "switch", { stages: [["switch"], ["restart"]] });
add("account", "account-switch", "window-close pending resume callback cancel decline-switch download failure timeout blank unsent empty window-state reauth owner-quit cold-safe cold-switch cold-guest cold-owner safe-switch");
add("account", "account-switch", "embedded", { stages: [["--embedded", "switch"]] });
add("account", "account-switch", "recovery", { node: true, file: "account-restart.mjs", timeout: 180000 });
add("native", "agent-intent", "default", { node: true, marker: "PASS offline Studio SPA, subframe, cancellation and native menu" });
add("quit", "agent-quit", "rollback timeout", { linux: "Uses Linux agent discovery and a POSIX shell fixture" });
add("login", "browser-login");
add("native", "clipboard", "default", { node: true });
add("quit", "close");
add("quit", "close-consent", "clean crashed dirty-frame empty frame human loading prevent slow1400 slow600 trusted", { file: "close-consent.mjs" });
add("native", "context-menu", "default", { stages: [[], []] });
add("download", "download-feedback");
add("download", "download-resume");
add("recover", "electron", "default", { stages: [[], ["--restart"]], helpers: {
  login: "PASS login success", download: "PASS download during",
} });
add("recover", "electron", "draft", { node: true, file: "draft-restart.mjs", posix: "Requires POSIX SIGKILL exit signal" });
add("native", "health");
add("quit", "leave", "quit flush inpage iframe reload unresponsive");
add("generate", "jobs");
add("native", "local-agents", "default", { linux: "Exercises Linux musl Codex and Claude CLI layout", timeout: 90000 });
add("native", "menu");
add("native", "native-options");
add("recover", "offline-label");
add("native", "payment");
add("native", "preferences", "default restart");
add("project", "project-windows", "default slow slow-clean update preview");
add("project", "project-windows", "hidden-editor", { linux: "Linux portable Mac policy simulation" });
add("project", "project-windows", "mac-editor", { mac: "Requires AppKit window transitions", timeout: 75000 });
add("project", "project-windows", "continue", { stages: [["continue"], ["reopen"]] });
add("quit", "quit-flush", "cancel discard retry throw");
add("quit", "quit", "default busy checkpoint-failure power stall throw upgrade-drain upgrade-stop windows");
add("download", "storage", "default selected", { posix: "Needs chmod denial of directory writes" });
add("login", "studio-expiry", "default", { marker: "PASS Studio document recovery and live editor API 401 passed" });
add("native", "studio-footer", "default", { marker: "PASS Studio footer" });
add("recover", "studio-recovery");
add("recover", "support", "default --safe-test --quit-before-paint");
add("recover", "support", "--crash-recovery", { marker: "PASS offline renderer rebuilt after a real crash" });
// The synthetic event must precede first paint. Recovery itself may paint before quit.
add("recover", "support", "--renderer-crash", {
  stages: [["--quit-before-paint", "--renderer-crash", "--recovery-paint"]],
  marker: "PASS startup history after recovery paint",
});
for (const mode of ["--gpu-crash", "--recovery-paint"]) {
  add("recover", "support", mode, { stages: [["--quit-before-paint", mode]] });
}
add("quit", "unsent", "synthetic synthetic-frame composition drop undo beforeinput early filters frame-controls frame-cross-origin frame-early frame-nested frame-open frame-sandbox paste quit-both quit-clean close-clean close-rich close-frame");
add("update", "update", "default", { node: true, file: "update-restart.mjs", timeout: 240000, marker: "PASS --safe-mode" });
add("native", "window-state", "default", { marker: "PASS quit before debounce" });
add("native", "window-theme");

// Serial samples use fresh profiles. A failed sample never stops the next one.
for (const mode of ["offline", "before", "during", "refresh", "force", "force-edit", "discard-edit", "ordinary"]) {
  for (let n = 1; n <= 10; n++) {
    const args = mode === "offline" ? ["--quit-before-paint", "--recovery-paint", "--offline-start"] : [mode];
    const marker = { offline: "startup history after recovery paint", before: "controlled before",
      during: "controlled during", refresh: "loaded recovery" }[mode] ?? mode;
    add("quit", "quit-recheck", mode + "-" + n, { stages: [args], marker: "PASS " + marker, release: true });
  }
}
{
  for (const phase of ["paint", "loading", "settled"]) for (let n = 1; n <= 20; n++) {
    const args = ["--quit-before-paint", "--recovery-paint"];
    if (phase !== "paint") args.push("--" + phase);
    add("recover", "support", phase + "-" + n, { stages: [args], release: true, windowsOnly: true,
      marker: "PASS startup history after recovery paint" });
  }
}

export function discover(files = readdirSync(tests), platform = process.platform + "-" + process.arch) {
  const names = new Set(registry.flatMap(c => [c.name + "-smoke.mjs", c.file,
    ...Object.keys(c.helpers ?? {}).map(n => n + "-smoke.mjs")]));
  names.delete("close-consent-smoke.mjs");
  const missing = [...names].filter(f => !files.includes(f));
  const unknown = files.filter(f => f.endsWith("-smoke.mjs") && !names.has(f));
  if (missing.length || unknown.length) throw Error(JSON.stringify({ missing, unknown }));
  return registry.filter(c => !c.windowsOnly || platform === "win32-x64");
}

export function smokeId(c, platform) {
  return ["smoke", c.name, c.mode.replace(/^--/, ""), platform].join(".");
}

export function incompatible(c, platform) {
  return (!platform.startsWith("darwin-") && c.mac) || (!platform.startsWith("linux-") && c.linux) || (platform.startsWith("win32-") && c.posix);
}

export function manifest(cases, platform) {
  const expected = [], excluded = [];
  for (const c of cases) {
    const row = { id: smokeId(c, platform), suite: "smoke", flow: c.flow, platform };
    const reason = incompatible(c, platform);
    if (reason) excluded.push({ ...row, reason });
    else expected.push(row);
  }
  return { expected, excluded };
}
