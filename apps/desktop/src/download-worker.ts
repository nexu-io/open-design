import { downloadIdentity } from "./download-identity.js";
import { storageFailure } from "./storage-errors.js";
import { net } from "electron";
import { lstat, open, statfs } from "node:fs/promises";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";

export interface PartialDownload {
  etag: string;
  total: number;
  offset: number;
}

// Electron reports nonzero utility exits as crashes. Send transfer outcomes
// separately so an interrupted request does not count as a process fault.
function finish(result: "completed" | "failed" | "interrupted", partial?: PartialDownload): void {
  process.parentPort.postMessage(partial ? { result, partial } : { result });
  process.exit(0);
}

// Only a validated partial may be appended to.
process.parentPort.once("message", async ({ data }) => {
  const partial: PartialDownload | undefined = data.partial;
  const offset = partial?.offset ?? 0;
  const { path, url } = data;
  let network = true;
  let validator = partial?.etag;
  let total = partial?.total ?? 0;
  try {
    const response = await net.fetch(url, {
      credentials: "omit", redirect: "error", cache: "no-store",
      headers: partial ? { Range: `bytes=${offset}-`, "If-Range": partial.etag } : {},
      signal: AbortSignal.timeout(120_000),
    });
    network = false;
    const length = Number(response.headers.get("content-length"));
    const etag = response.headers.get("etag");
    const encoded = response.headers.has("content-encoding");
    if (partial) {
      const expected = `bytes ${offset}-${partial.total - 1}/${partial.total}`;
      if (response.status === 200 || response.status === 416 || response.status === 206 &&
          (encoded || etag !== partial.etag || response.headers.get("content-range") !== expected ||
           (response.headers.has("content-length") && length !== partial.total - offset))) {
        return finish("interrupted");
      }
      const file = await lstat(path);
      if (!file.isFile() || file.size !== offset || file.nlink !== 1) throw Error("Partial changed");
    }
    if (response.status !== (partial ? 206 : 200) || !response.body) throw Error("Download failed");
    total = partial?.total ?? (!encoded && Number.isSafeInteger(length) && length > 0 ? length : 0);
    if (total && etag && /^"[^"\r\n]*"$/.test(etag)) validator = etag;
    const volume = dirname(path);
    async function checkSpace(bytes: number): Promise<void> {
      const stats = await statfs(volume);
      if (stats.bavail * stats.bsize < bytes) throw Object.assign(Error("Insufficient disk space"), { code: "ENOSPC" });
    }
    if (length > 0) await checkSpace(length);
    let received = offset, lastReport = -Infinity;
    async function* stream(chunks: AsyncIterable<Uint8Array>) {
      let remaining = 0;
      network = true;
      for await (const chunk of chunks) {
        network = false;
        if (remaining < chunk.byteLength) {
          const stats = await statfs(volume);
          remaining = Math.min(stats.bavail * stats.bsize, 8 * 1024 * 1024);
          if (remaining < chunk.byteLength) await checkSpace(chunk.byteLength);
        }
        remaining -= chunk.byteLength;
        received += chunk.byteLength;
        if (total && received > total) throw Error("Unexpected body length");
        const now = performance.now();
        if (now - lastReport >= 100 || received === total) {
          process.parentPort.postMessage({ received, total });
          lastReport = now;
        }
        yield chunk;
        network = true;
      }
    }
    network = true;
    const handle = await open(path, "r+");
    try {
      const stat = await handle.stat({ bigint: true });
      if (!stat.isFile() || stat.nlink !== 1n || stat.size !== BigInt(offset) ||
          !data.fileId || downloadIdentity(stat) !== data.fileId) throw Error("Download file changed");
      await pipeline(response.body, stream, handle.createWriteStream({ start: offset }));
    } finally { await handle.close(); }
    if (total && received !== total) throw Error("Incomplete body");
    finish("completed");
  } catch (error) {
    const reason = storageFailure(error);
    if (reason) {
      process.parentPort.postMessage({ result: "failed", reason });
      return process.exit(0);
    }
    if (!network || (error as NodeJS.ErrnoException).syscall) return finish("failed");
    const file = await lstat(path).catch(() => undefined);
    if (validator && file?.isFile() && file.size > 0 && file.size < total) {
      return finish("interrupted", { etag: validator, total, offset: file.size });
    }
    finish("interrupted");
  }
});
