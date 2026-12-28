import jobsCopy from "./job-copy.json" with { type: "json" };
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createCanonicalError, defineCapability, JOB_REPORT_DOCUMENTS, JobReportSchema, type JobReport } from "@open-design/bridge-contract";
import {
  consumeAuthorizedCall,
  type AuthorizedCall,
  type PolicyAdmissionInput,
  type RawInvocationEnvelope,
} from "@open-design/desktop-core";
import { CapabilityDenied, CapabilityIpcTransport, type InvokeResponse } from "./ipc-transport.js";

interface Identity {
  accountId: string;
  workspaceId: string;
  hydrationId: number;
  partition: string;
}
interface View extends Identity {
  phase: RawInvocationEnvelope["sessionPhase"];
  mainFrame: object;
  sender: object;
  url: string;
  documentUrl?: string | undefined;
  studio: boolean;
  safeMode: boolean;
  quitting: boolean;
  isolated: boolean;
}
export interface ResponseEvidence {
  requestId: string;
  sender: object;
  frame: object;
  partition: string;
  url: string;
  status: number;
  mainDocument: boolean;
  fromCache: boolean;
  serviceWorkerControlled: boolean;
  trustedNetwork: boolean;
  headers: readonly [string, string][];
}
interface ReportWindow {
  view(): View | null;
  rechecking?(): Promise<void> | undefined;
  focused(): boolean;
  verifyIdentity(): Promise<boolean>;
  focusOriginal(jobId: string): void;
  progress(samples: readonly (number | undefined)[]): void;
  notify(title: string, click: () => void): () => void;
  onInvalidate(clear: () => void): () => void;
}
interface Host {
  policy(): PolicyAdmissionInput | null;
  now(): number;
  enabled(): boolean;
  chinese(): boolean;
  // Only a trusted host-side snapshot can corroborate a terminal report.
  confirmed(identity: Identity, report: JobReport): boolean | Promise<boolean>;
  track?(identity: Identity, jobId: string): void;
  forget?(identity: Identity, jobId: string): void;
  resumed?(): Promise<void> | undefined;
  // Routine polling may outlast the report ACK deadline. Only a click
  // needs to wait for it while the current signed grant is still valid.
  polling?(): Promise<void> | undefined;
}
export interface DocumentPort {
  valid(destination?: string): boolean;
  readonly generation: string;
  invoke(sender: object, frame: object, generation: string, input: unknown): Promise<InvokeResponse>;
}
interface WindowRegistration {
  begin(requestId: string): (response: ResponseEvidence) => DocumentPort | null;
  dispose(): void;
}
interface Entry {
  seq: number;
  terminal: boolean | "pending";
  sample?: Sample | undefined;
  times: number[];
  owners: Set<object>;
}
interface Sample {
  jobId: string;
  expires: number;
  progress: number | undefined;
}

function eligible(view: View | null): view is View {
  return (
    !!view &&
    view.studio === true &&
    view.isolated === true &&
    view.phase === "Active" &&
    view.safeMode === false &&
    view.quitting === false &&
    !!view.accountId &&
    !!view.workspaceId &&
    !!view.partition &&
    Number.isSafeInteger(view.hydrationId)
  );
}
function snapshot(win: ReportWindow): View | null {
  const view = win.view();
  return view ? { ...view } : null;
}
function matches(a: View, b: View): boolean {
  return (
    a.sender === b.sender &&
    a.partition === b.partition &&
    a.accountId === b.accountId &&
    a.workspaceId === b.workspaceId &&
    a.hydrationId === b.hydrationId
  );
}
function proven(r: ResponseEvidence, view: View, requestId: string): boolean {
  const values = (name: string) => r.headers.filter(([key]) => key.toLowerCase() === name);
  const marker = values("x-od-desktop-privilege"),
    type = values("content-type");
  return (
    !!requestId &&
    requestId === r.requestId &&
    r.sender === view.sender &&
    r.frame === view.mainFrame &&
    r.partition === view.partition &&
    r.url === (view.documentUrl ?? view.url) &&
    URL.parse(r.url)?.origin === URL.parse(view.url)?.origin &&
    r.status === 200 &&
    r.mainDocument === true &&
    r.fromCache === false &&
    r.serviceWorkerControlled === false &&
    r.trustedNetwork === true &&
    marker.length === 1 &&
    marker[0]?.[1] === "studio-v1" &&
    type.length === 1 &&
    type[0]?.[1].split(";")[0]?.trim().toLowerCase() === "text/html"
  );
}
function forbidden(): InvokeResponse {
  return { ok: false, error: createCanonicalError("FORBIDDEN", "inc_" + randomUUID().replaceAll("-", "")) };
}

// One instance per application. Only host code can register a Studio window.
// Only in-document moves within the same signed scene can reuse the port.
// A new document always needs fresh network evidence.
export class JobReports {
  private readonly host: Host;
  private readonly records = new Map<string, Entry>();
  private readonly windows = new Map<ReportWindow, () => void>();
  private readonly redraw = new Set<(key: string, confirming?: object) => void>();
  private budget: number[] = [];

  constructor(host: Host) {
    this.host = host;
  }

  revoke(): void {
    for (const clear of this.windows.values()) clear();
  }

  register(win: ReportWindow): WindowRegistration {
    if (this.windows.has(win)) throw Error("Duplicate Studio window");
    const host = this.host;
    let epoch = 0,
      disposed = false;
    let drop: (() => void) | undefined;
    const last = new Map<string, number>();
    const clear = (): void => {
      epoch++;
      const cleanup = drop;
      drop = undefined;
      cleanup?.();
    };
    this.windows.set(win, clear);
    const off = win.onInvalidate(clear);
    return {
      dispose: () => {
        if (disposed) return;
        disposed = true;
        clear();
        off();
        this.windows.delete(win);
      },
      begin: (requestId) => {
        clear();
        const ticket = epoch,
          initial = snapshot(win),
          initialPolicy = host.policy()?.effectivePolicyDigest;
        let consumed = false;
        return (response) => {
          if (consumed || disposed || ticket !== epoch) return null;
          consumed = true;
          const view = snapshot(win),
            policy = host.policy();
          if (
            ticket !== epoch ||
            !eligible(initial) ||
            !eligible(view) ||
            !matches(initial, view) ||
            !proven(response, view, requestId) ||
            policy?.source !== "verified-envelopes" ||
            policy.effectivePolicyDigest !== initialPolicy ||
            !policy.reportDocuments?.includes(view.url)
          )
            return null;
          const url = URL.parse(view.url);
          if (!url || !JOB_REPORT_DOCUMENTS.includes(view.url)) return null;
          const generation = randomUUID(),
            digest = policy.effectivePolicyDigest;
          const owner = {},
            keys = new Set<string>(),
            samples = new Map<string, Sample>();
          const notices = new Set<() => void>();
          const identity: Identity = {
            accountId: view.accountId,
            workspaceId: view.workspaceId,
            hydrationId: view.hydrationId,
            partition: view.partition,
          };
          // The exact built-in and signed lists constrain both ends. Only the
          // last segment (scene) may be shared across Studio's route aliases.
          const scene = url.pathname.slice(url.pathname.lastIndexOf("/"));
          const allowed = policy.reportDocuments.filter(location =>
            JOB_REPORT_DOCUMENTS.includes(location) && location.startsWith(url.origin + "/") &&
            location.endsWith(scene));
          const currentUrl = (destination?: string): URL | null => {
            if (ticket !== epoch || disposed) return null;
            const live = win.view(),
              current = host.policy();
            if (
              ticket === epoch &&
              eligible(live) &&
              matches(view, live) &&
              allowed.includes(live.url) &&
              (destination === undefined || allowed.includes(destination)) &&
              live.documentUrl === view.documentUrl &&
              live.mainFrame === view.mainFrame &&
              current?.source === "verified-envelopes" &&
              current.effectivePolicyDigest === digest &&
              current.reportDocuments?.includes(live.url)
            )
              return new URL(live.url);
            if (ticket === epoch) clear();
            return null;
          };
          const valid = (destination?: string): boolean => currentUrl(destination) !== null;
          let timer: NodeJS.Timeout | undefined;
          const draw = (): void => {
            if (!valid()) return;
            clearTimeout(timer);
            const now = host.now();
            let next = Infinity;
            for (const [key, sample] of samples) {
              if (sample.expires <= now) {
                samples.delete(key);
                host.forget?.(identity, sample.jobId);
              } else next = Math.min(next, sample.expires);
            }
            if (samples.size) timer = setTimeout(draw, next - now);
            win.progress(Array.from(samples.values(), (s) => s.progress));
          };
          const refresh = (key: string, confirming?: object): void => {
            const previous = samples.get(key);
            if (!previous) return;
            const sample = this.records.get(key)?.sample;
            if (sample && previous.expires > host.now()) samples.set(key, sample);
            else {
              samples.delete(key);
              if (owner !== confirming) host.forget?.(identity, previous.jobId);
            }
            draw();
          };
          this.redraw.add(refresh);
          drop = () => {
            clearTimeout(timer);
            this.redraw.delete(refresh);
            for (const key of keys) {
              const record = this.records.get(key);
              record?.owners.delete(owner);
              if (!record?.owners.size) this.records.delete(key);
            }
            keys.clear();
            samples.clear();
            for (const close of notices) {
              try {
                close();
              } catch {
                /* Already dismissed. */
              }
            }
            notices.clear();
            win.progress([]);
          };
          const notify = async (input: JobReport): Promise<void> => {
            if (!host.enabled() || win.focused() || await host.confirmed(identity, input) !== true) return;
            const pending = win.rechecking?.();
            if (pending) await pending;
            // Another window can switch the shared session without navigating
            // this one. Resolve the live identity after the result is proven.
            if (!valid() || win.rechecking?.() || await win.verifyIdentity() !== true) return;
            const now = host.now();
            this.budget = this.budget.filter((t) => t > now - 60_000);
            if (
              this.budget.length >= 3 ||
              now - (last.get(input.state) ?? -Infinity) < 5000 ||
              win.rechecking?.() || !valid() || !host.enabled() || win.focused()
            )
              return;
            const success = input.state === "SUCCEEDED";
            const copy = jobsCopy[host.chinese() ? "zh" : "en"];
            const title = success ? copy.complete : copy.failed;
            this.budget.push(now);
            last.set(input.state, now);
            const oldest = notices.values().next().value;
            if (oldest && notices.size >= 3) {
              notices.delete(oldest);
              oldest();
            }
            const close: () => void = win.notify(title, () => {
              if (!notices.delete(close)) return;
              // Opt-out stops future notices. An existing click is a user
              // action, still bound to this exact document and signed grant.
              const focus = async () => {
                for (;;) {
                  const pending = host.resumed?.() ?? host.polling?.() ?? win.rechecking?.();
                  if (pending) {
                    await pending;
                    if (!valid()) return;
                    continue;
                  }
                  if (!valid() || !await win.verifyIdentity()) return;
                  if (host.resumed?.() || host.polling?.() || win.rechecking?.()) continue;
                  if (valid()) win.focusOriginal(input.jobId);
                  return;
                }
              };
              void focus().catch(() => console.warn("Desktop task return unavailable."));
            });
            notices.add(close);
          };
          const accept = (input: JobReport): void => {
            if (!valid()) throw new CapabilityDenied("FORBIDDEN");
            const key = JSON.stringify([view.accountId, view.workspaceId, input.jobId]);
            const now = host.now();
            const entry: Entry = this.records.get(key) ?? {
              seq: -1,
              terminal: false,
              times: [],
              owners: new Set<object>(),
            };
            if (!keys.has(key) && keys.size >= 512) throw new CapabilityDenied("QUOTA_EXCEEDED", "jobs.capacity");
            if (entry.terminal || input.seq <= entry.seq) throw new CapabilityDenied("FORBIDDEN");
            const terminal = ["SUCCEEDED", "FAILED", "CANCELLED"].includes(input.state);
            const active = !terminal && input.state !== "INTERRUPTED_RETRYABLE";
            entry.times = entry.times.filter((t) => t > now - 1000);
            if (!terminal && entry.times.length >= 2) throw new CapabilityDenied("QUOTA_EXCEEDED");
            // The timer may still be queued after a suspend. Expired evidence
            // cannot carry over to a new heartbeat or confirm a late terminal.
            if ((samples.get(key)?.expires ?? Infinity) <= now || (active && !samples.has(key) && samples.size >= 16)) {
              draw();
              if (!valid()) throw new CapabilityDenied("FORBIDDEN");
              if (active && samples.size >= 16) throw new CapabilityDenied("QUOTA_EXCEEDED", "jobs.capacity");
            }
            entry.times.push(now);
            entry.seq = input.seq;
            const confirm = terminal && input.state !== "CANCELLED" && samples.has(key);
            entry.terminal = confirm ? "pending" : terminal;
            entry.owners.add(owner);
            keys.add(key);
            this.records.set(key, entry);
            if (active) {
              host.track?.(identity, input.jobId);
              entry.sample = { jobId: input.jobId, expires: now + 90_000, progress: input.progress };
              samples.set(key, entry.sample);
            } else entry.sample = undefined;
            for (const refresh of this.redraw) refresh(key, confirm ? owner : undefined);
            // Reject terminal replays, but acknowledge receipt without holding
            // the report channel open while a late poll confirms this job.
            if (confirm && valid()) void notify(input).catch(() => {
              console.warn("Desktop task notification unavailable.");
            }).finally(() => {
              entry.terminal = true;
              if (ticket === epoch) host.forget?.(identity, input.jobId);
            });
          };
          const transport = new CapabilityIpcTransport();
          transport.register(
            defineCapability<JobReport, null, AuthorizedCall<JobReport>>(
              {
                name: "jobs.v1.report",
                allowedRoles: ["studio-main"],
                rateLimitClass: "standard",
                inputSchema: JobReportSchema,
                outputSchema: z.null(),
                async handle(call) {
                  accept(call.input);
                  return null;
                },
              },
              consumeAuthorizedCall,
            ),
          );
          return {
            generation,
            valid,
            async invoke(sender, frame, token, rawInput) {
              const pending = host.resumed?.();
              if (pending) await pending;
              const handoff = win.rechecking?.();
              if (handoff) await handoff;
              const location = currentUrl();
              if (host.resumed?.() || win.rechecking?.() || !location ||
                  token !== generation || sender !== view.sender || frame !== view.mainFrame)
                return forbidden();
              return transport.dispatch(
                "jobs.v1.report",
                {
                  caller: { kind: "web-frame", viewRole: "studio-main", frameToken: generation, docGeneration: ticket },
                  origin: location.origin,
                  pathname: location.pathname,
                  edgePrivilegeHeader: "studio-v1",
                  accountId: view.accountId,
                  workspaceId: view.workspaceId,
                  isPrivilegedView: true,
                  isMainFrame: true,
                  safeMode: false,
                  sessionPhase: "Active",
                  rawInput,
                  monotonicNowMs: host.now(),
                },
                policy,
              );
            },
          };
        };
      },
    };
  }
}
