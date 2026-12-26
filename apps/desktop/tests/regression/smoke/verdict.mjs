import { spawn, spawnSync } from "node:child_process";
const windows = process.platform === "win32";

export function verdict({ stdout, error }, count, markers = []) {
  if (error) return error;
  const lines = stdout.split(/\r?\n/).filter(line => /^PASS \S/.test(line));
  if (lines.length !== count) return "PASS count " + lines.length + " expected " + count;
  const missing = markers.find(marker => !lines.some(line => line.startsWith(marker)));
  return missing ? "Missing assertion output " + missing : "";
}
export function launch(bin, args, env, timeout) {
  return new Promise(resolveRun => {
    const child = spawn(bin, args, { env, detached: !windows, stdio: ["ignore", "pipe", "pipe"] });
    let output = "", stdout = "", error = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", chunk => { output = (output + chunk).slice(-256000); });
    child.on("error", e => { error = e.code; });
    const timer = setTimeout(() => {
      error = "timeout";
      if (!child.pid) return;
      if (windows) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
      else { try { process.kill(-child.pid, "SIGKILL"); } catch { /* already exited */ } }
    }, timeout);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolveRun({ output, stdout, error: error || signal || (code === 0 ? "" : "exit " + code) });
    });
  });
}
