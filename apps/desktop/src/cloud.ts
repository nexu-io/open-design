import type { BrowserWindow } from "electron";
import cloudCopy from "./i18n/cloud.json" with { type: "json" };
import { displayName } from "./next-identity.js";
import { join } from "node:path";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { z } from "zod";
import { build, targets } from "./cloud-build.js";

export const accessOrigin = "https://refly-ai.cloudflareaccess.com";
const production = "https://open-design.ai/studio/";
const environments = ["production", "test", "staging", "local"] as const;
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
  let current: Environment = "production";
  try { current = file.read()?.data ?? current; }
  catch { console.warn("Cloud preference unavailable. Starting in production."); }
  return { current, save(next) { file.write(next); } };
}

export let cloud: Environment = "production";
export let studio: string = production;
export function initializeCloud(userData: string, packaged: boolean): CloudSelection {
  const selection = readCloud(userData, packaged);
  cloud = selection.current;
  studio = cloud === "production" ? production : targets[cloud]!;
  return selection;
}

export function cloudRoot(userData: string, current: Environment): string {
  const root = join(userData, "unified-v1");
  return current === "production" ? root : join(userData, "environments", current, "unified-v1");
}

export function studioBases(): string[] {
  return cloud === "production" ? [studio, "https://apps.open-design.ai/"] : [studio];
}

export function loginRoute(raw: string): boolean {
  if (cloud !== "production" && !raw.startsWith(studio)) return false;
  const url = URL.parse(raw);
  return !!url && !url.username && !url.password && url.origin === new URL(studio).origin &&
    url.pathname.replace(/\/$/, "") === new URL("auth/login", studio).pathname;
}

// Only the Access app protecting this exact Test host can interrupt the
// main-frame login round trip. Neither end is an editor document.
export function accessPage(raw: string): boolean {
  if (cloud !== "test") return false;
  const url = URL.parse(raw);
  return !!url && !url.username && !url.password && url.origin === accessOrigin &&
    url.pathname === "/cdn-cgi/access/login/" + new URL(studio).hostname;
}

export function accessReturn(raw: string): boolean {
  const url = URL.parse(raw);
  return cloud === "test" && !!url && !url.username && !url.password &&
    url.origin === new URL(studio).origin && url.pathname === "/cdn-cgi/access/authorized";
}

export function cloudTitle(zh: boolean, title: string): string {
  return cloud === "production" ? title : `[${cloudCopy[zh ? "zh" : "en"].names[cloud]}] ${title}`;
}

export function markCloudWindow(win: BrowserWindow, zh: boolean): void {
  if (cloud === "production") return;
  win.setTitle(cloudTitle(zh, displayName));
  win.on("page-title-updated", event => event.preventDefault());
}
