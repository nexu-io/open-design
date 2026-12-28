import { admitUpdateV2, updateCohortV2, type UpdateAdmissionV2 } from "@open-design/desktop-core";
import { updateCheckpoint, updateSeed } from "../storage/update-state.js";
import { UpdateFailure } from "./failure.js";
import { verifyUpdateFeedV2 } from "./feed-v2.js";
import { downloadRelease, type UpdateReader, type UpdateSource, type UpdateTarget, type UpdateRelease } from "./feed.js";

export interface ClientSource extends UpdateSource {
  channel: "test" | "beta";
}
export function updateRoot(channel: ClientSource["channel"]): string {
  if (channel === "test") return "https://desktop-updates-test.open-design.ai/next/";
  if (channel === "beta") return "https://desktop-updates.open-design.ai/next/";
  throw Error("Unknown update channel");
}
interface Client {
  source: ClientSource;
  target: UpdateTarget;
  root: string;
  read: UpdateReader;
  state(): Pick<UpdateAdmissionV2, "effectiveArch" | "policy">;
}
export class UpdateStateError extends Error {}

export async function checkUpdateV2(
  client: Client, signal: AbortSignal, staged?: UpdateRelease,
): Promise<UpdateRelease | undefined> {
  const { source, target, root } = client;
  if (source.url !== updateRoot(source.channel)) throw Error("Unexpected update origin");
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  const chunks: Uint8Array[] = [];
  let size = 0;
  await client.read(source.url + "feed-v2.json", deadline, chunk => {
    deadline.throwIfAborted();
    size += chunk.length;
    if (size > 16384) throw new UpdateFailure("verification", "Oversized update feed");
    chunks.push(chunk);
  });
  deadline.throwIfAborted();
  // The shell holds the single-instance lock. Read, verify and persist in
  // one synchronous turn, even for pauses and devices outside the rollout.
  const file = updateCheckpoint(root, source.channel);
  let previous;
  try { previous = file.read()?.data ?? null; }
  catch { throw new UpdateStateError(); }
  let verified;
  try {
    verified = verifyUpdateFeedV2(Buffer.concat(chunks), source.publicKeyPem, source.channel, Date.now(), previous);
  } catch (error) {
    if (error instanceof UpdateFailure) throw error;
    throw new UpdateFailure("verification", "Invalid update feed or replay");
  }
  const { feed, checkpoint } = verified;
  if (previous?.sequence !== checkpoint.sequence) {
    try { file.write(checkpoint); }
    catch { throw new UpdateStateError(); }
  }
  const { platform } = target;
  const seed = feed[platform].percentage < 100 ? updateSeed(root) : undefined;
  const state = client.state();
  if (state.effectiveArch !== target.arch) return;
  const admission = admitUpdateV2({
    ...state, feed, now: Date.now(), online: true, platform, currentVersion: target.version,
    floorEnabled: feed[platform].minVersion !== null,
    cohort: seed ? updateCohortV2(feed, platform, seed) : undefined,
    ...(staged ? { staged } : {}),
  });
  if (!admission || (staged && (staged.arch !== target.arch || staged.platform !== platform ||
      staged.size !== admission.item.size))) return;
  return { ...admission.item, ...(admission.blockNewTasks ? { requiredAtStartup: true as const } : {}),
    platform, product: feed.product, notBeforeMs: feed.notBeforeMs, notAfterMs: feed.notAfterMs };
}

export async function stageUpdateV2(
  client: Client, signal: AbortSignal, preflight: (item: UpdateRelease) => Promise<boolean>,
): Promise<{ item: UpdateRelease; file: string; dispose(): Promise<void> } | undefined> {
  const item = await checkUpdateV2(client, signal);
  if (!item || !await preflight(item)) return;
  const ext = item.platform === "darwin" ? ".zip" : ".exe";
  const name = "OpenDesign-" + item.version + "-" + item.platform + "-" + item.arch + ext;
  const url = new URL(item.version + "/" + name, client.source.url);
  return downloadRelease(item, url, client.root, AbortSignal.any([signal, AbortSignal.timeout(600000)]), client.read);
}
