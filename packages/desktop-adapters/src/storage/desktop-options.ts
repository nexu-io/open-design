import { accessSync, constants, lstatSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";
import { SafeJsonFile } from "./safe-json-file.js";

const schema = z.looseObject({
  language: z.enum(["system", "zh", "en"]).default("system"),
  directory: z.string().nullable().default(null),
  automaticUpdates: z.boolean().default(true),
  confirmQuit: z.boolean().default(false),
});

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
    catch { file.quarantineCorrupt(); }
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
