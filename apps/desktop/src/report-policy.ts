import shell from "../package.json" with { type: "json" };
import pins from "./job-trust.json" with { type: "json" };
import { reportSourceFromPins } from "./job-source.js";
import {
  evaluatePolicyCore,
  type PolicyEvaluationInput,
  type PolicySnapshot,
  type PolicyTrustAnchors,
} from "@open-design/desktop-core";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { createHash } from "node:crypto";
import { z } from "zod";
import { parseJobObject } from "./job-json.js";

interface Checkpoint {
  config: number;
  releases: number;
  revoked: boolean;
  configHash?: string | undefined;
  releasesHash?: string | undefined;
}
const checkpoint = z.strictObject({
  checking: z.literal(true).optional(),
  config: z.number().int().nonnegative(),
  releases: z.number().int().nonnegative(),
  revoked: z.boolean(),
  configHash: z.string().length(64).optional(),
  releasesHash: z.string().length(64).optional(),
});
type Pair = Pick<PolicyEvaluationInput, "signedConfig" | "signedReleases" | "takeoverCertificate">;
export interface ReportSource {
  endpoint: string;
  trustAnchors: PolicyTrustAnchors;
  releaseTrustAnchors: PolicyTrustAnchors;
  builtInDefaults: PolicyEvaluationInput["builtInDefaults"];
}
export const bundledReportSource: ReportSource | null = reportSourceFromPins(pins, shell.version);

interface Host {
  now(): number;
  mdm(): PolicyEvaluationInput["mdm"];
  fetch(url: string, options: RequestInit): Promise<Pick<Response, "status" | "redirected" | "url" | "body">>;
  load(): Checkpoint;
  begin(value: Checkpoint): void;
  save(value: Checkpoint): void;
  revoke(): void;
  onResume?(listener: () => void): () => void;
  onChange?(listener: () => void): () => void;
}

export function reportCheckpoint(filePath: string): Pick<Host, "load" | "begin" | "save"> {
  const file = new SafeJsonFile({ filePath, schema: checkpoint, currentReaderVersion: 1, currentWriterVersion: 1 });
  return {
    load() {
      const saved = file.read();
      if (saved && saved.writerVersion !== 1) throw Error("Unknown policy checkpoint");
      if (saved?.data.checking) throw Error("Incomplete policy checkpoint");
      return saved?.data ?? { config: 0, releases: 0, revoked: false };
    },
    begin(value) {
      file.write({ ...value, checking: true });
    },
    save(value) {
      file.write(value);
    },
  };
}

async function readPair(response: Awaited<ReturnType<Host["fetch"]>>, endpoint: string): Promise<Pair> {
  if (response.status !== 200 || response.redirected || response.url !== endpoint || !response.body)
    throw Error("Missing signed policy");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > 1_048_576) throw Error("Policy too large");
      chunks.push(value);
    }
    const pair = parseJobObject(Buffer.concat(chunks).toString("utf8"));
    if (!pair) throw Error("Invalid signed policy");
    return pair as Pair;
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export interface ReportPolicy {
  readonly ready: Promise<void>;
  readonly pending: Promise<void> | undefined;
  current(): PolicySnapshot | null;
  refresh(): Promise<void>;
  dispose(): void;
}

export function watchReportPolicy(source: ReportSource | null, host: Host): ReportPolicy {
  const url = source && URL.parse(source.endpoint);
  if (
    !source ||
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    !source.builtInDefaults.reportDocuments?.length ||
    ![source.trustAnchors, source.releaseTrustAnchors].every(
      (a) => a?.primaryRootPublicKeyPem.trim() && a.recoveryRootPublicKeyPem.trim(),
    )
  ) {
    return { ready: Promise.resolve(), pending: undefined, current: () => null, async refresh() {}, dispose() {} };
  }
  let active: PolicySnapshot | null = null;
  let start = 0,
    end = 0;
  let expiry: NodeJS.Timeout | undefined;
  let request: AbortController | undefined;
  let disposed = false;
  function clear(): void {
    clearTimeout(expiry);
    if (!active) return;
    active = null;
    host.revoke();
  }
  function current(): PolicySnapshot | null {
    const now = host.now();
    if (!(start <= now && now < end)) clear();
    return active;
  }
  let pending: Promise<void> | undefined;
  function refresh(): Promise<void> {
    const check = fetchPair().finally(() => { if (pending === check) pending = undefined; });
    pending = check;
    return check;
  }
  async function fetchPair(): Promise<void> {
    if (disposed || !source || !url) return;
    request?.abort();
    const controller = (request = new AbortController());
    const timeout = setTimeout(() => {
      if (!controller.signal.aborted) {
        controller.abort();
        clear();
      }
    }, 10_000);
    // Fence the old grant before fetching. A failed final write must leave a
    // durable denial, even if no more writes are possible before restart.
    let rollback: Checkpoint | undefined;
    function cancel() {
      if (!rollback) return;
      const value = rollback;
      rollback = undefined;
      try { host.save(value); } catch { clear(); }
    }
    try {
      const previous = host.load();
      host.begin(previous);
      rollback = previous;
      controller.signal.addEventListener("abort", cancel, { once: true });
      const response = await host.fetch(url.href, {
        signal: controller.signal,
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
      });
      if (controller.signal.aborted) return;
      const pair = await readPair(response, url.href);
      if (controller.signal.aborted) return;
      const now = host.now();
      const policy = evaluatePolicyCore({
        builtInDefaults: source.builtInDefaults,
        wallClockMs: now,
        mdm: host.mdm(),
        trustAnchors: {
          ...source.trustAnchors,
          primaryRevokedByTakeover: previous.revoked || source.trustAnchors.primaryRevokedByTakeover === true,
        },
        releaseTrustAnchors: source.releaseTrustAnchors,
        signedConfig: pair.signedConfig,
        signedReleases: pair.signedReleases,
        takeoverCertificate: pair.takeoverCertificate,
        previousConfigSequence: previous.config,
        previousReleasesSequence: previous.releases,
      });
      // Persist even an empty policy or a recovery takeover before granting access.
      const next: Checkpoint = {
        config: policy.configSequence,
        releases: policy.releasesSequence,
        revoked: policy.primaryRootRevoked,
        configHash: previous.config === policy.configSequence ? previous.configHash : undefined,
        releasesHash: previous.releases === policy.releasesSequence ? previous.releasesHash : undefined,
      };
      if (policy.source === "verified-envelopes" && pair.signedConfig && pair.signedReleases) {
        next.configHash = createHash("sha256").update(pair.signedConfig.canonicalJson).digest("hex");
        next.releasesHash = createHash("sha256").update(pair.signedReleases.canonicalJson).digest("hex");
        if (
          (previous.configHash && previous.config === next.config && previous.configHash !== next.configHash) ||
          (previous.releasesHash && previous.releases === next.releases && previous.releasesHash !== next.releasesHash)
        )
          return clear();
      }
      // From this point a withdrawal or takeover may have advanced the
      // floors. Never restore the previous grant if committing fails.
      rollback = undefined;
      host.save(next);
      if (
        !policy.reportDocuments?.length ||
        policy.source !== "verified-envelopes" ||
        !pair.signedConfig ||
        !pair.signedReleases ||
        policy.revokedShellVersions.includes(source.builtInDefaults.defaultShellVersion)
      )
        return clear();
      const windows = [pair.signedConfig.payload, pair.signedReleases.payload];
      start = Math.max(...windows.map((w) => w.notBeforeMs));
      end = Math.min(...windows.map((w) => w.notAfterMs));
      if (!(start <= now && now < end)) return clear();
      if (active?.effectivePolicyDigest !== policy.effectivePolicyDigest) clear();
      clearTimeout(expiry);
      active = policy;
      expiry = setTimeout(clear, end - now);
    } catch {
      if (!controller.signal.aborted) clear();
    } finally {
      controller.signal.removeEventListener("abort", cancel);
      cancel();
      clearTimeout(timeout);
    }
  }
  function invalidate(): void {
    clear();
    void refresh();
  }
  const offResume = host.onResume?.(invalidate);
  const offChange = host.onChange?.(invalidate);
  const poll = setInterval(() => void refresh(), 60_000);
  return {
    ready: refresh(),
    get pending() { return pending; },
    current,
    refresh,
    dispose() {
      disposed = true;
      request?.abort();
      clearInterval(poll);
      offResume?.();
      offChange?.();
      clear();
    },
  };
}
