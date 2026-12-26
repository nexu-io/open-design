import { createHash, createPrivateKey, createPublicKey } from "node:crypto";
import { parseUpdateFeedV2, signPolicyEnvelope, verifySignedEnvelope, type UpdateFeedV2 } from "@open-design/desktop-core";
import { z } from "zod";
import { UpdateFailure } from "./failure.js";

const envelope = z.strictObject({
  keyId: z.literal("primary"), payload: z.unknown(), canonicalJson: z.string(), signatureBase64: z.string(),
});
const checkpoint = z.strictObject({
  product: z.literal("opendesign-next-test"), channel: z.enum(["test", "beta"]),
  sequence: z.int().positive(), digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export interface UpdateCheckpointV2 {
  product: UpdateFeedV2["product"];
  channel: UpdateFeedV2["channel"];
  sequence: number;
  digest: string;
}

export function signUpdateFeedV2(input: unknown, pem: string): Buffer {
  if (createPrivateKey(pem).asymmetricKeyType !== "ed25519") throw Error("Invalid signing key");
  const bytes = Buffer.from(JSON.stringify(signPolicyEnvelope(parseUpdateFeedV2(input), pem, "primary", "generic")));
  if (bytes.length > 16384) throw Error("Oversized feed");
  return bytes;
}

// null means a confirmed first read. Corrupt or inaccessible state must never be treated as absent.
export function verifyUpdateFeedV2(bytes: Uint8Array, publicKeyPem: string, channel: UpdateFeedV2["channel"],
  now: number, previous: UpdateCheckpointV2 | null): { feed: UpdateFeedV2; checkpoint: UpdateCheckpointV2 } {
  if (bytes.byteLength > 16384) throw Error("Oversized feed");
  const signed = envelope.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (!publicKeyPem.startsWith("-----BEGIN PUBLIC KEY-----") ||
      createPublicKey(publicKeyPem).asymmetricKeyType !== "ed25519" ||
      !verifySignedEnvelope(signed, publicKeyPem, "generic")) throw Error("Invalid feed signature");
  const feed = parseUpdateFeedV2(signed.payload);
  if (feed.channel !== channel || !Number.isSafeInteger(now)) throw Error("Wrong channel or invalid clock");
  if (now < feed.notBeforeMs || now >= feed.notAfterMs) throw new UpdateFailure("date", "Future or stale feed");
  const digest = createHash("sha256").update(signed.canonicalJson).digest("hex");
  const { product, sequence } = feed;
  if (previous !== null) {
    const last = checkpoint.parse(previous);
    if (last.channel !== channel || sequence < last.sequence ||
        (sequence === last.sequence && digest !== last.digest)) throw Error("Feed replay");
  }
  return { feed, checkpoint: { product, channel, sequence, digest } };
}
