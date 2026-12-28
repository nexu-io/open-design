import type { LocalEngine, LocalRuntimeMode, LocalStartInput } from "@open-design/bridge-contract";

export interface DriverProbe {
  installed: boolean;
  version: string | null;
  compatible: boolean;
  auth: "in" | "out" | "unknown";
  models: string[];
}
export interface DriverMcp {
  tools: { name: string; description: string; inputSchema: Record<string, unknown> }[];
  call(name: string, args: object): Promise<{ success: boolean; contentItems: object[] }>;
}
export type DriverEvent = Record<string, string | boolean> & { type: string };
export interface DriverInput {
  cwd: string;
  prompt: string;
  model?: string | undefined;
  reasoning?: string | undefined;
  permissionMode: LocalRuntimeMode;
  instructions: string;
  skills: unknown;
  mcp: DriverMcp;
  resume?: string | undefined;
  attachments?: LocalStartInput["attachments"];
  // Synchronous, ordered stream. thread.started carries the private resume
  // ID to the host. The host removes it before publishing the event.
  event(value: DriverEvent): void;
}
export interface LocalRun {
  // Resolve on success, reject on failure. The host emits the terminal event.
  done: Promise<void>;
  stop(): void;
  respond(approvalId: string, allow: boolean): boolean;
}
export interface LocalAgentDriver {
  id: LocalEngine;
  probe(signal?: AbortSignal): Promise<DriverProbe>;
  start(input: DriverInput, signal: AbortSignal): LocalRun;
}

type FailureCode = "SIGNED_OUT" | "NOT_INSTALLED" | "INCOMPATIBLE" | "MODEL_UNAVAILABLE" | "INTERACTION_REQUIRED" | "NOT_ALLOWED" | "QUOTA_EXCEEDED" | "NETWORK_UNAVAILABLE";
export class DriverFailure extends Error {
  readonly code: FailureCode;
  readonly resetsAt: number | undefined;
  constructor(code: FailureCode, resetsAt?: number) {
    super(code);
    this.code = code;
    this.resetsAt = resetsAt;
  }
}
