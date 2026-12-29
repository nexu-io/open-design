import { StudioPortalProvider } from "../../../studio/src/components/ui/PortalContainer";
import { mountOpenDesignLoading } from "../../design-system/loading";
import { isBasePath, type MountContext, type MountHandle } from "@opendesignai/contracts";
import { connectShell, withInvokeOptions } from "@opendesignai/shell-sdk";
import { ShellProvider } from "@opendesignai/shell-sdk/react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { useEffect, useState, type ReactNode } from "react";
import { createBrowserRouter, Link, useLocation } from "react-router";
import { RouterProvider } from "react-router/dom";
import { bindGameHost } from "./host/binding";
import type { GameFeedback } from "./GameWorkspace";
import { GameHostProvider } from "./host/context";
import type { BoundGameHost } from "./host/types";
import { createGameAccount } from "./host/account/session";
import { createPopupSignIn } from "./host/account/popup";
import { createGameStorage, gameStorageConfig } from "./host/storage";
import { hasWorkspaceIntent, restoreDraft } from "./host/account/draft";
import { createGameTracking } from "./host/tracking";
import { activeGameProject } from "./host/chrome/projects";
import { createRuntimeConfig } from "./host/api/config";
import { createGameApi } from "./host/api";
import { applyHostApiPrefix } from "./host/api/paths";
import { createGameRoute, knownPage, legacyGameRedirect, navigateShell, relativeGamePath } from "./host/router/routes";
import { useGameHost } from "./host/context";
import { GuestSignInLayer } from "./GuestSignInLayer";
import { prepareGameEntry } from "./host/router/entry";
import { gameI18n, isLocale, translate, useI18n } from "./host/i18n";
import "./mount.css";

function MissingPage() {
  const { t } = useI18n();
  return <main><h1>{t("Page not found")}</h1><Link to="/">{t("Game Studio")}</Link></main>;
}

// Legacy bookmarks leave like production Studio: play stays in Game, editor and explore leave the mount.
function LegacyRedirect({ fallback }: { fallback: ReactNode }) {
  const host = useGameHost();
  const { pathname, search, hash } = useLocation();
  const target = legacyGameRedirect(pathname, search, hash);
  const route = target && "route" in target ? target.route : null;
  const shell = target && "shell" in target ? target.shell : null;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    const leave = route !== null ? host.route.go(route, { replace: true })
      : shell !== null ? navigateShell(host, shell, { replace: true }) : null;
    void leave?.catch(() => {
      if (active && !host.signal.aborted) setFailed(true);
    });
    return () => { active = false; };
  }, [host, route, shell]);
  return target && !failed ? null : fallback;
}

let mounting = false;
export async function mount(el: HTMLElement, ctx: MountContext): Promise<MountHandle> {
  const { basePath } = ctx;
  if (typeof basePath !== "string" || !isBasePath(basePath)) throw new Error("Invalid Game base path");
  if (mounting) throw new Error("Game host is already mounted");
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const doc = el.ownerDocument;
  const entry = prepareGameEntry(doc.defaultView ?? window, basePath);
  if (entry.redirect) {
    doc.location.replace(entry.redirect);
    return { async unmount() {} };
  }
  const root = doc.createElement("section");
  const viewport = doc.createElement("div");
  const loading = doc.createElement("div");
  let stopLoading: (() => void) | undefined;
  const portalRoot = doc.createElement("div");
  let renderer: ReturnType<typeof createRoot> | undefined;
  let router: ReturnType<typeof createBrowserRouter> | undefined;
  let disposing: Promise<void> | undefined;
  let host: BoundGameHost | undefined;
  let project: ReturnType<typeof activeGameProject> | undefined;
  let workspace: typeof import("./GameWorkspace") | undefined;
  // Read the optional field without requiring a newer contracts release.
  applyHostApiPrefix((ctx as MountContext & { apiPrefix?: unknown }).apiPrefix);
  const cleanups: Array<() => void> = [];

  async function dispose() {
    const failures: unknown[] = [];
    const attempt = (run: () => void) => {
      try { run(); } catch (error) { failures.push(error); }
    };
    if (host) {
      try { await workspace?.flushWorkspace(host); } catch (error) { failures.push(error); }
    }
    attempt(() => renderer?.unmount());
    try { await project?.dispose(); } catch (error) { failures.push(error); }
    attempt(() => router?.dispose());
    attempt(() => workspace?.clearWorkspace());
    if (host) {
      const { storage, tracking } = host;
      const results = await Promise.allSettled([
        Promise.resolve().then(() => storage.flush({ retryFailed: true })), Promise.resolve().then(() => tracking.flush()),
      ]);
      for (const result of results) if (result.status === "rejected") failures.push(result.reason);
    }
    attempt(() => lifetime.abort());
    for (const cleanup of cleanups.reverse()) attempt(cleanup);
    attempt(() => root.remove());
    mounting = false;
    if (failures.length) throw new AggregateError(failures, "Game cleanup failed");
  }
  const unmount = () => disposing ??= dispose();
  mounting = true;
  try {
    root.dataset.motionUi = "";
    root.dataset.motionStudio = "";
    root.dataset.gameRoot = "";
    viewport.dataset.gameViewport = "";
    portalRoot.dataset.gamePortals = "";
    root.append(viewport, portalRoot);
    el.append(root);
    // Native fullscreen hides siblings of the active viewport, including
    // portals. Move the same host to preserve React portal state.
    const placePortals = () => {
      const target = doc.fullscreenElement;
      const parent = target?.matches(".om-gf-viewport, [data-game-feed-stage]") && viewport.contains(target)
        ? target : root;
      if (portalRoot.parentNode !== parent) parent.append(portalRoot);
    };
    doc.addEventListener("fullscreenchange", placePortals);
    cleanups.push(() => doc.removeEventListener("fullscreenchange", placePortals));
    const reflectTheme = () => {
      const theme = el.closest("[data-theme]")?.getAttribute("data-theme");
      root.dataset.theme = theme === "light" || theme === "paper" ? "paper" : "dark";
    };
    reflectTheme();
    const observer = new MutationObserver(reflectTheme);
    for (let target: Element | null = el; target; target = target.parentElement) {
      observer.observe(target, { attributes: true, attributeFilter: ["data-theme"] });
    }
    cleanups.push(() => observer.disconnect());
    // The shell drops its import notice before the session and route chunk are ready.
    loading.setAttribute("role", "status");
    loading.setAttribute("aria-label", translate(isLocale(ctx.locale) ? ctx.locale : "en", "Loading…"));
    viewport.append(loading);
    stopLoading = mountOpenDesignLoading(loading);
    const sdk = await connectShell(ctx.bridge);
    const { session, billing, chrome } = sdk;
    // An optional frame update or catalog read must not stall navigation or generation.
    const { projects, models } = withInvokeOptions(sdk, { signal, timeoutMs: 3000 });
    const feedback: GameFeedback = {};
    const popupSignIn = await createPopupSignIn(ctx.bridge, sdk, signal);
    const account = await createGameAccount({
      session, billing, chrome, basePath, signal, billingEnabled: sdk.available("billing@1"), popupSignIn,
      signInChrome: attempt => withInvokeOptions(sdk, { signal: attempt }).chrome,
      billingReturn: entry.billingReturn,
      onUnavailable(kind) {
        if (feedback.unavailable) feedback.unavailable(kind);
        else feedback.pending = kind;
      },
    });
    const storage = await createGameStorage(sdk, account, signal, doc.defaultView ?? undefined);
    const tracking = createGameTracking(ctx, signal, { available: sdk.available("tracking@1") });
    const api = createGameApi({ sdk, signal, account, origin: doc.location.origin, standalone: import.meta.env.MODE === "hosted" });
    const route = createGameRoute({
      root, basePath, chrome, signal,
      async navigate(relative, config) {
        if (!router) throw new Error("Game route unavailable");
        await router.navigate(relative, config);
      },
    });
    host = {
      session, billing, chrome, models, root, portalRoot, basePath,
      projects: sdk.available("projects@1") ? projects : undefined,
      config: createRuntimeConfig(api, account, signal),
      signal, account, storage, tracking, route, api, i18n: gameI18n, dispose: unmount,
      async notifyBuild(chatId, title) {
        if (signal.aborted || !feedback.ready) return false;
        feedback.ready(chatId, title);
        return true;
      },
    };
    project = activeGameProject(host);
    feedback.selectProject = project.select;
    cleanups.push(bindGameHost(host));
    async function loadWorkspace() {
      const module = await import("./GameWorkspace");
      signal.throwIfAborted();
      if (disposing) throw new Error("Game is closing");
      workspace = module;
      return module;
    }
    await restoreDraft().catch(() => account.unavailable("sign-in"));
    signal.throwIfAborted();
    const current = route.current();
    // A validated session draft or community intent needs the full workspace.
    const initialPath = relativeGamePath(current.pathname, basePath);
    const initialRedirect = initialPath && legacyGameRedirect(initialPath, current.search, current.hash);
    // A bookmark that leaves the mount does not need the workspace chunk.
    const home = (initialRedirect && "shell" in initialRedirect) || (initialPath === "/" && !current.search &&
      !hasWorkspaceIntent() && !gameStorageConfig.legacyKeys.some(({ area, key, legacy }) =>
        key === "community.open-target" && storage.read(area, legacy)));
    const Surface = home ? (await import("./GameHome")).GameHome : (await loadWorkspace()).GameWorkspace;
    signal.throwIfAborted();
    const missing = <MissingPage />;
    function WorkspaceRoute() {
      const { pathname } = useLocation();
      return knownPage(pathname) ? <Surface load={loadWorkspace} feedback={feedback} /> : missing;
    }
    const element = <WorkspaceRoute />;
    const legacy = <LegacyRedirect fallback={element} />;
    router = createBrowserRouter([
      { index: true, element },
      { path: "explore", caseSensitive: true, element: legacy },
      { path: "editor/:id", caseSensitive: true, element: legacy },
      { path: "play/:slug", caseSensitive: true, element: legacy },
      { path: "*", element: missing },
    ], { basename: basePath, window: doc.defaultView ?? undefined });
    renderer = createRoot(viewport);
    const view = (
      <ShellProvider context={ctx} sdk={sdk}>
        <GameHostProvider value={host}>
          <gameI18n.I18nProvider initialLocale={isLocale(ctx.locale) ? ctx.locale : undefined}>
            <StudioPortalProvider value={portalRoot}>
              <RouterProvider router={router} />
              <GuestSignInLayer />
            </StudioPortalProvider>
          </gameI18n.I18nProvider>
        </GameHostProvider>
      </ShellProvider>
    );
    flushSync(() => renderer?.render(view));
  } catch (error) {
    try { await unmount(); } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Game mount and cleanup failed");
    }
    throw error;
  } finally {
    stopLoading?.();
    loading.remove();
  }
  return { unmount };
}
