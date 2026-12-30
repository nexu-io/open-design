import { Button } from 'open-design-ui/button';
import {
  RiAddLine,
  RiArrowUpLine,
  RiCheckboxBlankFill,
  RiCloudLine,
  RiComputerLine,
  RiExternalLinkLine,
  RiPlugLine,
  RiSettings3Line,
} from 'open-design-ui/icons';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../components/ui/cn';
import { Select } from '../components/ui/Select';
import { Tooltip } from '../components/ui/Tooltip';
import { useLocalAgentCopy } from './useLocalAgentCopy';
import {
  abortDesktopLocalTurn,
  connectDesktopCloudMcp,
  createDesktopLocalSession,
  fetchDesktopLocalMediaBlobUrl,
  getDesktopLocalSession,
  sendDesktopLocalTurn,
  subscribeDesktopLocalAgentEvents,
  useDesktopLocalAgent,
  type LocalAgentArtifact,
  type LocalAgentMessage,
  type LocalAgentProviderId,
  type LocalAgentSessionDetail,
  type NormalizedAgentEvent,
} from './desktopLocalAgentClient';
import { normalizeDesktopLocalProviderId } from './desktopLocalAgentRuntime';
import './desktopLocalAgent.css';

function routeBadgeLabel(
  route: string | undefined,
  t: (key: string) => string,
): string {
  if (route === 'byok-media' || route === 'byok') return t('Local BYOK');
  if (route === 'cloud-mcp') return t('Cloud MCP');
  return t('Local');
}

function toolStatusLabel(
  status: 'running' | 'completed' | 'failed',
  t: (key: string) => string,
): string {
  if (status === 'completed') return t('Completed');
  if (status === 'failed') return t('Failed');
  return t('Running');
}

function LocalArtifactPreview({
  artifact,
  onOpenStudioUrl,
}: {
  artifact: LocalAgentArtifact;
  onOpenStudioUrl?: (url: string) => void;
}) {
  const { t } = useLocalAgentCopy();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    if (artifact.previewUrl || !artifact.localPath) return;
    // Handle both POSIX `/` and Windows `\` path separators safely.
    const match = artifact.localPath.match(/[/\\]local-agent-media[/\\](.+)$/);
    if (!match?.[1]) return;
    const relativePath = match[1].replace(/\\/g, '/');
    let revoked = false;
    let created: string | null = null;
    void fetchDesktopLocalMediaBlobUrl(relativePath).then(url => {
      if (revoked) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      created = url;
      setBlobUrl(url);
    });
    return () => {
      revoked = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [artifact.localPath, artifact.previewUrl]);

  const mediaSrc = artifact.previewUrl ?? blobUrl;

  return (
    <div className="om-dla-artifact-card">
      {artifact.kind === 'image' && mediaSrc && (
        <img className="om-dla-artifact-img" src={mediaSrc} alt={artifact.title} />
      )}
      {artifact.kind === 'video' && mediaSrc && (
        <video className="om-dla-artifact-img" src={mediaSrc} controls />
      )}
      {artifact.kind === 'audio' && mediaSrc && <audio src={mediaSrc} controls />}
      <div className="om-dla-tool-head">
        <span>{artifact.title}</span>
        {artifact.route && <span className="om-badge">{routeBadgeLabel(artifact.route, t)}</span>}
      </div>
      {artifact.studioUrl && onOpenStudioUrl && (
        <Button
          variant="plain"
          type="button"
          className="om-dla-btn-tonal"
          onClick={() => onOpenStudioUrl(artifact.studioUrl!)}
        >
          <RiExternalLinkLine size={13} />
          <span>{t('Open in Studio')}</span>
        </Button>
      )}
    </div>
  );
}

export interface LocalAgentStreamPanelProps {
  readonly activeProviderId: LocalAgentProviderId;
  readonly activeModel: string;
  readonly initialPrompt?: string | null;
  readonly onConsumeInitialPrompt?: () => void;
  readonly composerAgentPicker: ReactNode;
  readonly onSwitchToCloud: () => void;
  readonly onOpenLocalSettings: () => void;
  readonly onOpenStudioUrl?: (url: string) => void;
  readonly onNotify?: (message: string, tone?: 'info' | 'error') => void;
}

/**
 * In-place replacement for `.om-sa-center-slot` inside `SuperAgentWorkspace` when
 * the user selects Local Agent. Preserves the global navigation rail, top chrome,
 * and right-hand Studio preview/canvas pane.
 */
export function LocalAgentStreamPanel({
  activeProviderId,
  activeModel,
  initialPrompt,
  onConsumeInitialPrompt,
  composerAgentPicker,
  onSwitchToCloud,
  onOpenLocalSettings,
  onOpenStudioUrl,
  onNotify,
}: LocalAgentStreamPanelProps) {
  const { t } = useLocalAgentCopy();
  const { snapshot } = useDesktopLocalAgent();
  const sessions = useMemo(() => snapshot?.sessions ?? [], [snapshot?.sessions]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    () => sessions[0]?.sessionId ?? null,
  );
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const [detail, setDetail] = useState<LocalAgentSessionDetail | null>(null);
  const [streamingSessionId, setStreamingSessionId] = useState<string | null>(null);
  const streamingSessionIdRef = useRef<string | null>(null);
  const [draft, setDraft] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const sendingSessionIdRef = useRef<string | null>(null);
  const [connectingMcp, setConnectingMcp] = useState<boolean>(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const consumedInitialRef = useRef<string | null>(null);

  const resolvedProviderId = normalizeDesktopLocalProviderId(activeProviderId);
  const activeProviderMeta = snapshot?.providers.find(p => p.id === resolvedProviderId);
  const isProviderReady = Boolean(activeProviderMeta?.installed && activeProviderMeta.authStatus === 'ready');

  const markStreamingSession = useCallback((sessionId: string | null) => {
    if (streamingSessionIdRef.current === sessionId) return;
    streamingSessionIdRef.current = sessionId;
    setStreamingSessionId(sessionId);
  }, []);
  const activeDetail = detail?.session.sessionId === activeSessionId ? detail : null;
  const activeDetailStreaming = Boolean(activeDetail?.messages.some(m => m.status === 'streaming'));
  const isStreaming = streamingSessionId !== null || activeDetailStreaming;

  const loadSession = useCallback(async (sessionId: string, force = false) => {
    try {
      const loaded = await getDesktopLocalSession(sessionId);
      if (activeSessionIdRef.current !== sessionId || sendingSessionIdRef.current === sessionId) return;
      setDetail(prev => {
        if (!force && prev?.session.sessionId === sessionId && prev.messages.some(m => m.status === 'streaming')) {
          return prev;
        }
        return loaded;
      });
    } catch (error) {
      onNotify?.(
        error instanceof Error ? error.message : t('Could not load local session'),
        'error',
      );
    }
  }, [onNotify, t]);

  // Keep activeSessionId aligned after account switch or session deletion.
  useEffect(() => {
    if (activeSessionId && sessions.some(s => s.sessionId === activeSessionId)) return;
    if (sendingSessionIdRef.current) return;
    const nextId = sessions[0]?.sessionId ?? null;
    if (nextId !== activeSessionId) {
      activeSessionIdRef.current = nextId;
      setActiveSessionId(nextId);
      markStreamingSession(null);
      if (!nextId) setDetail(null);
    }
  }, [activeSessionId, markStreamingSession, sessions]);

  const detailSessionId = detail?.session.sessionId ?? null;
  useEffect(() => {
    if (!activeSessionId) {
      setDetail(null);
      return;
    }
    if (sendingSessionIdRef.current === activeSessionId) return;
    if (detailSessionId === activeSessionId) return;
    void loadSession(activeSessionId);
  }, [activeSessionId, detailSessionId, loadSession]);

  // Subscribe to live daemon SSE events and patch the active message stream in place.
  useEffect(() => {
    return subscribeDesktopLocalAgentEvents((event: NormalizedAgentEvent) => {
      const currentSessionId = activeSessionIdRef.current;
      const terminal = event.type === 'turn.completed' || event.type === 'turn.failed';
      if (terminal) {
        if (streamingSessionIdRef.current === event.sessionId) {
          markStreamingSession(null);
        }
        if (sendingSessionIdRef.current === event.sessionId) {
          sendingSessionIdRef.current = null;
          setSending(false);
        }
      }
      if (!currentSessionId || event.sessionId !== currentSessionId) return;

      if (event.type === 'preview.ready') {
        const previewArtifact: LocalAgentArtifact = {
          id: `preview:${event.studio}:${event.projectId}`,
          kind: 'studio',
          title: event.title || `${event.studio} preview`,
          studio: event.studio,
          projectId: event.projectId,
          studioUrl: event.studioUrl,
          route: 'cloud-mcp',
        };
        setDetail(prev => {
          if (!prev || prev.session.sessionId !== event.sessionId) return prev;
          const messages = [...prev.messages];
          for (let i = messages.length - 1; i >= 0; i -= 1) {
            if (messages[i]!.role === 'assistant') {
              const target = messages[i]!;
              const existing = target.artifacts ?? [];
              if (!existing.some(a => a.id === previewArtifact.id)) {
                messages[i] = { ...target, artifacts: [...existing, previewArtifact] };
              }
              break;
            }
          }
          return { ...prev, messages };
        });
        return;
      }

      if (event.type === 'approval.requested') {
        onNotify?.(event.detail, 'info');
        return;
      }

      const eventMessageId = event.messageId;
      setDetail(prev => {
        if (!prev || prev.session.sessionId !== event.sessionId) return prev;
        const messages = [...prev.messages];
        let idx = messages.findIndex(m => m.messageId === eventMessageId);
        if (idx === -1) {
          if (event.type === 'turn.started' || event.type === 'text.delta' || event.type === 'reasoning.delta') {
            messages.push({
              messageId: eventMessageId,
              sessionId: event.sessionId,
              role: 'assistant',
              content: event.type === 'text.delta' ? event.delta : '',
              ...(event.type === 'reasoning.delta' ? { reasoning: event.delta } : {}),
              status: 'streaming',
              toolCalls: [],
              artifacts: [],
              createdAtMs: Date.now(),
            });
            return { ...prev, messages };
          }
          return prev;
        }
        const current = messages[idx]!;
        let next: LocalAgentMessage = current;
        switch (event.type) {
          case 'text.delta':
            next = { ...current, content: current.content + event.delta };
            break;
          case 'reasoning.delta':
            next = { ...current, reasoning: (current.reasoning ?? '') + event.delta };
            break;
          case 'tool.started':
            next = {
              ...current,
              toolCalls: [
                ...(current.toolCalls ?? []),
                {
                  callId: event.callId,
                  name: event.name,
                  status: 'running',
                  ...(event.argsSummary ? { argsSummary: event.argsSummary } : {}),
                  ...(event.route ? { route: event.route } : {}),
                  ...(event.providerId ? { providerId: event.providerId } : {}),
                },
              ],
            };
            break;
          case 'tool.completed': {
            const existingCalls = current.toolCalls ?? [];
            const hasCall = existingCalls.some(tc => tc.callId === event.callId);
            const updatedCalls = hasCall
              ? existingCalls.map(tc =>
                  tc.callId === event.callId
                    ? {
                        ...tc,
                        status: (event.ok ? 'completed' : 'failed') as 'completed' | 'failed',
                        ...(event.summary ? { resultSummary: event.summary } : {}),
                        ...(event.route ? { route: event.route } : {}),
                        ...(event.providerId ? { providerId: event.providerId } : {}),
                        ...(event.studioUrl ? { studioUrl: event.studioUrl } : {}),
                      }
                    : tc,
                )
              : existingCalls;
            const existingArtifacts = current.artifacts ?? [];
            const nextArtifacts =
              event.artifact && !existingArtifacts.some(a => a.id === event.artifact!.id)
                ? [...existingArtifacts, event.artifact]
                : existingArtifacts;
            next = {
              ...current,
              toolCalls: updatedCalls,
              artifacts: nextArtifacts,
            };
            break;
          }
          case 'turn.completed':
            next = { ...current, status: 'completed' };
            break;
          case 'turn.failed':
            next = {
              ...current,
              status: event.code === 'ABORTED' ? 'aborted' : 'failed',
              errorMessage: event.message,
            };
            break;
          default:
            break;
        }
        messages[idx] = next;
        return { ...prev, messages };
      });

      if (terminal) {
        void loadSession(event.sessionId, true);
      }
    });
  }, [loadSession, markStreamingSession, onNotify]);

  const lastMessageContent = activeDetail?.messages[activeDetail.messages.length - 1]?.content;
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeDetail?.messages.length, lastMessageContent]);

  const knownTextProviderIds = useMemo(
    () => new Set((snapshot?.textProviders ?? []).map(tp => tp.id)),
    [snapshot?.textProviders],
  );

  const resolveModelAndConfig = useCallback(
    (modelValue: string): { readonly model: string; readonly textProviderConfigId?: string } => {
      const raw = modelValue || 'default';
      if (resolvedProviderId !== 'pi-byok') {
        return { model: raw };
      }
      const colon = raw.indexOf(':');
      if (colon > 0) {
        const prefix = raw.slice(0, colon);
        // Only treat the prefix as a provider config id when it matches a known text provider id,
        // preserving model names with colons such as `qwen2.5-coder:14b`.
        if (knownTextProviderIds.has(prefix)) {
          return {
            textProviderConfigId: prefix,
            model: raw.slice(colon + 1) || 'default',
          };
        }
      }
      return { model: raw };
    },
    [knownTextProviderIds, resolvedProviderId],
  );

  const handleCreateNewSession = async () => {
    try {
      const { model, textProviderConfigId } = resolveModelAndConfig(activeModel);
      const created = await createDesktopLocalSession({
        providerId: resolvedProviderId,
        model,
        ...(textProviderConfigId ? { textProviderConfigId } : {}),
      });
      activeSessionIdRef.current = created.sessionId;
      setActiveSessionId(created.sessionId);
      setDetail({ session: created, messages: [] });
    } catch (error) {
      onNotify?.(
        error instanceof Error ? error.message : t('Could not create local session'),
        'error',
      );
    }
  };

  const sendPrompt = useCallback(
    async (rawText: string, options?: { readonly forceNewSession?: boolean }) => {
      const clean = rawText.trim();
      if (!clean || sending || isStreaming) return;
      if (!isProviderReady) {
        // Preserve the user's prompt in the local draft before opening Settings.
        setDraft(clean);
        onNotify?.(t('Configure or sign in to this Local Agent in Settings first.'), 'error');
        onOpenLocalSettings();
        return;
      }
      setSending(true);
      let launchedSessionId: string | null = null;
      try {
        const { model, textProviderConfigId } = resolveModelAndConfig(activeModel);
        let targetSessionId = options?.forceNewSession ? null : activeSessionIdRef.current;
        let baseSession = options?.forceNewSession ? null :
          (detail?.session.sessionId === activeSessionIdRef.current ? detail.session : null);
        if (!targetSessionId) {
          const created = await createDesktopLocalSession({
            title: clean.slice(0, 60),
            providerId: resolvedProviderId,
            model,
            ...(textProviderConfigId ? { textProviderConfigId } : {}),
          });
          targetSessionId = created.sessionId;
          baseSession = created;
          sendingSessionIdRef.current = targetSessionId;
          activeSessionIdRef.current = targetSessionId;
          setDetail({ session: created, messages: [] });
          setActiveSessionId(targetSessionId);
        } else {
          sendingSessionIdRef.current = targetSessionId;
        }
        launchedSessionId = targetSessionId;
        markStreamingSession(targetSessionId);
        setDraft('');
        const result = await sendDesktopLocalTurn({
          sessionId: targetSessionId,
          content: clean,
          providerId: resolvedProviderId,
          model,
          ...(textProviderConfigId ? { textProviderConfigId } : {}),
        });
        const now = Date.now();
        const userMessage: LocalAgentMessage = {
          messageId: result.userMessageId,
          sessionId: targetSessionId,
          role: 'user',
          content: clean,
          status: 'completed',
          createdAtMs: now,
        };
        const streamingAssistant: LocalAgentMessage = {
          messageId: result.assistantMessageId,
          sessionId: targetSessionId,
          role: 'assistant',
          content: '',
          status: 'streaming',
          toolCalls: [],
          artifacts: [],
          createdAtMs: now,
        };
        // Merge with any SSE deltas that may have already arrived instead of clobbering via loadSession().
        setDetail(prev => {
          if (activeSessionIdRef.current !== targetSessionId) return prev;
          const session = prev?.session.sessionId === targetSessionId ? prev.session : baseSession;
          if (!session) return prev;
          const existing = prev?.session.sessionId === targetSessionId ? [...prev.messages] : [];
          if (!existing.some(m => m.messageId === userMessage.messageId)) {
            existing.push(userMessage);
          }
          if (!existing.some(m => m.messageId === streamingAssistant.messageId)) {
            existing.push(streamingAssistant);
          }
          return { session, messages: existing };
        });
      } catch (error) {
        if (launchedSessionId && streamingSessionIdRef.current === launchedSessionId) {
          markStreamingSession(null);
        }
        setDraft(clean);
        onNotify?.(
          error instanceof Error ? error.message : t('Failed to send local agent turn'),
          'error',
        );
      } finally {
        sendingSessionIdRef.current = null;
        setSending(false);
      }
    },
    [
      activeModel,
      detail?.session,
      isProviderReady,
      isStreaming,
      markStreamingSession,
      onNotify,
      onOpenLocalSettings,
      resolveModelAndConfig,
      resolvedProviderId,
      sending,
      t,
    ],
  );

  // Auto-dispatch a prompt handed off from a Studio composer when switching directly into Local Agent.
  // Always start a fresh local conversation so new Studio tasks never pollute an unrelated prior session.
  useEffect(() => {
    const clean = initialPrompt?.trim();
    if (!clean) {
      consumedInitialRef.current = null;
      return;
    }
    if (sending || isStreaming) return;
    if (consumedInitialRef.current === clean) return;
    consumedInitialRef.current = clean;
    onConsumeInitialPrompt?.();
    void sendPrompt(clean, { forceNewSession: true });
  }, [initialPrompt, isStreaming, onConsumeInitialPrompt, sendPrompt, sending]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void sendPrompt(draft);
    }
  };

  const handleQuickConnectMcp = async () => {
    setConnectingMcp(true);
    try {
      await connectDesktopCloudMcp({ forceSystemBrowser: false });
      onNotify?.(t('Cloud MCP connected'), 'info');
    } catch (error) {
      onNotify?.(
        error instanceof Error ? error.message : t('Cloud MCP authorization failed'),
        'error',
      );
    } finally {
      setConnectingMcp(false);
    }
  };

  return (
    <section className="om-dla-stream" aria-label={t('Local Agent conversation')}>
      <header className="om-dla-stream-head">
        <div className="om-dla-stream-head-left">
          <RiComputerLine size={16} />
          <div className="om-dla-session-select">
            <Select
              label={t('Local session')}
              value={activeSessionId ?? '__new__'}
              onCommit={value => {
                if (value === '__new__') {
                  void handleCreateNewSession();
                } else {
                  setActiveSessionId(value);
                }
              }}
              options={
                sessions.length > 0
                  ? sessions.map(s => ({
                      value: s.sessionId,
                      label: s.title,
                    }))
                  : [{ value: '__new__', label: t('New Local Session') }]
              }
            />
          </div>
          <Tooltip label={t('New local conversation')} wrap>
            <Button
              variant="plain"
              type="button"
              className="om-dla-btn-tonal"
              aria-label={t('New local conversation')}
              onClick={() => void handleCreateNewSession()}
            >
              <RiAddLine size={14} />
            </Button>
          </Tooltip>
        </div>

        <div className="om-dla-stream-head-actions">
          {snapshot && !snapshot.cloudMcp.connected ? (
            <Button
              variant="plain"
              type="button"
              className="om-dla-btn-tonal"
              disabled={connectingMcp}
              onClick={() => void handleQuickConnectMcp()}
            >
              <RiPlugLine size={13} />
              <span>{connectingMcp ? t('Authorizing…') : t('Connect MCP')}</span>
            </Button>
          ) : (
            <span className="om-badge" data-active="true">
              {t('MCP ready')}
            </span>
          )}
          <Button
            variant="plain"
            type="button"
            className="om-dla-btn-tonal"
            onClick={onSwitchToCloud}
          >
            <RiCloudLine size={14} />
            <span>{t('Super Agent')}</span>
          </Button>
          <Tooltip label={t('Local Agent settings')} wrap>
            <Button
              variant="plain"
              type="button"
              className="om-dla-btn-tonal"
              aria-label={t('Local Agent settings')}
              onClick={onOpenLocalSettings}
            >
              <RiSettings3Line size={14} />
            </Button>
          </Tooltip>
        </div>
      </header>

      <div ref={scrollRef} className="om-dla-stream-body">
        <div className="om-dla-stream-inner">
          {!activeDetail || activeDetail.messages.length === 0 ? (
            <div className="om-dla-empty">
              <h2 className="om-dla-empty-title">
                {activeProviderMeta?.label ?? t('Local Agent')}
              </h2>
              <p className="om-dla-empty-sub">
                {isProviderReady
                  ? t(
                      'Running directly on your machine with OpenDesign MCP tools and local BYOK routing. Switch back to Cloud Super Agent anytime from the composer.',
                    )
                  : t(
                      'This local agent is not ready yet. Open Local Agent settings to verify your CLI login or configure a local BYOK key.',
                    )}
              </p>
              {!isProviderReady && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-dla-btn-primary"
                  onClick={onOpenLocalSettings}
                >
                  <RiSettings3Line size={14} />
                  <span>{t('Configure Local Agent')}</span>
                </Button>
              )}
            </div>
          ) : (
            activeDetail.messages.map(msg => {
              const toolCalls = msg.toolCalls ?? [];
              const artifacts = msg.artifacts ?? [];
              return msg.role === 'user' ? (
                <div key={msg.messageId} className="om-dla-msg om-dla-msg--user">
                  <div className="om-dla-msg-bubble">{msg.content}</div>
                </div>
              ) : (
                <div key={msg.messageId} className="om-dla-msg">
                  <div className="om-dla-msg-assistant">
                    <div className="om-dla-msg-meta">
                      <span>{activeProviderMeta?.label ?? resolvedProviderId}</span>
                      {activeDetail.session.model && activeDetail.session.model !== 'default' && (
                        <code>{activeDetail.session.model}</code>
                      )}
                      {msg.status === 'streaming' && (
                        <span className="om-badge">{t('Working…')}</span>
                      )}
                    </div>

                    {msg.reasoning && (
                      <details className="om-dla-thinking">
                        <summary>{t('Thinking')}</summary>
                        <div className="om-dla-thinking-body">{msg.reasoning}</div>
                      </details>
                    )}

                    {toolCalls.length > 0 && (
                      <div className="om-dla-tools">
                        {toolCalls.map(trace => (
                          <div key={trace.callId} className="om-dla-tool-card">
                            <div className="om-dla-tool-head">
                              <span>{trace.name}</span>
                              <span
                                className={cn(
                                  'om-badge',
                                  trace.status === 'running' && 'om-dla-badge-warn',
                                )}
                                data-active={trace.status === 'completed' ? 'true' : undefined}
                              >
                                {routeBadgeLabel(trace.route, t)} · {toolStatusLabel(trace.status, t)}
                              </span>
                            </div>
                            {trace.resultSummary && (
                              <div className="om-dla-tool-preview">{trace.resultSummary}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.content && <div className="om-dla-msg-text">{msg.content}</div>}

                    {msg.errorMessage && <div className="om-dla-error-banner">{msg.errorMessage}</div>}

                    {artifacts.length > 0 && (
                      <div className="om-dla-artifacts">
                        {artifacts.map(artifact => (
                          <LocalArtifactPreview
                            key={artifact.id}
                            artifact={artifact}
                            onOpenStudioUrl={onOpenStudioUrl}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="om-dla-composer-wrap">
        <div className="om-dla-composer-box">
          <textarea
            className="om-dla-composer-input"
            value={draft}
            onChange={event => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('Message your local agent…')}
            aria-label={t('Message your local agent')}
            rows={2}
          />
          <div className="om-dla-composer-foot">
            <div className="om-dla-composer-foot-left">{composerAgentPicker}</div>
            <div className="om-dla-composer-foot-right">
              {isStreaming ? (
                <Button
                  variant="plain"
                  type="button"
                  className="om-dla-btn-danger"
                  aria-label={t('Stop')}
                  onClick={() => void abortDesktopLocalTurn()}
                >
                  <RiCheckboxBlankFill size={13} />
                  <span>{t('Stop')}</span>
                </Button>
              ) : (
                <Button
                  variant="plain"
                  type="button"
                  className="om-dla-btn-primary"
                  disabled={sending || !draft.trim()}
                  aria-label={t('Send')}
                  onClick={() => void sendPrompt(draft)}
                >
                  <RiArrowUpLine size={15} />
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
