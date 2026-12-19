/// <reference lib="esnext.disposable" />
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { WORKSPACE_ROOT } from "./config.js";

const rebuild = "Build od-platform from the matching branch in docs/cloud-branch.md with pnpm build and pass --platform-root <checkout>.";

async function loadRuntime(checkout: string) {
  const dist = resolve(checkout, "packages/dev-runtime/dist");
  async function load(file: string) {
    try {
      return await import(pathToFileURL(resolve(dist, file)).href);
    } catch (error) {
      // Import messages may contain arbitrary module output, paths or URLs.
      const code = (error as NodeJS.ErrnoException)?.code;
      const reason = ["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND", "ERR_PACKAGE_PATH_NOT_EXPORTED",
        "ERR_DLOPEN_FAILED", "ERR_REQUIRE_ESM", "EACCES", "ENOENT"].includes(code)
        ? code : error instanceof SyntaxError ? "SyntaxError" : "module initialization failed";
      throw new Error(`Cannot import dev-runtime/${file} (${reason}). ${rebuild}`);
    }
  }
  const [runtime, vite] = await Promise.all([load("index.js"), load("vite.js")]);
  if (typeof runtime.createLocalDesignKey !== "function" || typeof runtime.startLocalMotionSession !== "function" ||
      typeof vite.odDevShell !== "function") {
    throw new Error(`Missing local Design exports in dev-runtime. ${rebuild}`);
  }
  return { ...runtime, odDevShell: vite.odDevShell };
}

// The upstream upgrade hint targets a published alpha without the local helpers.
export function platformDiagnostic(message: string) {
  if (!message.startsWith("[od-dev-runtime]")) return message;
  return message.replace(/^.*npm install -D @opendesignai\/dev-runtime@alpha.*$/gm,
    "Check the local platform build and contracts versions in docs/cloud-branch.md.");
}

// The terminal can disappear while Docker is still removing PostgreSQL.
// Remove the signing file synchronously on shutdown, before async disposal.
export function registerSigningCleanup(signal: AbortSignal, cleanup: AsyncDisposableStack, dispose: () => void) {
  let removed = false;
  const remove = () => {
    if (removed) return;
    dispose();
    removed = true;
    process.off("exit", remove);
  };
  const onAbort = () => {
    try { remove(); } catch { /* Retry on disposal or process exit. */ }
  };
  process.once("exit", remove);
  cleanup.defer(() => {
    signal.removeEventListener("abort", onAbort);
    remove();
  });
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort, { once: true });
}

export async function runPlatform(checkout: string, port: number, apps = "design") {
  if (apps !== "design" && apps !== "design,game,motion") {
    throw new Error("Use --apps design or --apps design,game,motion");
  }
  const studios = apps !== "design";
  const origin = new URL(`http://127.0.0.1:${port}`);
  const runtime = await loadRuntime(checkout);
  if (studios && typeof runtime.buildLocalStudios !== "function") {
    throw new Error(`Missing buildLocalStudios. Use a checkout containing od-platform #401. ${rebuild}`);
  }
  const { tsImport } = await import("tsx/esm/api");
  const [{ createServer, createLogger }, { default: react }, cloud, web] = await Promise.all([
    import("vite"), import("@vitejs/plugin-react"),
    tsImport(resolve(WORKSPACE_ROOT, "apps/cloud-api/scripts/dev-platform.ts"), import.meta.url),
    tsImport(resolve(WORKSPACE_ROOT, "apps/web/shell/vite.platform.ts"), import.meta.url),
  ]);
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, shutdown);
  const cleanup = new AsyncDisposableStack();
  try {
    let studioShell: string | undefined;
    if (studios) {
      const built = await runtime.buildLocalStudios(resolve(WORKSPACE_ROOT, ".."), stop.signal);
      cleanup.defer(built.dispose);
      studioShell = built.shellDir;
    }
    const key = runtime.createLocalDesignKey();
    registerSigningCleanup(stop.signal, cleanup, key.dispose);
    const motion = await runtime.startLocalMotionSession({
      studios, origin: origin.origin, appUserId: "alice", workspaceId: "team",
      displayName: "Local designer", workspaceName: "Local studio",
    });
    cleanup.defer(motion.close);
    const serviceUrl = await cloud.startDesign(origin.origin, [key.verificationKey], cleanup, stop.signal);
    const shell = runtime.odDevShell({
      serviceUrl, localDesign: { studioShell, motionUrl: motion.motionUrl, origin: origin.origin, signing: key.signing },
      manifestPath: "shell/open-design.json", entry: "/shell/App.ts", home: studios ? "/motion/explore" : "/design",
      strictNegotiation: true, features: { platformSession: true },
      services: { product: "/motion-api", auth: "/auth" }, sharedSessionCookies: { motion: "om_session" },
    });
    const cookie = `od_design_dev_${port}=${randomUUID()}`;
    const customLogger = createLogger();
    const { warn, error } = customLogger;
    customLogger.warn = (message, options) => warn(platformDiagnostic(message), options);
    customLogger.error = (message, options) => error(platformDiagnostic(message), options);
    const server = await createServer({
      ...web.platformConfig(origin, cookie, motion.cookie, react(), shell, studios), customLogger,
    });
    cleanup.defer(() => server.close());
    server.httpServer?.once("close", shutdown);
    await server.listen();
    await cloud.seedDesign(origin.origin, cookie, stop.signal);
    if (studios) console.log("Local fixtures only. Start as guest. Sign in uses Local designer. Routes: /design /studios/game /motion/explore");
    console.log(`Ready ${origin.origin}/design`);
    if (!stop.signal.aborted) await new Promise<void>(done => stop.signal.addEventListener("abort", () => done()));
  } catch (error) {
    if (!stop.signal.aborted) {
      if (error instanceof Error) error.message = platformDiagnostic(error.message);
      throw error;
    }
  } finally {
    await cleanup.disposeAsync();
    for (const signal of signals) process.off(signal, shutdown);
  }
}
