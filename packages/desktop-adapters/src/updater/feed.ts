import { createHash, createPublicKey } from "node:crypto";
import { open, readdir, statfs } from "node:fs/promises";
import { get as httpGet, type IncomingMessage } from "node:http";
import { get as httpsGet } from "node:https";
import { join } from "node:path";
import { verifySignedEnvelope } from "@open-design/desktop-core";
import { createPrivateStage, fileId, reclaimStage } from "../storage/staging.js";
import { UpdateFailure, updateFailureKind } from "./failure.js";
import { z } from "zod";

export const updateFeedUrl = "https://github.com/nexu-io/open-design/releases/download/desktop-next-updates/";

const release = z.strictObject({
  product: z.literal("opendesign-next-test"),
  platform: z.enum(["darwin", "win32"]),
  arch: z.enum(["arm64", "x64"]),
  version: z.string().max(48),
  size: z.int().positive().max(1024 ** 3),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  notBeforeMs: z.int().nonnegative(),
  notAfterMs: z.int().positive(),
});
export interface UpdateRelease extends UpdateTarget {
  /** Local admission result. Never accepted as a field in a wire manifest. */
  readonly requiredAtStartup?: true;
  readonly product: "opendesign-next-test";
  readonly size: number;
  readonly sha256: string;
  readonly notBeforeMs: number;
  readonly notAfterMs: number;
}
export type UpdateReader = (
  url: string, signal: AbortSignal, receive: (chunk: Uint8Array) => void | Promise<void>,
) => Promise<void>;

export class MissingUpdateError extends Error {}

export function assetRedirect(location?: string): URL {
  // Check raw authority too, since URL normalizes an explicit :443 away.
  if (!location?.startsWith("https://release-assets.githubusercontent.com/")) throw new UpdateFailure("verification", "Invalid asset redirect");
  const asset = new URL(location);
  if (asset.hash) throw new UpdateFailure("verification", "Invalid asset redirect");
  return asset;
}

export interface UpdateSource {
  readonly url: string;
  readonly publicKeyPem: string;
}
export interface UpdateTarget {
  readonly platform: "darwin" | "win32";
  readonly arch: "arm64" | "x64";
  readonly version: string;
}

// Only the release pipeline's bounded beta versions are eligible.
export function isUpdateVersion(version: string): boolean {
  return /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})-beta\.(0|[1-9]\d{0,5})$/.test(version);
}

function parts(version: string): number[] {
  if (!isUpdateVersion(version)) throw new UpdateFailure("verification", "Invalid beta version");
  return version.split(/\.|-beta\./).map(Number);
}

export function checkReleaseTime(item: UpdateRelease): void {
  const now = Date.now();
  if (item.notBeforeMs >= item.notAfterMs ||
      item.notAfterMs - item.notBeforeMs > 14 * 86400000) throw new UpdateFailure("verification", "Invalid release window");
  if (item.notBeforeMs > now || item.notAfterMs <= now) throw new UpdateFailure("date", "Invalid release window");
}

async function receive(
  kind: "manifest" | "package", url: URL, limit: number, signal: AbortSignal,
  write: (chunk: Uint8Array) => Promise<void>, read?: UpdateReader,
): Promise<number | undefined> {
  let total = 0;
  async function consume(chunk: Uint8Array): Promise<void> {
    signal.throwIfAborted();
    total += chunk.byteLength;
    if (total > limit) throw new UpdateFailure("verification", "Oversized update");
    await write(chunk);
  }
  if (read) {
    try {
      await read(url.href, signal, consume);
      signal.throwIfAborted();
      return total;
    } catch (error) {
      if (kind === "manifest" && error instanceof MissingUpdateError) return;
      throw error;
    }
  }
  const request = (url: URL) => new Promise<IncomingMessage>((resolve, reject) => {
    const get = url.protocol === "https:" ? httpsGet : httpGet;
    get(url, { signal, agent: false, rejectUnauthorized: true }, resolve).on("error", reject);
  });
  const connect = async (address: URL) => {
    try { return await request(address); }
    catch (error) {
      if (signal.aborted && signal.reason?.name !== "TimeoutError") throw error;
      if (updateFailureKind(error) === "date") throw new UpdateFailure("date", "Invalid certificate date");
      throw new UpdateFailure("network", "Update connection failed");
    }
  };
  let response = await connect(url);
  if (response.statusCode === 302 && url.href.startsWith(updateFeedUrl)) {
    response.destroy();
    const asset = assetRedirect(response.headers.location);
    // Fresh request with the original deadline. Never forward headers or follow a second hop.
    response = await connect(asset);
  }
  if (response.statusCode !== 200) {
    response.destroy();
    if (kind === "manifest" && response.statusCode === 404) return;
    throw new UpdateFailure("network", "Update unavailable");
  }
  try {
    for await (const chunk of response) await consume(chunk);
  } catch (error) {
    if (signal.aborted && signal.reason?.name === "TimeoutError") throw new UpdateFailure("network", "Update timed out");
    throw error;
  }
  return total;
}

// The layout selects candidates. Only an intact receipt authorizes cleanup.
export async function cleanUpdateStaging(parent: string): Promise<void> {
  for (const entry of await readdir(parent, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^od-update-[A-Za-z0-9]{6}$/.test(entry.name)) continue;
    const dir = join(parent, entry.name);
    try {
      const files = await readdir(dir, { withFileTypes: true });
      const blob = files.find(file => file.isFile() && /^[a-f0-9]{64}\.(zip|exe)$/.test(file.name));
      if (blob && files.length === 2) reclaimStage(dir, [blob.name]);
    } catch { /* Locked by a helper, or contains unrelated data. */ }
  }
}

export async function checkUpdateManifest(
  source: UpdateSource, target: UpdateTarget, signal: AbortSignal, read?: UpdateReader,
): Promise<UpdateRelease | undefined> {
  if (!source.url || !source.publicKeyPem) return;
  const url = new URL(source.url);
  if ((source.url !== updateFeedUrl && !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
      url.username || url.password || url.search || url.hash || !url.pathname.endsWith("/") ||
      !source.publicKeyPem.startsWith("-----BEGIN PUBLIC KEY-----") ||
      createPublicKey(source.publicKeyPem).asymmetricKeyType !== "ed25519") throw new UpdateFailure("verification", "Invalid update source");
  const current = parts(target.version);
  const chunks: Uint8Array[] = [];
  const name = target.platform + "-" + target.arch;
  const manifestSize = await receive("manifest", new URL(name + ".json", url), 16384,
    AbortSignal.any([signal, AbortSignal.timeout(15000)]), async chunk => { chunks.push(chunk); }, read);
  if (manifestSize === undefined) return;
  let envelope;
  try { envelope = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new UpdateFailure("verification", "Invalid manifest"); }
  if (!verifySignedEnvelope(envelope, source.publicKeyPem, "generic") || envelope.keyId !== "primary") {
    throw new UpdateFailure("verification", "Invalid release signature");
  }
  const parsed = release.safeParse(envelope.payload);
  if (!parsed.success) throw new UpdateFailure("verification", "Invalid release");
  const item = parsed.data;
  checkReleaseTime(item);
  if (item.arch !== target.arch || item.platform !== target.platform ||
      (item.platform === "win32" && item.arch !== "x64")) throw new UpdateFailure("verification", "Wrong update target");
  const next = parts(item.version);
  const index = next.findIndex((n, i) => n !== current[i]);
  if (index < 0 || next[index]! < current[index]!) return;
  return item;
}

export async function stageUpdate(
  source: UpdateSource, target: UpdateTarget, parent: string, abort: AbortSignal,
  admit: (item: UpdateRelease) => boolean | Promise<boolean>, read?: UpdateReader,
): Promise<{ item: UpdateRelease; file: string; dispose(): Promise<void> } | undefined> {
  const signal = AbortSignal.any([abort, AbortSignal.timeout(600000)]);
  const item = await checkUpdateManifest(source, target, signal, read);
  if (!item || !await admit(item)) return;
  const filename = item.sha256 + (item.platform === "darwin" ? ".zip" : ".exe");
  return downloadRelease(item, new URL(filename, source.url), parent, signal, read);
}

export async function downloadRelease(
  item: UpdateRelease, url: URL, parent: string, signal: AbortSignal, read?: UpdateReader,
): Promise<{ item: UpdateRelease; file: string; dispose(): Promise<void> }> {
  // Match the local rehearsal's reserve for expansion and storage checkpoints.
  const space = await statfs(parent);
  if (space.bavail * space.bsize < Math.max(600 * 1024 ** 2, item.size * 3)) throw new UpdateFailure("disk", "Insufficient update space");
  const stage = createPrivateStage(join(parent, "od-update-"));
  async function dispose(): Promise<void> {
    try { stage.dispose(); }
    catch { console.warn("Update cleanup deferred"); }
  }
  try {
    const filename = item.sha256 + (item.platform === "darwin" ? ".zip" : ".exe");
    const file = join(stage.dir, filename);
    const handle = await open(file, "wx", 0o600);
    try {
      stage.add(filename, fileId(await handle.stat({ bigint: true })));
      stage.seal();
      const hash = createHash("sha256");
      const length = await receive("package", url, item.size, signal, async chunk => {
        hash.update(chunk);
        await handle.writeFile(chunk);
      }, read);
      if (length !== item.size || hash.digest("hex") !== item.sha256) throw new UpdateFailure("verification", "Invalid update bytes");
      await handle.sync();
    } finally { await handle.close(); }
    signal.throwIfAborted();
    checkReleaseTime(item);
    return { item, file, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
