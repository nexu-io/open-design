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
import { Button } from "open-design-ui/button";
import {
  RiAddLine,
  RiArrowLeftLine,
  RiCloseLine,
  RiCloudLine,
  RiCpuLine,
  RiDeleteBin6Line,
  RiDownloadCloud2Line,
  RiExternalLinkLine,
  RiImageLine,
  RiLayoutRightLine,
  RiMoonLine,
  RiRobot2Line,
  RiSendPlane2Fill,
  RiSettings3Line,
  RiShieldKeyholeLine,
  RiSparkling2Line,
  RiStopCircleLine,
  RiSunLine,
  RiTerminalBoxLine,
  RiVideoLine,
} from "open-design-ui/icons";
import { ThinkingStatus } from "open-design-ui/thinking-status";
import localAgentCopy from "../src/i18n/local-agent.json" with { type: "json" };
import { createWorkbenchBridge } from "./bridge.js";
import { SettingsModal } from "./SettingsModal.js";

const COPY_BY_KEY = {
  zh: localAgentCopy.zh,
  en: localAgentCopy.en,
} as const;

function resolveInitialLang(): keyof typeof COPY_BY_KEY {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("lang");
  return raw === "en" ? "en" : "zh";
}

function resolveInitialTheme(): "light" | "dark" {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("theme");
  if (raw === "dark" || raw === "light") return raw;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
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

  const [theme, setTheme] = useState<"light" | "dark">(() => resolveInitialTheme());
  const [snapshot, setSnapshot] = useState<LocalAgentBootstrapSnapshot | null>(null);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<readonly LocalAgentMessage[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<LocalAgentProviderId>("pi-byok");
  const [selectedModel, setSelectedModel] = useState<string>("default");
  const [composerText, setComposerText] = useState("");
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
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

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

  const handleSend = async (overrideText?: string): Promise<void> => {
    const text = (overrideText ?? composerText).trim();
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

    setComposerText("");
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

  const handleToggleRouting = async (): Promise<void> => {
    if (!snapshot) return;
    setActionError(null);
    try {
      const next = snapshot.mediaRoutingMode === "byok-first" ? "cloud-only" : "byok-first";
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

  if (!snapshot) {
    if (bootstrapError) {
      return (
        <div className="la-shell" style={{ alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ maxWidth: 480, width: "100%", display: "flex", flexDirection: "column", gap: 12 }}>
            <Alert variant="error" title={copy.topbar.title} description={bootstrapError} />
            <div className="la-row-actions">
              <Button variant="primary" size="sm" onClick={() => void loadBootstrap()}>
                Retry
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="la-shell" style={{ alignItems: "center", justifyContent: "center" }}>
        <ThinkingStatus label={copy.chat.thinking}>{copy.topbar.title}</ThinkingStatus>
      </div>
    );
  }

  const showLegacyBanner =
    !snapshot.legacyScan.dismissed &&
    (snapshot.legacyScan.mediaEntries.length > 0 || snapshot.legacyScan.textHints.length > 0);

  const starters = [
    { icon: <RiSparkling2Line size={16} />, text: copy.chat.starterGame },
    { icon: <RiVideoLine size={16} />, text: copy.chat.starterTv },
    { icon: <RiImageLine size={16} />, text: copy.chat.starterImage },
    { icon: <RiCloudLine size={16} />, text: copy.chat.starterBalance },
  ];

  const renderArtifactCard = (artifact: LocalAgentArtifact) => (
    <div key={artifact.id} className="la-artifact-card">
      {artifact.previewUrl && artifact.kind === "image" && (
        <img className="la-artifact-img" src={artifact.previewUrl} alt={artifact.title} />
      )}
      <div className="la-artifact-body">
        <div className="la-row-actions" style={{ justifyContent: "space-between" }}>
          <span className="la-artifact-title">{artifact.title}</span>
          {artifact.route && (
            <span className={`la-pill ${artifact.route === "byok-media" ? "la-pill-brand" : "la-pill-info"}`}>
              {artifact.route === "byok-media" ? copy.chat.routeByok : copy.chat.routeCloudMcp}
            </span>
          )}
        </div>
        {artifact.localPath && <div className="la-artifact-sub">{artifact.localPath}</div>}
        {artifact.studioUrl && (
          <div className="la-artifact-actions">
            <Button
              variant="primary"
              size="xs"
              icon={<RiLayoutRightLine size={13} />}
              onClick={() => void handleOpenPreview(artifact.studioUrl!)}
            >
              {copy.chat.openPreview}
            </Button>
            <Button
              variant="outline"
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

  return (
    <div className="la-shell">
      {/* Topbar */}
      <header className="la-topbar">
        <div className="la-topbar-left">
          <div className="la-brand">
            <span className="la-brand-mark">OD</span>
            <span className="la-brand-title">{copy.topbar.title}</span>
          </div>

          <button
            type="button"
            className={`la-pill la-pill-btn ${snapshot.cloudMcp.connected ? "la-pill-brand" : "la-pill-warning"}`}
            onClick={() => openSettingsAt("byoa")}
          >
            <span className={`la-dot ${snapshot.cloudMcp.connected ? "la-dot-ok" : "la-dot-warn"}`} />
            {snapshot.cloudMcp.connected
              ? `${copy.topbar.mcpConnected}${snapshot.cloudMcp.toolCount ? ` (${String(snapshot.cloudMcp.toolCount)})` : ""}`
              : copy.topbar.mcpDisconnected}
          </button>

          {showLegacyBanner && (
            <button
              type="button"
              className="la-pill la-pill-btn la-pill-info"
              onClick={() => openSettingsAt("legacy")}
            >
              <RiDownloadCloud2Line size={13} />
              {copy.topbar.legacyImportBadge}
            </button>
          )}
        </div>

        <div className="la-topbar-right">
          <Button
            variant="outline"
            size="sm"
            icon={<RiSettings3Line size={15} />}
            onClick={() => openSettingsAt("text")}
          >
            {copy.topbar.byokSettings}
          </Button>

          {previewUrl ? (
            <Button
              variant="secondary"
              size="sm"
              icon={<RiCloseLine size={15} />}
              onClick={() => void handleClosePreview()}
            >
              {copy.topbar.closeStudioPreview}
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              icon={<RiLayoutRightLine size={15} />}
              onClick={() => void handleOpenPreview("https://apps.open-design.ai/")}
            >
              {copy.topbar.openStudioPreview}
            </Button>
          )}

          <Button
            variant="ghost"
            size="sm"
            aria-label="Toggle theme"
            icon={theme === "dark" ? <RiSunLine size={15} /> : <RiMoonLine size={15} />}
            onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
          />

          <Button
            variant="primary"
            size="sm"
            icon={<RiArrowLeftLine size={15} />}
            onClick={() => void handleReturnCloud()}
          >
            {copy.topbar.returnCloud}
          </Button>
        </div>
      </header>

      {/* Main Split Body */}
      <div className="la-body">
        {/* Left Session Sidebar */}
        <aside className="la-sidebar">
          <Button
            variant="primary"
            size="md"
            icon={<RiAddLine size={16} />}
            onClick={() => void handleNewSession()}
            style={{ width: "100%" }}
          >
            {copy.topbar.newSession}
          </Button>

          <div className="la-section-label">
            <span>{copy.sidebar.sessionsTitle}</span>
            <span>{String(snapshot.sessions.length)}</span>
          </div>

          <div className="la-session-list">
            {snapshot.sessions.length === 0 ? (
              <div style={{ fontSize: 12, color: "var(--od-dim)", padding: "8px 6px" }}>
                {copy.sidebar.emptySessions}
              </div>
            ) : (
              snapshot.sessions.map((session) => (
                <div
                  key={session.sessionId}
                  className={`la-session-item ${session.sessionId === activeSessionId ? "active" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => void handleSelectSession(session.sessionId)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") void handleSelectSession(session.sessionId);
                  }}
                >
                  <div className="la-session-meta">
                    <div className="la-session-title">{session.title}</div>
                    <div className="la-session-sub">
                      {session.providerId} · {session.model}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="la-session-del"
                    aria-label={copy.sidebar.deleteSession}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteSession(session.sessionId);
                    }}
                  >
                    <RiDeleteBin6Line size={14} />
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="la-engine-panel">
            <div className="la-section-label">
              <span>{copy.sidebar.providersTitle}</span>
            </div>
            {snapshot.providers.map((p) => (
              <div key={p.id} className="la-engine-row">
                <span className="la-engine-name">
                  <span
                    className={`la-dot ${p.authStatus === "ready" ? "la-dot-ok" : p.authStatus === "needs-key" ? "la-dot-warn" : "la-dot-muted"}`}
                  />
                  {p.label}
                </span>
                <span className="la-engine-tag">
                  {p.authStatus === "ready"
                    ? copy.settings.cliReady
                    : p.authStatus === "needs-key"
                      ? copy.settings.cliNeedsKey
                      : copy.settings.cliMissing}
                </span>
              </div>
            ))}
          </div>
        </aside>

        {/* Center Chat Stream */}
        <main className="la-main">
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

          <div className="la-chat-scroll">
            {messages.length === 0 ? (
              <div className="la-welcome">
                <div className="la-welcome-hero">
                  <span className="la-welcome-badge">
                    <RiShieldKeyholeLine size={14} />
                    BYOA + Local BYOK · OS Keychain Encrypted
                  </span>
                  <h1 className="la-welcome-title">{copy.chat.welcomeTitle}</h1>
                  <p className="la-welcome-sub">{copy.chat.welcomeSubtitle}</p>
                </div>

                <div className="la-starter-grid">
                  {starters.map((s) => (
                    <button
                      key={s.text}
                      type="button"
                      className="la-starter-card"
                      onClick={() => void handleSend(s.text)}
                    >
                      <span className="la-starter-icon">{s.icon}</span>
                      <span>{s.text}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="la-chat-inner">
                {messages.map((msg) =>
                  msg.role === "user" ? (
                    <div key={msg.messageId} className="la-msg la-msg-user">
                      <div className="la-msg-user-bubble">{msg.content}</div>
                    </div>
                  ) : (
                    <div key={msg.messageId} className="la-msg la-msg-assistant">
                      <div className="la-msg-assistant-card">
                        <div className="la-msg-header">
                          <span className="la-row-actions">
                            <RiRobot2Line size={14} />
                            <strong>{activeProviderMeta?.label ?? selectedProvider}</strong>
                          </span>
                          <span>{msg.status}</span>
                        </div>

                        {msg.reasoning && (
                          <ThinkingStatus label="Reasoning Trace">{msg.reasoning}</ThinkingStatus>
                        )}

                        {msg.toolCalls && msg.toolCalls.length > 0 && (
                          <div className="la-tool-list">
                            {msg.toolCalls.map((tc) => (
                              <div key={tc.callId} className="la-tool-card">
                                <div className="la-tool-head">
                                  <span className="la-tool-name">
                                    <RiTerminalBoxLine size={13} />
                                    {tc.name}
                                  </span>
                                  <div className="la-row-actions">
                                    {tc.route && (
                                      <span
                                        className={`la-pill ${tc.route === "byok-media" ? "la-pill-brand" : tc.route === "cloud-mcp" ? "la-pill-info" : ""}`}
                                      >
                                        {tc.route === "byok-media"
                                          ? copy.chat.routeByok
                                          : tc.route === "cloud-mcp"
                                            ? copy.chat.routeCloudMcp
                                            : copy.chat.routeLocal}
                                      </span>
                                    )}
                                    <span className="la-pill">{tc.status}</span>
                                  </div>
                                </div>
                                {tc.resultSummary && <div className="la-tool-summary">{tc.resultSummary}</div>}
                              </div>
                            ))}
                          </div>
                        )}

                        {msg.content && <div className="la-msg-content">{msg.content}</div>}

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
                    </div>
                  ),
                )}
                <div ref={chatEndRef} />
              </div>
            )}
          </div>

          {/* Composer */}
          <div className="la-composer-wrap">
            <div className="la-composer-box">
              <textarea
                className="la-composer-textarea"
                placeholder={copy.chat.placeholder}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
              />
              <div className="la-composer-bar">
                <div className="la-composer-controls">
                  <select
                    className="la-select"
                    aria-label="Local Agent Provider"
                    value={selectedProvider}
                    onChange={(e) => {
                      const nextId = e.target.value as LocalAgentProviderId;
                      setSelectedProvider(nextId);
                      const prov = snapshot.providers.find((p) => p.id === nextId);
                      if (prov?.models[0]) setSelectedModel(prov.models[0].id);
                    }}
                  >
                    {snapshot.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>

                  <select
                    className="la-select"
                    aria-label="Model"
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                  >
                    {(activeProviderMeta?.models ?? [{ id: "default", label: "Default" }]).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    className={`la-pill la-pill-btn ${snapshot.mediaRoutingMode === "byok-first" ? "la-pill-brand" : ""}`}
                    onClick={() => void handleToggleRouting()}
                  >
                    <RiCpuLine size={13} />
                    {snapshot.mediaRoutingMode === "byok-first"
                      ? copy.chat.routingByokFirst
                      : copy.chat.routingCloudOnly}
                  </button>
                </div>

                <div className="la-row-actions">
                  {isStreaming ? (
                    <Button
                      variant="danger"
                      size="sm"
                      icon={<RiStopCircleLine size={15} />}
                      onClick={() => void bridge.abortTurn()}
                    >
                      {copy.chat.stop}
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!composerText.trim()}
                      icon={<RiSendPlane2Fill size={14} />}
                      onClick={() => void handleSend()}
                    >
                      {copy.chat.send}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </main>

        {/* Standalone Demo Split Studio Preview (in real Electron this is a native WebContentsView sharing Session) */}
        {bridge.isDemo && previewUrl && (
          <section className="la-split-preview">
            <div className="la-split-preview-bar">
              <span className="la-artifact-sub">{previewUrl}</span>
              <Button variant="ghost" size="xs" icon={<RiCloseLine size={14} />} onClick={() => void handleClosePreview()} />
            </div>
            <div className="la-split-preview-body">
              <Alert
                variant="success"
                title="Shared-Session Cloud Studio Preview"
                description="In Electron Desktop this right pane renders a live WebContentsView reusing win.webContents.session (zero double sign-in)."
              />
              <div className="la-settings-card">
                <div className="la-artifact-title">GAME Studio · Neon Runner 2D</div>
                <div className="la-artifact-sub">Origin: {previewUrl}</div>
                <div className="la-row-actions">
                  <span className="la-pill la-pill-brand">Session Cookie Shared</span>
                  <span className="la-pill la-pill-info">MCP Sync Active</span>
                </div>
              </div>
            </div>
          </section>
        )}
      </div>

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
  );
}
