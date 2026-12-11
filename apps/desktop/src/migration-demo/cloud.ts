import { randomBytes } from "node:crypto";
import { reasonLabels, type Reason } from "./preflight.js";
import { hash, origin, selectedBytes, type Consent, type Paths, type ProjectManifest } from "./fixture.js";

interface Status {
  state: string;
  userId?: string;
  workspaceId?: string;
  projects: { sourceProjectId: string; title: string; state: string; projectId?: string }[];
}

export interface ReadyReceipt {
  jobId: string;
  state: "ready";
  userId: string;
  workspaceId: string;
  projects: { sourceProjectId: string; projectId: string }[];
}

export const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function awaitCondition<T>(read: () => Promise<T | undefined>, timeoutMs: number): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const result = await read();
    if (result !== undefined) return result;
    await pause(500);
  }
  throw new Error("Timed out waiting for migration readiness");
}

export class CloudJob {
  readonly #verifier = randomBytes(32).toString("base64url");
  readonly #base: string;
  constructor(readonly consent: Consent, readonly installationId: string, readonly cloudOrigin = origin) {
    this.#base = cloudOrigin + "/motion-api/migration-demo/" + consent.jobId;
  }

  async #request<T>(path: string, body: object | Buffer, ticket?: string): Promise<T> {
    const response = await fetch(path === "begin" ? this.cloudOrigin + "/motion-api/migration-demo/begin" : this.#base + "/" + path, {
      method: ticket ? "PUT" : "POST",
      headers: ticket ? { Authorization: "Bearer " + ticket, "Content-Type": "application/zip" } : { "Content-Type": "application/json" },
      body: ticket ? new Uint8Array(body as Buffer) : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(ticket ? 120_000 : 10_000),
    });
    // Never log response bodies, headers, ticket or verifier.
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      const details = body && typeof body === "object" ? (body as { details?: { outcome?: unknown; reason?: unknown } }).details : undefined;
      if (details?.outcome === "stay_on_old" && typeof details.reason === "string" && Object.hasOwn(reasonLabels, details.reason)) {
        throw new Error("Keep using the old client: " + (details.reason as Reason));
      }
      throw new Error("Local migration service request failed (" + response.status + ")");
    }
    return await response.json() as T;
  }

  async begin() {
    await this.#request("begin", {
      jobId: this.consent.jobId,
      sourceInstallation: this.installationId,
      pairingChallenge: hash("sha256", this.#verifier),
      manifestHash: this.consent.manifestHash,
      projects: this.consent.projects,
    });
  }

  status() { return this.#request<Status>("status", { verifier: this.#verifier }); }
  cancel() { return this.#request("cancel", { verifier: this.#verifier }); }

  async authorized(check: () => void = () => undefined): Promise<Status> {
    return awaitCondition(async () => {
      check();
      const status = await this.status();
      if (["canceled", "failed", "revoked"].includes(status.state)) throw new Error("Cloud authorization canceled");
      if (!status.userId || !status.workspaceId) return undefined;
      this.checkScope(status);
      return status;
    }, 180_000);
  }

  checkScope(status: Status, identity?: Status) {
    if (!status.userId || !status.workspaceId ||
        (identity && (status.userId !== identity.userId || status.workspaceId !== identity.workspaceId))) throw new Error("Cloud account mismatch");
    const projects = status.projects;
    if (!Array.isArray(projects) || projects.length !== this.consent.projects.length ||
        !this.consent.projects.every(p => projects.filter(x => x.sourceProjectId === p.sourceProjectId && x.title === p.title).length === 1)) {
      throw new Error("Cloud project scope mismatch");
    }
  }

  async upload(paths: Paths, project: ProjectManifest, identity: Status) {
    const bytes = selectedBytes(paths, project);
    this.checkScope(await this.status(), identity);
    const ticket = await this.#request<{ ticket?: string; projectId?: string; state?: string }>("ticket", {
      verifier: this.#verifier, sourceProjectId: project.sourceProjectId,
    });
    if (ticket.state === "imported" && ticket.projectId) return;
    if (!ticket.ticket) throw new Error("No scoped upload ticket");
    const result = await this.#request<{ state: string; projectId?: string }>("upload/" + encodeURIComponent(project.sourceProjectId), bytes, ticket.ticket);
    if (result.state !== "imported" || !result.projectId) throw new Error("Import not confirmed");
  }

  async finalize(identity: Status): Promise<ReadyReceipt> {
    const status = await this.#request<Status>("finalize", { verifier: this.#verifier });
    this.checkScope(status, identity);
    if (status.state !== "ready" || !status.projects.every(p => p.state === "imported" && p.projectId)) throw new Error("Cloud import incomplete");
    return {
      jobId: this.consent.jobId, state: "ready", userId: status.userId!, workspaceId: status.workspaceId!,
      projects: status.projects.map(p => ({ sourceProjectId: p.sourceProjectId, projectId: p.projectId! })),
    };
  }
}

export function receiptMatches(actual: ReadyReceipt, expected: ReadyReceipt): boolean {
  return actual.jobId === expected.jobId && actual.state === "ready" &&
    actual.userId === expected.userId && actual.workspaceId === expected.workspaceId &&
    Array.isArray(actual.projects) && actual.projects.length === expected.projects.length &&
    expected.projects.every(p => actual.projects.filter(x => x.sourceProjectId === p.sourceProjectId && x.projectId === p.projectId).length === 1);
}
