import type { BrowserWindow } from "electron";
import cloudCopy from "./i18n/cloud.json" with { type: "json" };
import { displayName } from "./next-identity.js";
import { lstatSync, mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { z } from "zod";
import { build, targets } from "./cloud-build.js";

const production = "https://open-design.ai/studio/";
const environments = ["production", "test", "local"] as const;
const environment = z.enum(environments);
export type Environment = (typeof environments)[number];
export interface CloudSelection {
  current: Environment;
  save?: (next: Environment) => void;
}

// Resolve once before Chromium or account storage opens. The only shared
// preference is an enum, never a URL, path, command-line flag or deep link.
export function readCloud(userData: string, packaged: boolean): CloudSelection {
  if (build !== "team" && !(build === "development" && !packaged)) return { current: "production" };
  const file = new SafeJsonFile({
    filePath: join(userData, "cloud-environment.json"), schema: environment,
    currentReaderVersion: 1, currentWriterVersion: 1, replaceMalformedHeader: true,
  });
  // Atomic replacement can leave the previous choice intact if interrupted.
  // Record a return to production first. A crash before the rename must never
  // send the next launch back to the old non-production site.
  const returning = join(userData, ".cloud-return-to-production");
  const pending = () => lstatSync(returning, { throwIfNoEntry: false });
  let current: Environment = "production";
  try { if (!pending()) current = file.read()?.data ?? current; }
  catch { console.warn("Cloud preference unavailable. Starting in production."); }
  return {
    current,
    save(next) {
      if (next === "production") mkdirSync(returning, { recursive: true });
      file.write(next);
      if (pending()) rmdirSync(returning);
    },
  };
}

export let cloud: Environment = "production";
export let studio: string = production;
export function initializeCloud(userData: string, packaged: boolean): CloudSelection {
  const selection = readCloud(userData, packaged);
  cloud = selection.current;
  studio = cloud === "production" ? production : targets[cloud];
  return selection;
}

export function cloudRoot(userData: string, current: Environment): string {
  const root = join(userData, "unified-v1");
  return current === "production" ? root : join(userData, "environments", current, "unified-v1");
}

export function studioBases(): string[] {
  return cloud === "production" ? [studio, "https://apps.open-design.ai/"] : [studio];
}

// Keep the raw prefix check: URL parsing canonicalizes loopback aliases.
export function localStudioUrl(raw: string): boolean {
  if (cloud !== "local" || !raw.startsWith(studio)) return false;
  const url = URL.parse(raw);
  return !!url && url.origin === new URL(studio).origin && !url.username && !url.password;
}

export function loginRoute(raw: string): boolean {
  if (cloud !== "production" && !raw.startsWith(studio)) return false;
  const url = URL.parse(raw);
  return !!url && !url.username && !url.password && url.origin === new URL(studio).origin &&
    url.pathname.replace(/\/$/, "") === new URL("auth/login", studio).pathname;
}

export function cloudTitle(zh: boolean, title: string): string {
  return cloud === "production" ? title : `[${cloudCopy[zh ? "zh" : "en"].names[cloud]}] ${title}`;
}

export function markCloudWindow(win: BrowserWindow, zh: boolean): void {
  if (cloud === "production") return;
  win.setTitle(cloudTitle(zh, displayName));
  win.on("page-title-updated", event => event.preventDefault());
}
