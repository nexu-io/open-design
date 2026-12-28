import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { agentPaths, CodexSignedOut, CodexUnavailable } from "@open-design/desktop-adapters";
import type { LocalStartInput } from "@open-design/bridge-contract";
import { runCodex } from "./codex-turns.js";
import { LocalEvents } from "./local-events.js";
import type { Cloud, LocalEvent, LocalGrant, Outcome } from "./local-cloud.js";

interface Approval {
  approvalId: string;
  kind: "command" | "file";
  summary: string;
  resolve(allow: boolean): void;
}

export class LocalTurn {
  readonly events: LocalEvents;
  readonly done: Promise<void>;
  private readonly controller = new AbortController();
  private readonly cloud: Cloud;
  private approval: Approval | undefined;
  private lease: NodeJS.Timeout | undefined;
  private stopped = false;
  private threadId: string | undefined;

  constructor(input: LocalStartInput, cloud: Cloud, grant: LocalGrant, push: (event: LocalEvent) => void) {
    this.cloud = cloud;
    this.events = new LocalEvents(grant.turnId, cloud, push, () => this.controller.abort());
    this.done = this.run(input, grant);
  }

  stop(): void {
    this.stopped = true;
    this.controller.abort();
    this.events.expedite();
  }

  pending(): Omit<Approval, "resolve"> | null {
    const item = this.approval;
    return item ? { approvalId: item.approvalId, kind: item.kind, summary: item.summary } : null;
  }

  approve(id: string, allow: boolean): boolean {
    if (this.controller.signal.aborted || !this.approval || this.approval.approvalId !== id) return false;
    this.approval.resolve(allow);
    this.approval = undefined;
    return true;
  }

  private async confirm(kind: Approval["kind"], summary: string): Promise<boolean> {
    if (this.approval || this.controller.signal.aborted) return false;
    const { signal } = this.controller;
    const { resolve, promise } = Promise.withResolvers<boolean>();
    const approvalId = randomUUID();
    this.approval = { approvalId, kind, summary, resolve };
    const deny = () => resolve(false);
    signal.addEventListener("abort", deny, { once: true });
    const timer = setTimeout(deny, 60_000);
    try {
      this.events.add({ type: "approval.requested", kind, summary, approvalId });
      return await promise;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", deny);
      this.approval = undefined;
    }
  }

  private renew(expiry: number): void {
    const { signal } = this.controller;
    if (signal.aborted) return;
    const remaining = expiry - Date.now();
    if (remaining < 1000) return this.controller.abort();
    this.lease = setTimeout(() => {
      const deadline = AbortSignal.timeout(Math.max(1, expiry - Date.now()));
      void this.cloud.renew(AbortSignal.any([signal, deadline])).then(next => this.renew(next), () => this.controller.abort());
    }, Math.min(15000, remaining / 2));
  }

  private async run(input: LocalStartInput, grant: LocalGrant): Promise<void> {
    let status: Outcome = "failed", error = "Local Codex failed";
    const { signal } = this.controller;
    this.renew(grant.mcp.expiresAt);
    try {
      const tools = await this.cloud.list(signal);
      signal.throwIfAborted();
      const instructions = [grant.instructions, JSON.stringify(grant.skills), JSON.stringify(grant.context)].filter(Boolean).join("\n");
      await runCodex(dirname(agentPaths().codex), signal, {
        prompt: input.prompt + (input.attachments?.length ? "\n" + JSON.stringify(input.attachments) : ""),
        model: input.model, reasoning: input.reasoning, instructions, tools,
      }, {
        event: event => {
          if (event.type === "thread.started") this.threadId = String(event.threadId);
          this.events.add(event);
        },
        tool: (name, args) => this.cloud.call(name, args, signal),
        confirm: (kind, summary) => this.confirm(kind, summary),
      });
      status = "completed";
    } catch (reason) {
      if (reason instanceof CodexSignedOut) error = "CODEX_SIGNED_OUT";
      if (reason instanceof CodexUnavailable) error = "CODEX_NOT_INSTALLED";
    } finally {
      clearTimeout(this.lease);
      this.controller.abort();
      if (this.stopped) status = "stopped";
      try {
        this.events.add(status === "completed" ? { type: "turn.completed" } :
          { type: "turn.failed", error: this.stopped ? "Stopped" : error });
      } catch { status = "failed"; }
      const saved = await this.events.close(this.stopped ? 350 : 8000);
      if (!saved && status === "completed") status = "failed";
      if (this.stopped && !saved) status = "stopped";
      const budget = this.stopped ? 700 : 1800;
      try { await this.cloud.finish(status, this.threadId, AbortSignal.timeout(budget)); }
      catch { await this.cloud.finish(status, this.threadId, AbortSignal.timeout(budget)); }
    }
  }
}
