import { request } from "node:https";
import type { Packet } from "./journal.js";
import { summaryJson } from "./summary.js";

export interface Destination {
  product: string;
  channel: "test" | "beta";
  purpose: "stability-v2";
  host: string;
  project: string;
  publicKey: string;
}

export function envelope({ id, session, at, kind }: Packet): string {
  const event_id = id.replaceAll("-", "");
  const timestamp = new Date(at).toISOString();
  const attrs = { release: "od-mac@" + session.version, environment: "beta-" + session.chip };
  const init = kind === "init";
  const event = kind.includes(".");
  const body = event ? {
    event_id, timestamp, ...attrs, dist: session.arch, platform: "javascript",
    message: kind, level: kind.startsWith("main.") ? "fatal" : "error",
  } : {
    sid: session.sid, init, started: new Date(session.started).toISOString(), timestamp,
    status: init ? "ok" : kind, errors: session.errors, attrs, seq: init ? 0 : 1,
  };
  return [event ? { event_id } : {}, { type: event ? "event" : "session" }, body].map(summaryJson).join("\n") + "\n";
}

export function sendEnvelope(destination: Destination, packet: Packet, signal: AbortSignal):
Promise<{ status: number; retryAfterMs: number }> {
  return new Promise(resolve => {
    const req = request({
      hostname: destination.host, method: "POST", path: `/api/${destination.project}/envelope/`,
      agent: false, signal, headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": "Sentry sentry_version=7, sentry_key=" + destination.publicKey,
      },
    }, response => {
      const retry = response.headers["retry-after"];
      const ms = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry ?? "") - Date.now();
      const limits = String(response.headers["x-sentry-rate-limits"] ?? "").split(",")
        .map(entry => Number(entry.split(":")[0]) * 1000).filter(n => n > 0);
      const retryAfterMs = Math.min(86_400_000, Math.ceil(Math.max(0, ms || 0, ...limits)));
      resolve({ status: response.statusCode ?? 0, retryAfterMs });
      response.destroy();
    });
    req.once("error", () => resolve({ status: 0, retryAfterMs: 0 }));
    const timer = setTimeout(() => req.destroy(), 3000).unref();
    req.once("close", () => {
      clearTimeout(timer);
      resolve({ status: 0, retryAfterMs: 0 });
    });
    req.end(envelope(packet));
  });
}
