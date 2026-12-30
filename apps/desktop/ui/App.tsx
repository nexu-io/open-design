import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  LocalAgentArtifact,
  LocalAgentBootstrapSnapshot,
  LocalAgentMessage,
  LocalAgentProviderId,
  LocalAgentToolCall,
  NormalizedAgentEvent,
} from "@open-design/bridge-contract";
import { Alert } from "open-design-ui/alert";
import { Badge } from "open-design-ui/badge";
import { Button } from "open-design-ui/button";
import { DarkMode, resolveThemeMode, type ThemeMode } from "open-design-ui/dark-mode";
import { Divider } from "open-design-ui/divider";
import {
  Dropdown,
  DropdownContent,
  DropdownGroup,
  DropdownGroupLabel,
  DropdownItem,
  DropdownRadioGroup,
  DropdownRadioItem,
  DropdownSeparator,
  DropdownTrigger,
} from "open-design-ui/dropdown";
import {
  RiAddLine,
  RiArrowDownSLine,
  RiArrowLeftLine,
  RiCloseLine,
  RiCloudLine,
  RiCpuLine,
  RiDeleteBin6Line,
  RiDownloadCloud2Line,
  RiExternalLinkLine,
  RiImageLine,
  RiLayoutRightLine,
  RiMore2Line,
  RiRobot2Line,
  RiSearchLine,
  RiSettings3Line,
  RiSideBarLine,
  RiSparkling2Line,
  RiStopCircleLine,
  RiTerminalBoxLine,
  RiVideoLine,
} from "open-design-ui/icons";
import { Input } from "open-design-ui/input";
import { PromptInput } from "open-design-ui/prompt-input";
import { TaskProgress } from "open-design-ui/task-progress";
import { ThinkingStatus } from "open-design-ui/thinking-status";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "open-design-ui/tooltip";
import { Paragraph, Text, Title } from "open-design-ui/typography";
import localAgentCopy from "../src/i18n/local-agent.json" with { type: "json" };
import { createWorkbenchBridge } from "./bridge.js";
import { SettingsModal } from "./SettingsModal.js";

const COPY_BY_KEY = {
  zh: localAgentCopy.zh,
  en: localAgentCopy.en,
} as const;

function OpenDesignMark({ className }: { readonly className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 291 291"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M145.5 0C225.857 0 291 65.1426 291 145.5C291 225.857 225.857 291 145.5 291H19.3581C8.64385 291 0.000681982 282.358 0.000616442 271.644C0.000417939 239.193 1.50624e-09 174.523 0 145.5C0 65.1426 65.1426 5.2069e-06 145.5 0ZM145.501 29.1004C81.2147 29.1004 29.1004 81.2147 29.1004 145.501C29.1005 209.786 81.2147 261.9 145.501 261.9C209.786 261.9 261.9 209.786 261.9 145.501C261.9 81.2147 209.786 29.1004 145.501 29.1004Z"
      />
      <path d="M137.934 215.04L94.3119 100.247C92.9002 96.5317 96.5286 92.8895 100.219 94.3172L215.067 138.749C219.793 140.578 218.491 147.633 213.427 147.633H146.769V213.4C146.769 218.499 139.744 219.804 137.934 215.04Z" />
    </svg>
  );
}

function resolveInitialLang(): keyof typeof COPY_BY_KEY {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("lang");
  return raw === "en" ? "en" : "zh";
}

function resolveInitialThemeMode(): ThemeMode {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("theme");
  if (raw === "dark" || raw === "light" || raw === "system") return raw;
  return "system";
}

function applyEventToMessages(
  messages: readonly LocalAgentMessage[],
  event: NormalizedAgentEvent,
): readonly LocalAgentMessage[] {
  if (event.type === "turn.started") {
    const exists = messages.some((m) => m.messageId === event.messageId);
    if (exists) return messages;
    return [
      ...messages,
      {
        messageId: event.messageId,
        sessionId: event.sessionId,
        role: "assistant",
        content: "",
        status: "streaming",
        createdAtMs: Date.now(),
      },
    ];
  }
  if (event.type === "text.delta") {
    return messages.map((m) =>
      m.messageId === event.messageId ? { ...m, content: m.content + event.delta } : m,
    );
  }
  if (event.type === "reasoning.delta") {
    return messages.map((m) =>
      m.messageId === event.messageId ? { ...m, reasoning: (m.reasoning ?? "") + event.delta } : m,
    );
  }
  if (event.type === "tool.started") {
    const nextTool: LocalAgentToolCall = {
      callId: event.callId,
      name: event.name,
      status: "running",
      ...(event.argsSummary ? { argsSummary: event.argsSummary } : {}),
      ...(event.route ? { route: event.route } : {}),
      ...(event.providerId ? { providerId: event.providerId } : {}),
    };
    return messages.map((m) => {
      if (m.messageId !== event.messageId) return m;
      const existing = m.toolCalls ?? [];
      return {
        ...m,
        toolCalls: existing.some((t) => t.callId === event.callId)
          ? existing.map((t) => (t.callId === event.callId ? nextTool : t))
          : [...existing, nextTool],
      };
    });
  }
  if (event.type === "tool.completed") {
    return messages.map((m) => {
      if (m.messageId !== event.messageId) return m;
      const existingTools = m.toolCalls ?? [];
      const updatedTools = existingTools.map((t) =>
        t.callId === event.callId
          ? {
              ...t,
              status: event.ok ? ("completed" as const) : ("failed" as const),
              ...(event.summary ? { resultSummary: event.summary } : {}),
              ...(event.route ? { route: event.route } : {}),
              ...(event.providerId ? { providerId: event.providerId } : {}),
              ...(event.studioUrl ? { studioUrl: event.studioUrl } : {}),
            }
          : t,
      );
      const existingArtifacts = m.artifacts ?? [];
      const nextArtifacts = event.artifact
        ? [...existingArtifacts.filter((a) => a.id !== event.artifact!.id), event.artifact]
        : existingArtifacts;
      return {
        ...m,
        toolCalls: updatedTools,
        ...(nextArtifacts.length > 0 ? { artifacts: nextArtifacts } : {}),
      };
    });
  }
  if (event.type === "turn.completed") {
    return messages.map((m) => (m.messageId === event.messageId ? { ...m, status: "completed" } : m));
  }
  if (event.type === "turn.failed") {
    return messages.map((m) =>
      m.messageId === event.messageId
        ? {
            ...m,
            status: event.code === "ABORTED" ? "aborted" : "failed",
            errorMessage: event.message,
          }
        : m,
    );
  }
  return messages;
}

export function App() {
  const bridge = useMemo(() => createWorkbenchBridge(), []);
  const lang = useMemo(() => resolveInitialLang(), []);
  const copy = COPY_BY_KEY[lang];

  const [themeMode, setThemeMode] = useState<ThemeMode>(() => resolveInitialThemeMode());
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sessionQuery, setSessionQuery] = useState("");
  const [snapshot, setSnapshot] = useState<LocalAgentBootstrapSnapshot | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<readonly LocalAgentMessage[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<LocalAgentProviderId>("pi-byok");
  const [selectedModel, setSelectedModel] = useState<string>("default");
  const [streamingSessionId, setStreamingSessionId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"byoa" | "text" | "media" | "legacy">("byoa");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [returnedToCloudNotice, setReturnedToCloudNotice] = useState(false);
  const activeSessionIdRef = useRef<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const isStreaming = streamingSessionId !== null;

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    const apply = () => {
      const resolved = resolveThemeMode(themeMode);
      document.documentElement.setAttribute("data-od-ui", "");
      document.documentElement.setAttribute("data-theme", resolved);
      document.documentElement.style.colorScheme = resolved;
    };
    apply();
    if (themeMode !== "system" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [themeMode]);

  const loadBootstrap = useCallback(async () => {
    setBootstrapError(null);
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const data = await bridge.bootstrap();
        setSnapshot(data);
        const defaultProvider =
          data.providers.find((p) => p.id === "pi-byok" && p.authStatus === "ready") ??
          data.providers.find((p) => p.authStatus === "ready") ??
          data.providers[0];
        if (defaultProvider) {
          setSelectedProvider(defaultProvider.id);
          setSelectedModel(defaultProvider.models[0]?.id ?? "default");
        }
        const firstSession = data.sessions[0];
        if (firstSession) {
          activeSessionIdRef.current = firstSession.sessionId;
          setActiveSessionId(firstSession.sessionId);
          const detail = await bridge.getSession(firstSession.sessionId);
          if (detail) {
            setMessages(detail.messages);
            setSelectedProvider(detail.session.providerId);
            setSelectedModel(detail.session.model);
          }
        }
        return;
      } catch (error) {
        lastError = error;
        if (attempt < 4) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 400);
          });
        }
      }
    }
    setBootstrapError(lastError instanceof Error ? lastError.message : "Failed to initialize Local Agent workbench");
  }, [bridge]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    const unsub = bridge.subscribe((event) => {
      if (event.type === "turn.started") {
        setStreamingSessionId(event.sessionId);
      }
      if (event.type === "turn.completed" || event.type === "turn.failed") {
        setStreamingSessionId((prev) => (prev === event.sessionId ? null : prev));
      }
      if (event.sessionId !== activeSessionIdRef.current) {
        return;
      }
      setMessages((prev) => applyEventToMessages(prev, event));
    });
    return unsub;
  }, [bridge]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, isStreaming]);

  const activeProviderMeta = useMemo(
    () => snapshot?.providers.find((p) => p.id === selectedProvider) ?? null,
    [snapshot, selectedProvider],
  );

  const activeModelMeta = useMemo(() => {
    const models = activeProviderMeta?.models ?? [{ id: "default", label: "Default" }];
    return models.find((m) => m.id === selectedModel) ?? models[0];
  }, [activeProviderMeta, selectedModel]);

  const activeSession = useMemo(
    () => snapshot?.sessions.find((s) => s.sessionId === activeSessionId) ?? null,
    [snapshot, activeSessionId],
  );

  const filteredSessions = useMemo(() => {
    if (!snapshot) return [];
    const q = sessionQuery.trim().toLowerCase();
    if (!q) return snapshot.sessions;
    return snapshot.sessions.filter(
      (s) => s.title.toLowerCase().includes(q) || s.providerId.toLowerCase().includes(q),
    );
  }, [snapshot, sessionQuery]);

  const configuredByokCount = useMemo(() => {
    if (!snapshot) return 0;
    const textCount = snapshot.textProviders.filter((t) => t.hasApiKey).length;
    const mediaCount = snapshot.mediaProviders.filter((m) => m.hasApiKey).length;
    return textCount + mediaCount;
  }, [snapshot]);

  const patchSnapshot = useCallback((patch: Partial<LocalAgentBootstrapSnapshot>) => {
    setSnapshot((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const handleSelectSession = async (sessionId: string): Promise<void> => {
    setActionError(null);
    activeSessionIdRef.current = sessionId;
    setActiveSessionId(sessionId);
    try {
      const detail = await bridge.getSession(sessionId);
      if (detail && activeSessionIdRef.current === sessionId) {
        setMessages(detail.messages);
        setSelectedProvider(detail.session.providerId);
        setSelectedModel(detail.session.model);
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to load session");
    }
  };

  const handleNewSession = async (): Promise<void> => {
    setActionError(null);
    try {
      const created = await bridge.createSession({
        providerId: selectedProvider,
        model: selectedModel,
      });
      const list = await bridge.listSessions();
      patchSnapshot({ sessions: list });
      activeSessionIdRef.current = created.sessionId;
      setActiveSessionId(created.sessionId);
      setMessages([]);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to create session");
    }
  };

  const handleDeleteSession = async (sessionId: string): Promise<void> => {
    setActionError(null);
    try {
      await bridge.deleteSession(sessionId);
      const list = await bridge.listSessions();
      patchSnapshot({ sessions: list });
      if (activeSessionIdRef.current === sessionId) {
        const next = list[0] ?? null;
        activeSessionIdRef.current = next?.sessionId ?? null;
        setActiveSessionId(next?.sessionId ?? null);
        if (next) {
          const detail = await bridge.getSession(next.sessionId);
          setMessages(detail?.messages ?? []);
        } else {
          setMessages([]);
        }
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to delete session");
    }
  };

  const handleSend = async (rawText: string): Promise<void> => {
    const text = rawText.trim();
    if (!text || isStreaming) return;
    setActionError(null);

    let sessionId = activeSessionIdRef.current;
    try {
      if (!sessionId) {
        const created = await bridge.createSession({
          title: text.slice(0, 48),
          providerId: selectedProvider,
          model: selectedModel,
        });
        sessionId = created.sessionId;
        activeSessionIdRef.current = sessionId;
        setActiveSessionId(sessionId);
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to create session");
      return;
    }

    setStreamingSessionId(sessionId);
    const optimisticUser: LocalAgentMessage = {
      messageId: `pending_u_${String(Date.now())}`,
      sessionId,
      role: "user",
      content: text,
      status: "completed",
      createdAtMs: Date.now(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const sent = await bridge.sendTurn({
        sessionId,
        content: text,
        providerId: selectedProvider,
        model: selectedModel,
      });
      if (activeSessionIdRef.current === sessionId) {
        setMessages((prev) =>
          prev.map((m) => (m.messageId === optimisticUser.messageId ? { ...m, messageId: sent.userMessageId } : m)),
        );
      }
      const list = await bridge.listSessions();
      patchSnapshot({ sessions: list });
    } catch (error) {
      setStreamingSessionId((prev) => (prev === sessionId ? null : prev));
      if (activeSessionIdRef.current === sessionId) {
        setMessages((prev) => [
          ...prev,
          {
            messageId: `err_${String(Date.now())}`,
            sessionId,
            role: "assistant",
            content: "",
            status: "failed",
            errorMessage: error instanceof Error ? error.message : "Failed to send message",
            createdAtMs: Date.now(),
          },
        ]);
      }
    }
  };

  const handleSetRoutingMode = async (next: "byok-first" | "cloud-only"): Promise<void> => {
    if (!snapshot || snapshot.mediaRoutingMode === next) return;
    setActionError(null);
    try {
      const updated = await bridge.updateMediaRouting({ mediaRoutingMode: next });
      patchSnapshot({
        mediaRoutingMode: updated.mediaRoutingMode,
        defaultMediaProviders: updated.defaultMediaProviders,
      });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to update media routing");
    }
  };

  const handleOpenPreview = async (url: string): Promise<void> => {
    setActionError(null);
    try {
      const res = await bridge.openStudioPreview(url);
      if (res.opened) {
        setPreviewUrl(url);
      } else {
        setActionError("Blocked unsupported Studio preview URL");
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to open Studio preview");
    }
  };

  const handleClosePreview = async (): Promise<void> => {
    setActionError(null);
    try {
      await bridge.closeStudioPreview();
      setPreviewUrl(null);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to close Studio preview");
    }
  };

  const handleReturnCloud = async (): Promise<void> => {
    setActionError(null);
    try {
      const res = await bridge.setMode("cloud");
      if (bridge.isDemo && res.mode === "cloud") {
        setReturnedToCloudNotice(true);
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to switch mode");
    }
  };

  const openSettingsAt = (nextTab: "byoa" | "text" | "media" | "legacy"): void => {
    setSettingsTab(nextTab);
    setSettingsOpen(true);
  };

  const handleProviderSelect = (nextId: LocalAgentProviderId): void => {
    setSelectedProvider(nextId);
    const prov = snapshot?.providers.find((p) => p.id === nextId);
    if (prov?.models[0]) {
      setSelectedModel(prov.models[0].id);
    }
  };

  if (!snapshot) {
    if (bootstrapError) {
      return (
        <div className="la-workspace" style={{ alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ maxWidth: 460, width: "100%", display: "flex", flexDirection: "column", gap: 12 }}>
            <Alert variant="error" title={copy.topbar.title} description={bootstrapError} />
            <div className="la-row-actions">
              <Button variant="primary" size="sm" onClick={() => void loadBootstrap()}>
                {copy.chat.retry}
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="la-workspace" style={{ alignItems: "center", justifyContent: "center" }}>
        <ThinkingStatus label={copy.chat.thinking}>{copy.topbar.title}</ThinkingStatus>
      </div>
    );
  }

  const showLegacyBanner =
    !snapshot.legacyScan.dismissed &&
    (snapshot.legacyScan.mediaEntries.length > 0 || snapshot.legacyScan.textHints.length > 0);

  const starters = [
    { icon: <RiSparkling2Line size={15} />, label: copy.chat.starterGame, prompt: copy.chat.starterGamePrompt },
    { icon: <RiVideoLine size={15} />, label: copy.chat.starterTv, prompt: copy.chat.starterTvPrompt },
    { icon: <RiImageLine size={15} />, label: copy.chat.starterImage, prompt: copy.chat.starterImagePrompt },
    { icon: <RiCloudLine size={15} />, label: copy.chat.starterBalance, prompt: copy.chat.starterBalancePrompt },
  ];

  const byoaProviders = snapshot.providers.filter((p) => p.kind === "byoa-cli");
  const byokProviders = snapshot.providers.filter((p) => p.kind === "byok-builtin");
  const renderStatusDot = (status: string) =>
    status === "ready" ? (
      <Badge dot variant="success" size="sm" />
    ) : status === "needs-key" ? (
      <Badge dot variant="warning" size="sm" />
    ) : (
      <span className="la-dot-idle" aria-hidden="true" />
    );

  const composerTools = (
    <div className="la-prompt-tools">
      {/* Official open-design-ui Dropdown: Engine Selector */}
      <Dropdown>
        <DropdownTrigger
          render={
            <Button variant="ghost" size="sm" className="la-picker-trigger">
              {renderStatusDot(activeProviderMeta?.authStatus ?? "not-installed")}
              <span className="la-picker-label">{activeProviderMeta?.label ?? selectedProvider}</span>
              <RiArrowDownSLine size={14} />
            </Button>
          }
        />
        <DropdownContent placement="top-start" className="la-dropdown-panel">
          <DropdownRadioGroup
            value={selectedProvider}
            onValueChange={(val) => handleProviderSelect(val as LocalAgentProviderId)}
          >
            {byoaProviders.length > 0 && (
              <DropdownGroup>
                <DropdownGroupLabel>{copy.chat.engineGroupByoa}</DropdownGroupLabel>
                {byoaProviders.map((p) => (
                  <DropdownRadioItem
                    key={p.id}
                    value={p.id}
                    icon={renderStatusDot(p.authStatus)}
                  >
                    {p.label}
                  </DropdownRadioItem>
                ))}
              </DropdownGroup>
            )}
            {byokProviders.length > 0 && (
              <>
                <DropdownSeparator />
                <DropdownGroup>
                  <DropdownGroupLabel>{copy.chat.engineGroupByok}</DropdownGroupLabel>
                  {byokProviders.map((p) => (
                    <DropdownRadioItem
                      key={p.id}
                      value={p.id}
                      icon={renderStatusDot(p.authStatus)}
                    >
                      {p.label}
                    </DropdownRadioItem>
                  ))}
                </DropdownGroup>
              </>
            )}
          </DropdownRadioGroup>
          <DropdownSeparator />
          <DropdownItem icon={<RiSettings3Line size={14} />} onClick={() => openSettingsAt("byoa")}>
            {copy.chat.openEngineSettings}
          </DropdownItem>
        </DropdownContent>
      </Dropdown>

      {/* Official open-design-ui Dropdown: Model Selector */}
      <Dropdown>
        <DropdownTrigger
          render={
            <Button variant="ghost" size="sm" className="la-picker-trigger">
              <span className="la-picker-label">{activeModelMeta?.label ?? selectedModel}</span>
              <RiArrowDownSLine size={14} />
            </Button>
          }
        />
        <DropdownContent placement="top-start" className="la-dropdown-panel">
          <DropdownGroup>
            <DropdownGroupLabel>{copy.chat.modelGroupLabel}</DropdownGroupLabel>
            <DropdownRadioGroup value={selectedModel} onValueChange={(val) => setSelectedModel(String(val))}>
              {(activeProviderMeta?.models ?? [{ id: "default", label: "Default" }]).map((m) => (
                <DropdownRadioItem key={m.id} value={m.id}>
                  {m.label}
                </DropdownRadioItem>
              ))}
            </DropdownRadioGroup>
          </DropdownGroup>
        </DropdownContent>
      </Dropdown>

      {/* Official open-design-ui Dropdown: Multimodal Routing Policy */}
      <Dropdown>
        <DropdownTrigger
          render={
            <Button variant="ghost" size="sm" className="la-picker-trigger">
              <RiCpuLine size={14} />
              <span>
                {snapshot.mediaRoutingMode === "byok-first"
                  ? copy.chat.routingByokFirst
                  : copy.chat.routingCloudOnly}
              </span>
              <RiArrowDownSLine size={14} />
            </Button>
          }
        />
        <DropdownContent placement="top-start" className="la-dropdown-panel">
          <DropdownGroup>
            <DropdownGroupLabel>{copy.chat.routingGroupLabel}</DropdownGroupLabel>
            <DropdownRadioGroup
              value={snapshot.mediaRoutingMode}
              onValueChange={(val) => void handleSetRoutingMode(val as "byok-first" | "cloud-only")}
            >
              <DropdownRadioItem value="byok-first">{copy.chat.routingByokFirst}</DropdownRadioItem>
              <DropdownRadioItem value="cloud-only">{copy.chat.routingCloudOnly}</DropdownRadioItem>
            </DropdownRadioGroup>
          </DropdownGroup>
          <DropdownSeparator />
          <DropdownItem icon={<RiImageLine size={14} />} onClick={() => openSettingsAt("media")}>
            {copy.chat.openMediaSettings}
          </DropdownItem>
        </DropdownContent>
      </Dropdown>

      {isStreaming && (
        <Button
          variant="danger"
          size="xs"
          icon={<RiStopCircleLine size={14} />}
          onClick={() => void bridge.abortTurn()}
        >
          {copy.chat.stop}
        </Button>
      )}
    </div>
  );

  const renderArtifactCard = (artifact: LocalAgentArtifact) => (
    <div key={artifact.id} className="la-artifact-card">
      {artifact.previewUrl && artifact.kind === "image" && (
        <img className="la-artifact-img" src={artifact.previewUrl} alt={artifact.title} />
      )}
      <div className="la-artifact-body">
        <div className="la-section-row-head">
          <Text size="sm" strong>
            {artifact.title}
          </Text>
          {artifact.route && (
            <Text size="xs" code tone={artifact.route === "byok-media" ? "success" : "muted"}>
              {artifact.route === "byok-media" ? copy.chat.routeByok : copy.chat.routeCloudMcp}
            </Text>
          )}
        </div>
        {artifact.localPath && (
          <Text size="xs" tone="muted" ellipsis>
            {artifact.localPath}
          </Text>
        )}
        {artifact.studioUrl && (
          <div className="la-row-actions">
            <Button
              variant="secondary"
              size="xs"
              icon={<RiLayoutRightLine size={13} />}
              onClick={() => void handleOpenPreview(artifact.studioUrl!)}
            >
              {copy.chat.openPreview}
            </Button>
            <Button
              variant="ghost"
              size="xs"
              icon={<RiExternalLinkLine size={13} />}
              onClick={() => void bridge.openExternalUrl(artifact.studioUrl!)}
            >
              {copy.chat.openExternal}
            </Button>
          </div>
        )}
      </div>
    </div>
  );

  const renderToolProgress = (toolCalls: readonly LocalAgentToolCall[]) => {
    const steps = toolCalls.map((tc) => ({
      id: tc.callId,
      title: `${tc.name}${tc.route ? ` · ${tc.route === "byok-media" ? copy.chat.routeByok : tc.route === "cloud-mcp" ? copy.chat.routeCloudMcp : copy.chat.routeLocal}` : ""}`,
      status:
        tc.status === "running"
          ? ("running" as const)
          : ("done" as const),
      details: (
        <div className="la-tool-detail-mono">
          {tc.resultSummary || tc.argsSummary || tc.status}
        </div>
      ),
    }));
    return (
      <div className="la-task-wrap">
        <TaskProgress
          steps={steps}
          labels={{
            done: copy.chat.stepDone,
            running: copy.chat.stepRunning,
            pending: copy.chat.stepPending,
          }}
        />
      </div>
    );
  };

  return (
    <TooltipProvider delay={250}>
      <div className="la-workspace">
        {/* Left Navigation Sidebar — Quiet Open Design Shell */}
        {sidebarOpen && (
          <aside className="la-sidebar">
            <div className="la-sidebar-header">
              <div className="la-brand-lockup">
                <OpenDesignMark className="la-brand-svg" />
                <span className="la-brand-name">{copy.topbar.brandName}</span>
                <Text size="xs" code tone="muted" className="la-brand-tag">
                  {copy.topbar.localBadge}
                </Text>
              </div>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={copy.topbar.collapseSidebar}
                      icon={<RiSideBarLine size={15} />}
                      onClick={() => setSidebarOpen(false)}
                    />
                  }
                />
                <TooltipContent placement="right">{copy.topbar.collapseSidebar}</TooltipContent>
              </Tooltip>
            </div>

            <div className="la-sidebar-actions">
              <Button
                variant="outline"
                size="md"
                className="la-new-session-btn"
                icon={<RiAddLine size={16} />}
                onClick={() => void handleNewSession()}
              >
                {copy.topbar.newSession}
              </Button>
              <Input
                size="small"
                placeholder={copy.sidebar.searchPlaceholder}
                prefix={<RiSearchLine size={14} />}
                value={sessionQuery}
                onValueChange={setSessionQuery}
              />
            </div>

            <div className="la-section-head">
              <Text size="xs" tone="muted">
                {copy.sidebar.sessionsTitle}
              </Text>
              <Text size="xs" tone="muted">
                {String(snapshot.sessions.length)}
              </Text>
            </div>

            <div className="la-session-list">
              {filteredSessions.length === 0 ? (
                <div className="la-session-empty">
                  <Text size="xs" tone="muted">
                    {snapshot.sessions.length === 0
                      ? copy.sidebar.emptySessions
                      : copy.sidebar.noMatchingSessions}
                  </Text>
                </div>
              ) : (
                filteredSessions.map((session) => (
                  <div
                    key={session.sessionId}
                    className="la-session-row"
                    data-active={session.sessionId === activeSessionId ? "true" : undefined}
                    role="button"
                    tabIndex={0}
                    onClick={() => void handleSelectSession(session.sessionId)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        void handleSelectSession(session.sessionId);
                      }
                    }}
                  >
                    <div className="la-session-row-body">
                      <span className="la-session-row-title">{session.title}</span>
                      <span className="la-session-row-sub">
                        {session.providerId} · {session.model}
                      </span>
                    </div>
                    <div
                      className="la-session-row-menu"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Dropdown>
                        <DropdownTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="xs"
                              aria-label={copy.sidebar.moreActions}
                              icon={<RiMore2Line size={14} />}
                            />
                          }
                        />
                        <DropdownContent placement="bottom-end" density="compact">
                          <DropdownItem
                            tone="danger"
                            icon={<RiDeleteBin6Line size={14} />}
                            onClick={() => void handleDeleteSession(session.sessionId)}
                          >
                            {copy.sidebar.deleteSession}
                          </DropdownItem>
                        </DropdownContent>
                      </Dropdown>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Quiet Bottom Utility Stack */}
            <div className="la-sidebar-footer">
              <Divider />

              <Button
                variant="ghost"
                size="sm"
                className="la-rail-btn"
                onClick={() => openSettingsAt("byoa")}
              >
                <Badge dot variant={snapshot.cloudMcp.connected ? "success" : "warning"} size="sm" />
                <span className="la-rail-btn-label">
                  {snapshot.cloudMcp.connected
                    ? `${copy.topbar.mcpConnected}${snapshot.cloudMcp.toolCount ? ` (${String(snapshot.cloudMcp.toolCount)})` : ""}`
                    : copy.topbar.mcpDisconnected}
                </span>
              </Button>

              <Button
                variant="ghost"
                size="sm"
                className="la-rail-btn"
                icon={<RiSettings3Line size={15} />}
                onClick={() => openSettingsAt("text")}
              >
                <span className="la-rail-btn-label">{copy.topbar.byokSettings}</span>
                {configuredByokCount > 0 && <Badge count={configuredByokCount} variant="neutral" size="sm" />}
              </Button>

              {showLegacyBanner && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="la-rail-btn"
                  icon={<RiDownloadCloud2Line size={15} />}
                  onClick={() => openSettingsAt("legacy")}
                >
                  <span className="la-rail-btn-label">{copy.topbar.legacyImportBadge}</span>
                  <Badge dot variant="info" size="sm" />
                </Button>
              )}

              <Button
                variant="ghost"
                size="sm"
                className="la-rail-btn"
                icon={<RiArrowLeftLine size={15} />}
                onClick={() => void handleReturnCloud()}
              >
                <span className="la-rail-btn-label">{copy.topbar.returnCloud}</span>
              </Button>

              <div className="la-sidebar-bottom-bar">
                <Text size="xs" tone="muted">
                  {copy.topbar.appearance}
                </Text>
                <DarkMode
                  size="sm"
                  value={themeMode}
                  onValueChange={(nextMode) => setThemeMode(nextMode)}
                  labels={{
                    system: copy.topbar.themeSystem,
                    light: copy.topbar.themeLight,
                    dark: copy.topbar.themeDark,
                  }}
                />
              </div>
            </div>
          </aside>
        )}

        {/* Main Workspace Surface */}
        <main className="la-main">
          {/* Minimal Contextual Header */}
          <header className="la-canvas-header" data-bordered={messages.length > 0 ? "true" : undefined}>
            <div className="la-canvas-header-left">
              {!sidebarOpen && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={copy.topbar.expandSidebar}
                        icon={<RiSideBarLine size={15} />}
                        onClick={() => setSidebarOpen(true)}
                      />
                    }
                  />
                  <TooltipContent placement="bottom">{copy.topbar.expandSidebar}</TooltipContent>
                </Tooltip>
              )}
              {messages.length > 0 && activeSession && (
                <Text size="sm" strong ellipsis>
                  {activeSession.title}
                </Text>
              )}
            </div>

            <div className="la-canvas-header-right">
              {previewUrl ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<RiCloseLine size={14} />}
                  onClick={() => void handleClosePreview()}
                >
                  {copy.topbar.closeStudioPreview}
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<RiLayoutRightLine size={14} />}
                  onClick={() => void handleOpenPreview("https://apps.open-design.ai/")}
                >
                  {copy.topbar.openStudioPreview}
                </Button>
              )}
              {!sidebarOpen && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<RiSettings3Line size={14} />}
                  onClick={() => openSettingsAt("text")}
                >
                  {copy.topbar.byokSettings}
                </Button>
              )}
            </div>
          </header>

          {actionError && (
            <div className="la-banner-wrap">
              <div className="la-banner-inner">
                <Alert
                  variant="error"
                  compact
                  closable
                  onClose={() => setActionError(null)}
                  description={actionError}
                />
              </div>
            </div>
          )}

          {returnedToCloudNotice && (
            <div className="la-banner-wrap">
              <div className="la-banner-inner">
                <Alert
                  variant="neutral"
                  compact
                  closable
                  onClose={() => setReturnedToCloudNotice(false)}
                  description={copy.menu.switchToCloud}
                />
              </div>
            </div>
          )}

          {showLegacyBanner && (
            <div className="la-banner-wrap">
              <div className="la-banner-inner">
                <Alert
                  variant="neutral"
                  icon={<RiDownloadCloud2Line size={16} />}
                  title={copy.legacyBanner.title}
                  description={copy.legacyBanner.subtitle}
                  closable
                  onClose={async () => {
                    try {
                      const summary = await bridge.dismissLegacy();
                      patchSnapshot({ legacyScan: summary });
                    } catch (error) {
                      setActionError(error instanceof Error ? error.message : "Failed to dismiss banner");
                    }
                  }}
                  action={
                    <div className="la-row-actions">
                      <Button
                        variant="primary"
                        size="xs"
                        onClick={async () => {
                          try {
                            await bridge.importLegacyScan();
                            await loadBootstrap();
                          } catch (error) {
                            setActionError(error instanceof Error ? error.message : "Failed to import legacy config");
                          }
                        }}
                      >
                        {copy.legacyBanner.importNow}
                      </Button>
                      <Button variant="outline" size="xs" onClick={() => openSettingsAt("legacy")}>
                        {copy.legacyBanner.openWizard}
                      </Button>
                    </div>
                  }
                />
              </div>
            </div>
          )}

          {messages.length === 0 ? (
            /* Empty / New Session Centered Open Design Hero */
            <div className="la-hero-stage">
              <div className="la-hero-inner">
                <div className="la-hero-head">
                  <OpenDesignMark className="la-hero-mark" />
                  <Title level={2}>{copy.chat.welcomeTitle}</Title>
                  <Paragraph tone="muted">{copy.chat.welcomeSubtitle}</Paragraph>
                </div>

                <div className="la-prompt-wrap">
                  <PromptInput
                    mode="page"
                    placeholder={copy.chat.placeholder}
                    disabled={isStreaming}
                    onSend={(msg) => void handleSend(msg)}
                    tools={composerTools}
                    labels={{ send: copy.chat.send }}
                  />
                </div>

                <div className="la-starter-row">
                  {starters.map((s) => (
                    <Button
                      key={s.label}
                      variant="outline"
                      size="sm"
                      icon={s.icon}
                      disabled={isStreaming}
                      onClick={() => void handleSend(s.prompt)}
                    >
                      {s.label}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            /* Active Conversation Stream + Docked PromptInput */
            <>
              <div className="la-chat-scroll">
                <div className="la-chat-inner">
                  {messages.map((msg) =>
                    msg.role === "user" ? (
                      <div key={msg.messageId} className="la-msg-user">
                        <div className="la-msg-user-bubble">{msg.content}</div>
                      </div>
                    ) : (
                      <div key={msg.messageId} className="la-msg-assistant">
                        <div className="la-msg-assistant-head">
                          {activeProviderMeta?.kind === "byoa-cli" ? (
                            <RiTerminalBoxLine size={14} />
                          ) : (
                            <RiRobot2Line size={14} />
                          )}
                          <Text size="xs" strong>
                            {activeProviderMeta?.label ?? selectedProvider}
                          </Text>
                          {msg.status === "streaming" && <Badge dot variant="brand" size="sm" />}
                        </div>

                        {msg.reasoning && (
                          <ThinkingStatus label={copy.chat.thinking}>{msg.reasoning}</ThinkingStatus>
                        )}

                        {msg.toolCalls && msg.toolCalls.length > 0 && renderToolProgress(msg.toolCalls)}

                        {msg.content && <div className="la-msg-prose">{msg.content}</div>}

                        {msg.status === "streaming" && !msg.content && (
                          <ThinkingStatus label={copy.chat.thinking}>{copy.chat.thinking}</ThinkingStatus>
                        )}

                        {msg.artifacts && msg.artifacts.length > 0 && (
                          <div className="la-artifact-grid">{msg.artifacts.map(renderArtifactCard)}</div>
                        )}

                        {msg.status === "failed" && msg.errorMessage && (
                          <Alert variant="error" compact description={`${copy.chat.errorPrefix}${msg.errorMessage}`} />
                        )}
                        {msg.status === "aborted" && (
                          <Alert variant="warning" compact description={copy.chat.aborted} />
                        )}
                      </div>
                    ),
                  )}
                  <div ref={chatEndRef} />
                </div>
              </div>

              <div className="la-composer-dock">
                <div className="la-prompt-wrap">
                  <PromptInput
                    mode="page"
                    placeholder={copy.chat.placeholder}
                    disabled={isStreaming}
                    onSend={(msg) => void handleSend(msg)}
                    tools={composerTools}
                    labels={{ send: copy.chat.send }}
                  />
                </div>
              </div>
            </>
          )}
        </main>

        {/* Standalone Demo Split Studio Preview (in real Electron this is a native WebContentsView sharing Session) */}
        {bridge.isDemo && previewUrl && (
          <section className="la-split-preview">
            <div className="la-split-preview-bar">
              <Text size="xs" tone="muted" ellipsis>
                {previewUrl}
              </Text>
              <Button
                variant="ghost"
                size="xs"
                aria-label={copy.topbar.closeStudioPreview}
                icon={<RiCloseLine size={14} />}
                onClick={() => void handleClosePreview()}
              />
            </div>
            <div className="la-split-preview-body">
              <Alert
                variant="success"
                title="Shared-Session Cloud Studio Preview"
                description="In Electron Desktop this right pane renders a live WebContentsView reusing win.webContents.session (zero double sign-in)."
              />
              <div className="la-section-panel">
                <Text size="sm" strong>
                  GAME Studio · Neon Runner 2D
                </Text>
                <Text size="xs" tone="muted">
                  Origin: {previewUrl}
                </Text>
                <div className="la-row-actions">
                  <Text size="xs" code tone="success">
                    Session Cookie Shared
                  </Text>
                  <Text size="xs" code tone="muted">
                    MCP Sync Active
                  </Text>
                </div>
              </div>
            </div>
          </section>
        )}

        <SettingsModal
          open={settingsOpen}
          initialTab={settingsTab}
          onClose={() => setSettingsOpen(false)}
          snapshot={snapshot}
          bridge={bridge}
          copy={copy}
          onSnapshotPatch={patchSnapshot}
          onRefreshAll={loadBootstrap}
        />
      </div>
    </TooltipProvider>
  );
}
