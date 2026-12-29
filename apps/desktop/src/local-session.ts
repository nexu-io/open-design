import type { Session } from "electron";
import { STUDIO_ORIGIN } from "@open-design/bridge-contract";
import { workspace } from "./desktop-jobs.js";
import { forgetLocal } from "./local-agent.js";
import type { DesktopShellRuntime } from "./main.js";
import { studio } from "./project-route.js";

export interface StudioIdentity {
  workspace: string;
  revoked: AbortSignal;
  check(signal: AbortSignal): Promise<void>;
  revoke(): void;
}

interface Partition {
  readonly revoked: AbortSignal;
  identify(page: string, account: string, signal: AbortSignal): Promise<StudioIdentity>;
}
const partitions = new WeakMap<Session, Partition>();

// A turn can outlive its document. Keep one revocation boundary per Chromium
// partition, including while no editor is attached or discovery is disabled.
export function studioIdentity(runtime: DesktopShellRuntime, profile: Session): Partition {
  const existing = partitions.get(profile);
  if (existing) return existing;
  let generation = new AbortController();
  let owner: string | undefined, activeWorkspace: string | undefined;
  function invalidate() {
    const previous = generation;
    generation = new AbortController();
    activeWorkspace = undefined;
    previous.abort();
  }
  function changed(_: unknown, cookie: Electron.Cookie, cause: string, removed: boolean) {
    if (cookie.name !== "om_session") return;
    invalidate();
    if (owner && removed && cause === "explicit") {
      void forgetLocal(runtime, owner).catch(() => console.warn("Local account cleanup deferred"));
      owner = undefined;
    }
  }
  profile.cookies.on("changed", changed);
  const urls = [STUDIO_ORIGIN + "/", studio].flatMap(base =>
    ["auth/logout", "api/account/workspaces/switch", "motion-api/account/workspaces/switch"].map(path => base + path + "*"));
  // Stop before Studio sends the identity mutation, even if the old session
  // would still authorize a tool call. Never modify the Studio request.
  profile.webRequest.onBeforeRequest({ urls }, (details, done) => {
    if (details.method === "POST") invalidate();
    done({});
  });
  runtime.appScope.addCleanup(() => {
    partitions.delete(profile);
    profile.cookies.off("changed", changed);
    profile.webRequest.onBeforeRequest(null);
    invalidate();
  });
  async function read(page: string, account: string, signal: AbortSignal) {
    signal.throwIfAborted();
    try {
      const id = await workspace(profile, page, account, signal);
      signal.throwIfAborted();
      if (!id) throw Error("Studio session unavailable");
      return id;
    } catch (error) {
      if (!signal.aborted) invalidate();
      throw error;
    }
  }
  async function identify(page: string, account: string, signal: AbortSignal): Promise<StudioIdentity> {
    const id = await read(page, account, signal);
    signal.throwIfAborted();
    if (activeWorkspace && (activeWorkspace !== id || account !== owner)) invalidate();
    owner = account;
    activeWorkspace = id;
    const revoked = generation.signal;
    function revoke() { if (!revoked.aborted) invalidate(); }
    return {
      workspace: id, revoked, revoke,
      async check(until) {
        const live = await read(page, account, until);
        until.throwIfAborted();
        if (live !== id) revoke();
        revoked.throwIfAborted();
      },
    };
  }
  const partition = { get revoked() { return generation.signal; }, identify };
  partitions.set(profile, partition);
  return partition;
}
