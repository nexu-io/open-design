import { net } from "electron";
import { createWriteStream } from "node:fs";
import { statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";

// Receives only the main process's approved URL and temporary destination.
process.parentPort.once("message", async ({ data }) => {
  try {
    const response = await net.fetch(data.url, {
      credentials: "omit", redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(120_000),
    });
    if (response.status !== 200 || !response.body) throw new Error("Download failed");
    const length = Number(response.headers.get("content-length"));
    const volume = dirname(data.path);
    async function checkSpace(bytes: number): Promise<void> {
      const stats = await statfs(volume);
      if (stats.bavail * stats.bsize < bytes) throw new Error("Insufficient disk space");
    }
    if (length > 0) await checkSpace(length);
    const total = response.headers.has("content-encoding") || length <= 0 || !Number.isSafeInteger(length) ? 0 : length;
    let received = 0, lastReport = -Infinity;
    await pipeline(response.body, async function* (chunks) {
      let remaining = 0;
      for await (const chunk of chunks) {
        if (remaining < chunk.byteLength) {
          const stats = await statfs(volume);
          remaining = Math.min(stats.bavail * stats.bsize, 8 * 1024 * 1024);
          if (remaining < chunk.byteLength) await checkSpace(chunk.byteLength);
        }
        remaining -= chunk.byteLength;
        received += chunk.byteLength;
        const now = performance.now();
        if (now - lastReport >= 100 || received === total) {
          process.parentPort.postMessage({ received, total });
          lastReport = now;
        }
        yield chunk;
      }
    }, createWriteStream(data.path, { flags: "wx", mode: 0o600 }));
    process.exit(0);
  } catch {
    process.exit(1);
  }
});
