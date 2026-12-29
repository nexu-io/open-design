import "./game.css";
import { useLeaveGuard, useRouteDocumentTitle } from "@opendesignai/shell-sdk/react";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useSyncExternalStore, type ComponentProps } from "react";
import { useLocation } from "react-router";
import { AgentTasksProvider, isTaskInProgress, useOptionalAgentTasks } from "../../../studio/src/super-agent/AgentTasksContext";
import { GameBuildReadyNotice } from "../../../studio/src/super-agent/GameBuildReadyNotice";
import { SuperAgentWorkspace } from "../../../studio/src/super-agent/SuperAgentWorkspace";
import { clearSuperAgentCache } from "../../../studio/src/super-agent/superAgentClient";
import { useToast } from "../../../studio/src/hooks/useToast";
import { StudioToastViewport } from "../../../studio/src/components/StudioToastViewport";
import { gameApi } from "../../../studio/src/motion/game/gameCatalogRuntime";
import { getRemixState, flushPendingRemixSaves } from "../../../studio/src/motion/game/gameSkins";
import { retryGameSession, useGameBillingAvailable } from "./host/account/runtime";
import { useGameHost } from "./host/context";
import type { BoundGameHost } from "./host/types";
import { workspaceLegacyProps } from "./host/chrome/workspaceLegacyProps";
import { EditorFeedback } from "./host/editor/feedback";
import { GameChromeProvider } from "./host/chrome/workspace";
import { flushForLeave } from "./host/api/writes";
import { gameAccount } from "./host/account";
import { resumeGameInteraction } from "./host/account/prompt";
import { gamePage, updateGamePage, navigateShell } from "./host/router/routes";
import { useI18n } from "./host/i18n";
import manifest from "../open-design.json" with { type: "json" };

type Unavailable = "billing" | "sign-in";
export interface GameFeedback {
  selectProject?: (id: string | null) => void;
  ready?: (chatId: string, title: string) => void;
  unavailable?: (kind: Unavailable) => void;
  pending?: Unavailable;
}
export function clearWorkspace() {
  clearSuperAgentCache();
}
export async function flushWorkspace(host: BoundGameHost) {
  await flushPendingRemixSaves({ workspace: true });
  await host.storage.flush({ retryFailed: true });
  await host.tracking.flush();
}

function WorkspaceGuard({ showToast }: Pick<ReturnType<typeof useToast>, "showToast">) {
  const host = useGameHost();
  const { t } = useI18n();
  const { writes } = host.api;
  const subscribe = useCallback((notify: () => void) => {
    // A fresh composer can initialize preferences during render. Notify the
    // guard after that render and discard callbacks from a retired workspace.
    let active = true;
    const update = () => queueMicrotask(() => { if (active) notify(); });
    const offStorage = host.storage.subscribeChanges(update);
    const offWrites = writes.subscribe(update);
    return () => {
      active = false;
      offStorage();
      offWrites();
    };
  }, [host, writes]);
  const dirty = useSyncExternalStore(subscribe, () => writes.pending() || host.storage.hasChanges());
  const running = useOptionalAgentTasks()?.conversations.some(isTaskInProgress);
  useLeaveGuard(dirty || running ? t("Saving…") : null, {
    onLeave: () => flushForLeave(host, flushWorkspace, Boolean(running), () => {
      showToast(t("Could not save. Try again."), "error", "feedback");
    }),
  });

  return null;
}

function ReadReceipts({ onFailure }: { onFailure: () => void }) {
  const tasks = useOptionalAgentTasks();
  const { storage, signal } = useGameHost();
  const failed = useEffectEvent(onFailure);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const hydrated = useRef({ generation: -1, keys: new Set<string>() });
  useEffect(() => {
    const generation = storage.generation();
    if (generation !== hydrated.current.generation) hydrated.current = { generation, keys: new Set() };
    const { keys } = hydrated.current;
    const ids: string[] = [];
    for (const { id } of tasks?.conversations ?? []) {
      const key = "motion.super-agent.read-result." + id;
      if (keys.has(key)) continue;
      keys.add(key);
      ids.push(key);
    }
    if (!ids.length) return;
    void storage.hydrate("local", ids).catch(() => {
      for (const key of ids) keys.delete(key);
      if (active.current && !signal.aborted && generation === storage.generation()) failed();
    });
  }, [tasks?.conversations, storage, signal]);
  return null;
}

export function GameWorkspace({ feedback }: { feedback: GameFeedback }) {
  const host = useGameHost();
  const { route, chrome, basePath, signal } = host;
  // Keep an in-place guest handoff alive, but drop private composer and upload
  // state synchronously when leaving an authenticated workspace.
  const account = gameAccount();
  const billingAvailable = useGameBillingAvailable();
  const version = useSyncExternalStore(account.subscribe, account.workspaceVersion);
  const { search, pathname } = useLocation();
  const { t } = useI18n();
  const { showToast, ...viewport } = useToast();
  const page = gamePage({ searchParams: new URLSearchParams(search) }, pathname);
  useRouteDocumentTitle(t(manifest.od.app.nav[0].label));
  const unavailable = useCallback(() => {
    if (!signal.aborted) showToast(t("Could not open web page"), "error", "feedback");
  }, [signal, showToast, t]);
  const callbacks = useMemo(() => {
    const change = (patch: Parameters<typeof updateGamePage>[1], replace?: boolean) => {
      void route.go(updateGamePage(route.current(), patch, pathname), { replace }).catch(unavailable);
    };
    const settings = (section: string, provider?: string, source = "game") => {
      void chrome.openSettings({ section, provider, source }).then((result) => {
        if (!result.ok) unavailable();
      }, unavailable);
    };
    const open = (to: string) => void navigateShell(host, to).catch(unavailable);
    return {
      onBack: () => void chrome.back({ fallback: basePath }).then((r) => { if (!r.ok) unavailable(); }, unavailable),
      onChatIdChange: (chat: string | null, replace?: boolean) => change({ chat }, replace),
      onRequestedGameIdChange: (game: string | null) => {
        if (game !== gamePage(route.current(), pathname).requestedGameId) change({ game }, true);
      },
      onChangeRequestedMode: (mode: string | null) => {
        if (mode && mode !== "game") open("/motion/agent?mode=" + encodeURIComponent(mode));
        else change({ chat: null });
      },
      onOpenDesignProject: (id: string) => void route.openProject("design", id).catch(unavailable),
      ...workspaceLegacyProps({
        project: (id) => void route.openProject("motion", id).catch(unavailable),
        editor: () => open("/motion/editor"),
        workspace: (id) => change({ chat: null, game: id }),
      }),
      onOpenAsset: (id: string, version?: string) => open("/motion/assets/" + encodeURIComponent(id) +
        (version ? "?version=" + encodeURIComponent(version) : "")),
      onOpenBrandKit: (id?: string) => open("/settings/brand-kit" + (id ? "?brandKit=" + encodeURIComponent(id) : "")),
      onOpenAgentSettings: () => settings("local"),
      onOpenModelSettings: () => settings("models"),
      onOpenProviderSettings: (provider?: string, source?: string) => settings("providers", provider, source),
      onOpenAccountSettings: () => settings("account"),
      onOpenMcp: () => settings("mcp"),
      openSubscriptionSettings: billingAvailable ? () => settings("subscription") : undefined,
    };
  }, [route, host, chrome, basePath, pathname, unavailable, billingAvailable]);

  useEffect(() => {
    feedback.ready = (chatId, title) => {
      showToast(title, "info", "feedback", { key: chatId, label: t("Take a look"), onClick: () => callbacks.onChatIdChange(chatId) });
    };
    feedback.unavailable = (kind) => {
      const billing = kind === "billing";
      const retrySession = !billing && account.read().state === "unavailable";
      showToast(retrySession ? t("Could not update account") : t("Could not load settings"), "error", "feedback", {
        key: "settings", label: t("Retry"),
        onClick: () => {
          if (retrySession) void retryGameSession(account);
          else if (!billing) callbacks.onOpenAccountSettings();
          else if (account.billing.read().available) callbacks.openSubscriptionSettings?.();
          else void account.billing.refresh();
        },
      });
    };
    if (feedback.pending) {
      feedback.unavailable(feedback.pending);
      delete feedback.pending;
    }
    return () => {
      delete feedback.ready;
      delete feedback.unavailable;
    };
  }, [feedback, callbacks, showToast, t, account]);

  const reportResumeFailure = useEffectEvent(unavailable);
  useEffect(() => {
    getRemixState();
    void resumeGameInteraction(gameApi).catch(() => {
      if (!signal.aborted) reportResumeFailure();
    });
  }, [signal]);

  const unavailableView = useCallback(() => {
    if (!signal.aborted) showToast(t("Preview unavailable"), "error", "feedback");
  }, [signal, showToast, t]);
  const props = { active: true, onActiveGameChange: feedback.selectProject, ...page, ...callbacks } satisfies ComponentProps<typeof SuperAgentWorkspace>;
  return (
    <GameChromeProvider value={{ openAccountSettings: callbacks.onOpenAccountSettings, openSubscriptionSettings: callbacks.openSubscriptionSettings }}>
      <AgentTasksProvider key={version} activeChatId={page.chatId}>
        <WorkspaceGuard showToast={showToast} />
        <ReadReceipts onFailure={() => showToast(t("Could not load task history"), "error", "feedback")} />
        <EditorFeedback.Provider value={unavailableView}>
          <SuperAgentWorkspace {...props} />
        </EditorFeedback.Provider>
        <GameBuildReadyNotice viewingChatId={page.chatId} onOpenChat={callbacks.onChatIdChange} />
        <StudioToastViewport {...viewport} />
      </AgentTasksProvider>
    </GameChromeProvider>
  );
}
