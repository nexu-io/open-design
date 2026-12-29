import { frameDetails } from "./frames.js";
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
  hourlyLimit?: 10;
  discardOffline?: true;
  codeFrames?: true;
}

function tags(version: string, channel: string, platform: string) {
  return { product_domain: "design", surface: "desktop", version, channel, platform };
}

function outcomeLog({ id, session, at, kind, targetVersion }: Packet, channel: string): string {
  const launch = kind === "success" || kind === "failure";
  const update = kind.startsWith("download-") || kind.startsWith("upgrade-");
  const string = (value: string) => ({ type: "string", value });
  const item = {
    timestamp: at / 1000, trace_id: session.sid.replaceAll("-", ""), level: "info",
    body: update ? (kind.startsWith("download-") ? "desktop_download_finished" : "desktop_upgrade_finished") :
      launch ? "desktop_launch_finished" : "desktop_session_ended",
    attributes: {
      event_id: string(id), session_id: string(session.sid), outcome: string(update ? kind.split("-")[1]! : kind),
      ...(targetVersion && { target_version: string(targetVersion) }),
      started_at: string(new Date(session.started).toISOString()),
      ...Object.fromEntries(Object.entries(tags(session.version, channel, session.platform)).map(([k, v]) => [k, string(v)])),
      arch: string(session.arch), release_channel: string(channel),
      current_version: string(session.version), ...(launch ? { launch_type: string("cold") } : {}),
    },
  };
  return [ { type: "log", item_count: 1, content_type: "application/vnd.sentry.items.log+json" },
    { version: 2, ingest_settings: { infer_ip: "never" }, items: [item] } ].map(summaryJson).join("\n") + "\n";
}

export function envelope(packet: Packet, channel = "beta"): string {
  const { id, session, at, kind } = packet;
  if (kind === "success" || kind === "failure" || kind.includes("-")) return "{}\n" + outcomeLog(packet, channel);
  const event_id = id.replaceAll("-", "");
  const timestamp = new Date(at).toISOString();
  const labels = tags(session.version, channel, session.platform);
  const attrs = { release: (session.platform === "win32" ? "od-win@" : "od-mac@") + session.version, environment: channel + "-" + session.chip };
  const init = kind === "init";
  const event = kind.includes(".");
  const body = event ? {
    // Disabling IP inference alone still lets Sentry fill in the city and country.
    // A fixed region prevents that lookup from populating the event with a real location.
    sdk: { name: "opendesign.desktop", version: "1", settings: { infer_ip: "never" } },
    user: { geo: { region: "withheld" } },
    ...frameDetails(kind, packet.frames), event_id, timestamp, ...attrs, dist: session.arch, platform: "javascript",
    tags: labels, fingerprint: ["desktop", session.version, kind], message: kind, level: kind.startsWith("main.") ? "fatal" : "error",
  } : {
    sid: session.sid, init, started: new Date(session.started).toISOString(), timestamp,
    status: init ? "ok" : kind, errors: session.errors, attrs: { ...attrs, ...labels }, seq: init ? 0 : 1,
  };
  const payload = [event ? { event_id } : {}, { type: event ? "event" : "session" }, body].map(summaryJson).join("\n") + "\n";
  return init || event ? payload : payload + outcomeLog(packet, channel);
}

export function sendEnvelope(destination: Destination & { channel?: string }, packet: Packet, signal: AbortSignal):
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
      const retryAfterMs = Math.min(8_640_000_000_000_000 - Date.now(), Math.ceil(Math.max(0, ms || 0, ...limits)));
      resolve({ status: response.statusCode ?? 0, retryAfterMs });
      response.destroy();
    });
    req.once("error", () => resolve({ status: 0, retryAfterMs: 0 }));
    const timer = setTimeout(() => req.destroy(), 3000).unref();
    req.once("close", () => {
      clearTimeout(timer);
      resolve({ status: 0, retryAfterMs: 0 });
    });
    req.end(envelope(packet, destination.channel));
  });
}
