import { net } from "electron";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

// Receives only the main process's approved URL and temporary destination.
process.parentPort.once("message", async ({ data }) => {
  try {
    const response = await net.fetch(data.url, {
      credentials: "omit", redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(120_000),
    });
    if (response.status !== 200 || !response.body) throw new Error("Download failed");
    await pipeline(response.body, createWriteStream(data.path, { flags: "wx", mode: 0o600 }));
    process.exit(0);
  } catch {
    process.exit(1);
  }
});
