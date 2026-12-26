import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";

export function redact(value) {
  return String(value ?? "").slice(-8192)
    .replace(/(?:https?|file):\/\/\S+/gi, "[url]")
    .replace(/\/(?:private|Users|Volumes|var|tmp|Applications|System|Library|usr|opt)\/[^\r\n]*?(?=:\s|\r|\n|$)/g, "[path]")
    .replace(/[\w.+-]+@[\w.-]+/g, "[account]")
    .replace(/(?:authorization|cookie|token|secret|password)[^\r\n]*/gi, "[redacted]")
    .replace(/[A-Za-z0-9_-]{40,}/g, "[id]");
}

export function saveError(dir, error) {
  mkdirSync(dir, { recursive: true });
  const tool = /^Command failed: (\/usr\/bin\/(ditto|osascript|codesign)|\/usr\/sbin\/spctl)/.exec(error.message)?.[1].split("/").at(-1);
  const text = error.stderr || error.cause?.stderr || error.message;
  writeFileSync(join(dir, "error.json"), JSON.stringify({ tool, code: error.code, signal: error.signal,
    message: redact(text), stack: error.stack?.split("\n").filter(s => s.startsWith("    at ")).slice(0, 8).map(redact) }, null, 2));
  return tool;
}

// Only save reports for our own pid, with a closed list of fields. Keep no paths, identifiers or arguments.
export function capture(dir, result, home, start) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "launch.log"), redact(result.stderr) + "\n" + redact(result.stdout));
  if (!result.pid || !result.signal || result.signal === "SIGKILL") return;
  for (let n = 0; n < 24; n++) {
    for (const base of new Set([home, homedir()])) {
      const reports = join(base, "Library/Logs/DiagnosticReports");
      if (!existsSync(reports)) continue;
      for (const name of readdirSync(reports).filter(s => /^(OpenDesign|Electron).*\.ips$/.test(s))) {
        try {
          const path = join(reports, name);
          if (statSync(path).mtimeMs < start) continue;
          const raw = readFileSync(path, "utf8");
          const data = JSON.parse(raw.slice(raw.indexOf("\n") + 1));
          if (data.pid !== result.pid) continue;
          const frames = data.threads?.[data.faultingThread]?.frames ?? [];
          const trace = frames.map(f => ({ image: redact(data.usedImages?.[f.imageIndex]?.name),
            symbol: redact(f.symbol), offset: f.imageOffset }));
          writeFileSync(join(dir, "crash.ips"), JSON.stringify({ type: data.exception?.type,
            signal: data.exception?.signal, trace }, null, 2));
          return;
        } catch { /* Report may still be in progress. */ }
      }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
  }
}
