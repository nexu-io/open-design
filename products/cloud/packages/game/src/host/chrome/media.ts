import repository from "./repository.json" with { type: "json" };
import { useEffect, useRef, useState } from "react";
import { getGameHost } from "../binding.ts";
import type { BoundGameHost } from "../types.ts";

export const OPENDESIGN_GITHUB_REPOSITORY = `https://github.com/${repository.slug}`;
export const STARS_REFRESH_MS = 5 * 60 * 1000;
type StarsEntry = { until: number; value: Promise<number>; count?: number };
const stars = new WeakMap<BoundGameHost, StarsEntry>();

export function peekRepositoryStars() {
  return stars.get(getGameHost())?.count ?? null;
}

export function readRepositoryStars() {
  const host = getGameHost();
  const cached = stars.get(host);
  if (cached && cached.until > Date.now()) return cached.value;
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 5000);
  const signal = AbortSignal.any([host.signal, timeout.signal]);
  const cancelTimeout = () => clearTimeout(timer);
  host.signal.addEventListener("abort", cancelTimeout, { once: true });
  const value = host.api.request(`https://api.github.com/repos/${repository.slug}`, {
    credentials: "omit", signal, headers: { Accept: "application/vnd.github+json" },
  }).then(async (response) => {
    if (!response.ok) throw new Error("GitHub unavailable");
    const count = (await response.json()).stargazers_count;
    signal.throwIfAborted();
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid star count");
    entry.until = Date.now() + STARS_REFRESH_MS;
    entry.count = count;
    return count as number;
  }).catch(() => {
    if (host.signal.aborted) stars.delete(host);
    else entry.until = Date.now() + 60_000;
    return cached?.value ?? repository.snapshot;
  }).finally(() => {
    cancelTimeout();
    host.signal.removeEventListener("abort", cancelTimeout);
  });
  const entry: StarsEntry = { until: Infinity, value, count: cached?.count };
  stars.set(host, entry);
  return value;
}

// Only the immutable archive needs conversion from octet-stream to playable MP4.
const archive = /^https:\/\/raw\.githubusercontent\.com\/nexu-io\/openmotion\/[0-9a-f]{40}\/studio\/src\/motion\/skill-covers\//;

export function useSkillPreview(url: string | undefined, active: boolean, onFailure?: (failed: boolean) => void) {
  const [source, setSource] = useState<{ key: string; objectUrl: string }>();
  const failure = useRef(onFailure);
  failure.current = onFailure;
  const key = active && url && archive.test(url) ? url : undefined;
  useEffect(() => {
    if (!key) return;
    const { api, signal } = getGameHost();
    const controller = new AbortController();
    const scope = AbortSignal.any([controller.signal, signal, AbortSignal.timeout(15000)]);
    let objectUrl: string | undefined;
    void api.request(key, { signal: scope, credentials: "omit", redirect: "error" }).then(async (response) => {
      if (!response.ok) throw new Error("Preview unavailable");
      const data = await response.blob();
      scope.throwIfAborted();
      objectUrl = URL.createObjectURL(new Blob([data], { type: "video/mp4" }));
      setSource({ key, objectUrl });
    }).catch(() => {
      if (!controller.signal.aborted && !signal.aborted) failure.current?.(true);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setSource(undefined);
    };
  }, [key]);
  if (!active) return undefined;
  if (!key) return url;
  return source?.key === key ? source.objectUrl : undefined;
}
