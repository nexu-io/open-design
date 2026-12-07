import { LAUNCH_OPEN_URLS_KEY } from "@open-design/launcher-proto";
import { MAC_THIN_LAUNCHER_FILE } from "./thin-launcher.js";
import { renderPackagedMainEntry } from "../launcher/packaged-entry.js";
import { readFile } from "node:fs/promises";

import type { ToolPackConfig } from "../config/index.js";

export const MAC_PREBUNDLED_APP_DIR_NAME = "prebundled";
export const MAC_PREBUNDLE_META_DIR_NAME = "prebundle-meta";
export const MAC_PREBUNDLED_PACKAGED_MAIN_RELATIVE_PATH = "app/prebundled/packaged-main.mjs";
export const MAC_PREBUNDLED_WEB_SIDECAR_RELATIVE_PATH = "app/prebundled/web-sidecar.mjs";
export const MAC_PREBUNDLED_DAEMON_CLI_RELATIVE_PATH = "app/prebundled/daemon/daemon-cli.mjs";
export const MAC_PREBUNDLED_DAEMON_SIDECAR_RELATIVE_PATH = "app/prebundled/daemon/daemon-sidecar.mjs";
export const MAC_PREBUNDLE_ESBUILD_TARGET = "node24";
export const MAC_DAEMON_PREBUNDLE_ESM_REQUIRE_BANNER =
  'import { createRequire as __odCreateRequire } from "node:module"; const require = __odCreateRequire(import.meta.url);';
export const MAC_PREBUNDLE_ENTRYPOINTS_DIR_NAME = "prebundle-entrypoints";

// Runtime externals the prebundled daemon loads from node_modules at boot
// (see the `externals` in MAC_PREBUNDLE_POLICIES below). Their pinned versions
// MUST stay in lockstep with apps/daemon/package.json and its transitive native
// dependencies in the pnpm lockfile: the
// app is assembled with these as its declared deps (mac/app.ts), and
// electron-builder 26's pnpm node_modules collector DROPS a dependency whose
// pin doesn't semver-satisfy the version resolvable on disk — silently
// shipping a mac app whose daemon dies at boot with `ERR_MODULE_NOT_FOUND`
// (issue #4638). A stale `12.9.0` pin here vs `12.10.0` on disk did exactly
// that. Keep every entry equal to the daemon's corresponding exact pin.
export const MAC_PREBUNDLE_RUNTIME_DEPENDENCIES = {
  "@ffmpeg-installer/ffmpeg": "1.1.0",
  "better-sqlite3": "12.10.0",
  "blake3-wasm": "2.1.5",
  "hyperframes": "0.8.1",
  "gsap": "3.14.2",
  "node-pty": "1.1.0",
  "sharp": "0.35.3",
} as const;

// npm 11 synthesizes a `node-gyp rebuild` install step for fsevents even
// though its published package already contains a universal prebuilt binding
// and no binding.gyp. Keep it optional during npm assembly, then copy the
// pnpm-materialized package into the app after install (mac/app.ts).
export const MAC_PREBUNDLE_COPIED_RUNTIME_DEPENDENCIES = {
  "fsevents": "2.3.3",
} as const;

export const MAC_STANDALONE_PREBUNDLE_EXCLUDED_INTERNAL_PACKAGES = [
  "@open-design/daemon",
  "@open-design/desktop",
  "@open-design/launcher-proto",
  "@open-design/packaged",
  "@open-design/sidecar-proto",
  "@open-design/web",
] as const;

export const MAC_PREBUNDLE_POLICIES = {
  packagedMain: {
    externals: ["@open-design/sidecar", "electron"],
    forbiddenInputs: [
      "/apps/web/",
      "/node_modules/@open-design/web/",
      "/node_modules/next/",
      "/node_modules/openai/",
      "/node_modules/react/",
      "/node_modules/react-dom/",
    ],
    label: "packaged main",
  },
  daemonCli: {
    externals: ["@ffmpeg-installer/ffmpeg", "@open-design/sidecar", "better-sqlite3", "blake3-wasm", "fsevents", "hyperframes", "gsap", "node-pty"],
    forbiddenInputs: [
      "/node_modules/@open-design/daemon/",
      "/node_modules/@ffmpeg-installer/ffmpeg/",
      "/node_modules/better-sqlite3/",
      "/node_modules/blake3-wasm/",
      "/node_modules/electron/",
      "/node_modules/fsevents/",
      "/node_modules/hyperframes/",
      "/node_modules/gsap/",
      "/node_modules/next/",
      "/node_modules/node-pty/",
      "/node_modules/openai/",
      "/node_modules/react/",
      "/node_modules/react-dom/",
    ],
    label: "daemon cli",
  },
  daemonSidecar: {
    externals: ["@ffmpeg-installer/ffmpeg", "@open-design/sidecar", "better-sqlite3", "blake3-wasm", "fsevents", "hyperframes", "gsap", "node-pty"],
    forbiddenInputs: [
      "/node_modules/@open-design/daemon/",
      "/node_modules/@ffmpeg-installer/ffmpeg/",
      "/node_modules/better-sqlite3/",
      "/node_modules/blake3-wasm/",
      "/node_modules/electron/",
      "/node_modules/fsevents/",
      "/node_modules/hyperframes/",
      "/node_modules/gsap/",
      "/node_modules/next/",
      "/node_modules/node-pty/",
      "/node_modules/openai/",
      "/node_modules/react/",
      "/node_modules/react-dom/",
    ],
    label: "daemon sidecar",
  },
  webSidecar: {
    externals: ["@open-design/sidecar"],
    forbiddenInputs: [
      "/node_modules/next/",
      "/node_modules/openai/",
      "/node_modules/react/",
      "/node_modules/react-dom/",
    ],
    label: "web sidecar",
  },
} as const;

export type MacPrebundlePolicyName = keyof typeof MAC_PREBUNDLE_POLICIES;

function toPosixPath(value: string): string {
  return value.replaceAll("\\", "/");
}

export function shouldUseMacStandalonePrebundle(webOutputMode: ToolPackConfig["webOutputMode"]): boolean {
  return webOutputMode === "standalone";
}

export function shouldInstallInternalPackageForMacPrebundle(options: {
  packageName: string;
  webOutputMode: ToolPackConfig["webOutputMode"];
}): boolean {
  if (!shouldUseMacStandalonePrebundle(options.webOutputMode)) return true;
  return !MAC_STANDALONE_PREBUNDLE_EXCLUDED_INTERNAL_PACKAGES.includes(
    options.packageName as (typeof MAC_STANDALONE_PREBUNDLE_EXCLUDED_INTERNAL_PACKAGES)[number],
  );
}

export function findForbiddenMacPrebundleInputs(options: {
  forbiddenInputs: readonly string[];
  inputs: readonly string[];
}): string[] {
  return options.inputs
    .map(toPosixPath)
    .filter((input) => options.forbiddenInputs.some((forbidden) => input.includes(forbidden)));
}

export async function assertMacPrebundleMetafile(options: {
  metafilePath: string;
  policyName: MacPrebundlePolicyName;
}): Promise<void> {
  const policy = MAC_PREBUNDLE_POLICIES[options.policyName];
  const metafile = JSON.parse(await readFile(options.metafilePath, "utf8")) as { inputs?: Record<string, unknown> };
  const matched = findForbiddenMacPrebundleInputs({
    forbiddenInputs: policy.forbiddenInputs,
    inputs: Object.keys(metafile.inputs ?? {}),
  });
  if (matched.length > 0) {
    throw new Error(`${policy.label} prebundle included forbidden inputs: ${matched.join(", ")}`);
  }
}

export function renderMacPackagedMainEntry(usePrebundle: boolean): string {
  const bundledEntry = usePrebundle ? "./prebundled/packaged-main.mjs" : "@open-design/packaged";
  // LaunchServices can deliver open-url during the asynchronous selection or
  // import. Listen in CommonJS, before yielding, and hand the queue to desktop.
  const capture = `let takeLaunchOpenUrls;
if (process.platform === "darwin" && process.versions.electron && process.env.ELECTRON_RUN_AS_NODE !== "1") {
  const { app } = require("electron");
  const key = Symbol.for(${JSON.stringify(LAUNCH_OPEN_URLS_KEY)});
  const urls = [];
  const bufferOpenUrl = (event, url) => {
    if (!url.startsWith("opendesign://")) return;
    event.preventDefault();
    urls.push(url);
  };
  app.on("open-url", bufferOpenUrl);
  takeLaunchOpenUrls = globalThis[key] = () => {
    app.removeListener("open-url", bufferOpenUrl);
    delete globalThis[key];
    return urls.splice(0);
  };
}
`;
  const select = `Promise.resolve().then(() => {
    if (!process.versions.electron || process.env.ELECTRON_RUN_AS_NODE === "1") return { entry: ${JSON.stringify(bundledEntry)} };
    return require("./${MAC_THIN_LAUNCHER_FILE}").selectAppEntry({
    app: require("electron").app, appRoot: __dirname, bundledEntry: ${JSON.stringify(bundledEntry)}
    });
  }).then(selected => selected == null ? undefined : import(selected.entry))
    .finally(() => takeLaunchOpenUrls?.())`;
  // Keep the dependency-free recovery handler; never fall back after acquiring
  // the hosted lock or mutating its journal.
  return capture + renderPackagedMainEntry(usePrebundle).replace(`import(${JSON.stringify(bundledEntry)})`, select);
}
