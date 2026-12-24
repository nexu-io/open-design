import { createHash } from "node:crypto";
import { lstat, mkdir, open, rename, rmdir, statfs, unlink } from "node:fs/promises";
import { get } from "node:http";
import { join } from "node:path";
import { z } from "zod";

const version = z.string().regex(/^[1-9]\d{0,5}(?:\.(?:0|[1-9]\d{0,5})){2}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const manifestSchema = z.strictObject({
  version, sha256: digest, size: z.int().positive().max(8 * 1024 * 1024),
});

export type LocalUpdatePhase = "checking" | "discovered" | "downloading" | "verifying";

export interface LocalUpdateOptions {
  readonly port: number;
  readonly stagingDir: string;
  readonly currentVersion: string;
  // Supplied by the native test harness independently of the HTTP response.
  readonly expectedVersion: string;
  readonly expectedSha256: string;
  readonly onPhase?: (phase: LocalUpdatePhase) => void;
}

export type LocalUpdateResult =
  | { readonly phase: "up-to-date" }
  | { readonly phase: "awaiting-install"; readonly version: string; readonly filePath: string };

function readFixture(port: number, path: "/latest.json" | "/package.bin", limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const request = get({
      hostname: "127.0.0.1", port, path, agent: false, signal: AbortSignal.timeout(5_000),
    }, (res) => {
      const chunks: Buffer[] = [];
      let length = 0;
      res.on("error", reject);
      if (res.statusCode !== 200) {
        res.destroy();
        reject(new Error("Unexpected local update status"));
        return;
      }
      res.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > limit) {
          res.destroy(new Error("Local update exceeds size limit"));
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => resolve(Buffer.concat(chunks)));
    });
    request.on("error", reject);
  });
}

/** Loopback-only rehearsal with inert bytes. Never launches an installer or requests quit. */
export async function checkLocalUpdate(options: LocalUpdateOptions): Promise<LocalUpdateResult> {
  const { stagingDir, onPhase } = options;
  const port = z.int().min(1).max(65535).parse(options.port);
  const expectedVersion = version.parse(options.expectedVersion);
  const expectedSha256 = digest.parse(options.expectedSha256);
  const current = version.parse(options.currentVersion).split(".").map(Number);
  onPhase?.("checking");
  const raw = await readFixture(port, "/latest.json", 4096);
  const feed = manifestSchema.parse(JSON.parse(raw.toString("utf8")));
  if (feed.version !== expectedVersion || feed.sha256 !== expectedSha256) {
    throw new Error("Local release pin mismatch");
  }
  const target = feed.version.split(".").map(Number);
  const delta = target.map((part, index) => part - current[index]!).find((part) => part !== 0);
  if (delta === undefined || delta < 0) return { phase: "up-to-date" };
  onPhase?.("discovered");

  if (!(await lstat(stagingDir)).isDirectory()) throw new Error("Invalid staging directory");
  const fs = await statfs(stagingDir, { bigint: true });
  if (fs.bavail * fs.bsize < BigInt(Math.max(600 * 1024 * 1024, feed.size * 3))) {
    throw new Error("Insufficient staging space");
  }
  onPhase?.("downloading");
  const bytes = await readFixture(port, "/package.bin", feed.size);
  onPhase?.("verifying");
  if (bytes.length !== feed.size || createHash("sha256").update(bytes).digest("hex") !== expectedSha256) {
    throw new Error("Local update verification failed");
  }

  const dir = join(stagingDir, feed.version + "-" + expectedSha256.slice(0, 12));
  const pending = join(dir, "package.part");
  const filePath = join(dir, "package.bin");
  await mkdir(dir, { mode: 0o700 });
  try {
    const file = await open(pending, "wx", 0o600);
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(pending, filePath);
  } catch (error) {
    await unlink(pending).catch(() => {});
    await rmdir(dir).catch(() => {});
    throw error;
  }
  return { phase: "awaiting-install", version: feed.version, filePath };
}
