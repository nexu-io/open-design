import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { SafeJsonFile } from "./safe-json-file.js";

// SafeJsonFile uses a private, exclusive temp file and a no-replace link for
// writeIfMissing. Never regenerate an unreadable seed to get a second draw.
export function updateSeed(root: string): Uint8Array | undefined {
  try {
    const file = new SafeJsonFile({
      filePath: join(root, "update-cohort"), schema: z.string().regex(/^[0-9a-f]{32}$/),
      currentReaderVersion: 1, currentWriterVersion: 1, lockTimeoutMs: 500,
    });
    const saved = file.read() ?? file.writeIfMissing(randomBytes(16).toString("hex"));
    return Buffer.from(saved.data, "hex");
  } catch { console.warn("Update cohort unavailable"); return; }
}

interface Checkpoint {
  product: "opendesign-next-test";
  channel: "test" | "beta";
  sequence: number;
  digest: string;
}

export function updateCheckpoint(root: string, channel: Checkpoint["channel"]): SafeJsonFile<Checkpoint> {
  return new SafeJsonFile({
    filePath: join(root, "opendesign-next-test-" + channel + "-update.json"),
    currentReaderVersion: 1, currentWriterVersion: 1, lockTimeoutMs: 500,
    schema: z.strictObject({
      product: z.literal("opendesign-next-test"), channel: z.literal(channel),
      sequence: z.int().positive(), digest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  });
}

// A local scheduling hint, separate from the anti-replay checkpoint and
// install notice receipt. Only a new online verification can require an update.
interface StartupHint {
  version: string;
  platform: "win32" | "darwin";
  arch: "x64" | "arm64";
  digest: string;
  expires: number;
  handoff: boolean;
}
export function startupHint(root: string, channel: Checkpoint["channel"]): SafeJsonFile<StartupHint | null> {
  return new SafeJsonFile({
    filePath: join(root, "update-startup-" + channel + ".json"),
    currentReaderVersion: 1, currentWriterVersion: 1, lockTimeoutMs: 50, maxRenameAttempts: 1,
    schema: z.strictObject({
      version: z.string().max(48), platform: z.enum(["win32", "darwin"]), arch: z.enum(["x64", "arm64"]),
      digest: z.string().regex(/^[a-f0-9]{64}$/), expires: z.int().positive(), handoff: z.boolean(),
    }).nullable(),
  });
}
