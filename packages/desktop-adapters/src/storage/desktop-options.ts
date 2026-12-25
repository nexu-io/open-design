import { randomUUID } from "node:crypto";
import { accessSync, closeSync, constants, fstatSync, openSync, lstatSync, readFileSync, renameSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { z } from "zod";
import { assertNoSymlinkPath, resolveSafeFilePath } from "../os-security/handle-guard.js";
import { SafeJsonFile } from "./safe-json-file.js";

const schema = z.looseObject({
  language: z.enum(["system", "zh", "en"]).default("system"),
  directory: z.string().nullable().default(null),
  automaticUpdates: z.boolean().default(true),
  confirmQuit: z.boolean().default(false),
});

export function quarantineCorruptFile(path: string, schema: z.ZodType): void {
  // The GUI lock owner repairs only on explicit save. Recheck the raw header
  // even if validation failed before SafeJsonFile could return a version.
  const target = resolveSafeFilePath(path, dirname(path));
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw Error("Invalid preferences file");
    const text = readFileSync(fd, "utf8");
    let raw: unknown;
    try { raw = JSON.parse(text); }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    if (raw && typeof raw === "object") {
      const { minReaderVersion, writerVersion, data } = raw as Record<string, unknown>;
      if ((typeof minReaderVersion === "number" && minReaderVersion > 1) ||
          (typeof writerVersion === "number" && writerVersion > 1) ||
          (minReaderVersion === 1 && writerVersion === 1 && schema.safeParse(data).success)) {
        throw Error("Preserve valid or newer preferences");
      }
    }
    const current = lstatSync(resolveSafeFilePath(path, dirname(path)));
    if (stat.dev !== current.dev || stat.ino !== current.ino || stat.mtimeMs !== current.mtimeMs ||
        stat.size !== current.size) throw Error("Preferences changed");
    renameSync(target, target + ".corrupt-" + randomUUID());
  } finally { closeSync(fd); }
}

export interface DesktopOptions {
  language: "system" | "zh" | "en";
  directory: string | null;
  automaticUpdates: boolean;
  confirmQuit: boolean;
}

export function desktopOptions(root: string): {
  read(): DesktopOptions;
  save(change: Partial<DesktopOptions>): DesktopOptions;
} {
  // Older shells rewrite preferences.json with a stripping schema.
  const filePath = join(root, "desktop-options.json");
  const file = new SafeJsonFile({ filePath, schema, currentReaderVersion: 1, currentWriterVersion: 1 });
  function load() {
    const saved = file.read();
    if (saved && saved.writerVersion !== 1) throw Error("Unknown desktop options version");
    return saved?.data ?? schema.parse({});
  }
  function read() {
    try { return load(); } catch { return schema.parse({}); }
  }
  function save(change: Partial<DesktopOptions>) {
    let current;
    try { current = load(); }
    catch { quarantineCorruptFile(filePath, schema); }
    return file.write(schema.parse({ ...current, ...change })).data;
  }
  return { read, save };
}

export function usableDownloadFolder(path: string): boolean {
  if (!isAbsolute(path) || /^[/\\]{2}/.test(path) ||
      (process.platform === "win32" && !/^[a-z]:[/\\]/i.test(path))) return false;
  try {
    assertNoSymlinkPath(path);
    if (!lstatSync(path).isDirectory()) return false;
    accessSync(path, constants.W_OK | constants.X_OK);
    return true;
  } catch { return false; }
}
