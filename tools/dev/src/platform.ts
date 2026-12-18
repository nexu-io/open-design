/// <reference lib="esnext.disposable" />
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { WORKSPACE_ROOT } from "./config.js";

async function loadRuntime(checkout: string) {
  const dist = resolve(checkout, "packages/dev-runtime/dist");
  const [runtime, vite] = await Promise.all([
    import(pathToFileURL(resolve(dist, "index.js")).href),
    import(pathToFileURL(resolve(dist, "vite.js")).href),
  ]).catch(() => []);
  if (!runtime?.createLocalDesignKey || !runtime.startLocalMotionSession || !vite?.odDevShell) {
    throw new Error("Build od-platform feat/design-dev-runtime with pnpm build and pass --platform-root <checkout>");
  }
  return { ...runtime, odDevShell: vite.odDevShell };
}

export async function runPlatform(checkout: string, port: number) {
  const origin = new URL(`http://127.0.0.1:${port}`);
  const runtime = await loadRuntime(checkout);
  const { tsImport } = await import("tsx/esm/api");
  const [{ createServer }, { default: react }, cloud, web] = await Promise.all([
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
    const key = runtime.createLocalDesignKey();
    process.once("exit", key.dispose);
    cleanup.defer(() => {
      process.off("exit", key.dispose);
      key.dispose();
    });
    const motion = await runtime.startLocalMotionSession({
      origin: origin.origin, appUserId: "alice", workspaceId: "team",
      displayName: "Local designer", workspaceName: "Local studio",
    });
    cleanup.defer(motion.close);
    const serviceUrl = await cloud.startDesign(origin.origin, [key.verificationKey], cleanup, stop.signal);
    const shell = runtime.odDevShell({
      serviceUrl, localDesign: { motionUrl: motion.motionUrl, origin: origin.origin, signing: key.signing },
      manifestPath: "shell/open-design.json", entry: "/shell/App.ts", home: "/design",
      strictNegotiation: true, features: { platformSession: true },
      services: { product: "/motion-api", auth: "/auth" }, sharedSessionCookies: { motion: "om_session" },
    });
    const cookie = `od_design_dev_${port}=${randomUUID()}`;
    const server = await createServer(web.platformConfig(origin, cookie, motion.cookie, react(), shell));
    cleanup.defer(() => server.close());
    server.httpServer?.once("close", shutdown);
    await server.listen();
    await cloud.seedDesign(origin.origin, cookie, stop.signal);
    console.log(`Ready ${origin.origin}/design`);
    if (!stop.signal.aborted) await new Promise<void>(done => stop.signal.addEventListener("abort", () => done()));
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  } finally {
    await cleanup.disposeAsync();
    for (const signal of signals) process.off(signal, shutdown);
  }
}
