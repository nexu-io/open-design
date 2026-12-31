import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import { Input } from 'open-design-ui/input';
import {
  RiAddLine,
  RiCheckLine,
  RiCloudLine,
  RiComputerLine,
  RiDeleteBinLine,
  RiDownload2Line,
  RiExternalLinkLine,
  RiPlugLine,
  RiRefreshLine,
  RiShieldCheckLine,
  RiTerminalBoxLine,
} from 'open-design-ui/icons';
import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '../components/ui/cn';
import { Select } from '../components/ui/Select';
import { Tab, TabPanel, Tabs, TabsIndicator, TabsList } from '../components/ui/Tabs';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { useLocalAgentCopy } from './useLocalAgentCopy';
import { ProviderAvatar, SettingsLoading } from '../motion/settingsPrimitives';
import {
  connectDesktopCloudMcp,
  deleteDesktopByokMediaProvider,
  deleteDesktopByokTextProvider,
  disconnectDesktopCloudMcp,
  dismissDesktopLegacyScan,
  importDesktopLegacyPaste,
  importDesktopLegacyScan,
  refreshDesktopLocalAgentSnapshot,
  refreshDesktopLocalProviders,
  saveDesktopByokMediaProvider,
  saveDesktopByokTextProvider,
  testDesktopByokMediaProvider,
  testDesktopByokTextProvider,
  updateDesktopMediaRouting,
  useDesktopLocalAgent,
  type ByokMediaModality,
  type ByokMediaProviderId,
  type ByokMediaProviderSummary,
  type ByokTextProtocol,
  type ByokTextProviderSummary,
  type MediaRoutingMode,
} from './desktopLocalAgentClient';
import { DESKTOP_TEXT_PROVIDER_PRESETS, isConfiguredTextProvider } from './desktopLocalAgentRuntime';
import {
  trackLocalAgentPanelViewed,
  trackLocalAgentRescanClick,
  trackLocalAgentSettingsTabClick,
  trackLocalByokMediaDelete,
  trackLocalByokMediaRoutingChange,
  trackLocalByokMediaSave,
  trackLocalByokMediaTestResult,
  trackLocalByokTextDelete,
  trackLocalByokTextSave,
  trackLocalByokTextTestResult,
  trackLocalLegacyImport,
  trackLocalMcpConnectClick,
  trackLocalMcpConnectResult,
  trackLocalMcpDisconnectClick,
} from './localAgentTracking';
import './desktopLocalAgent.css';

type SettingsTab = 'agents' | 'text' | 'media' | 'legacy';

const FORM_SELECT_CLASS = 'h-ctl-lg rounded-xl bg-bg-0 border-outline-border px-3 text-step-13 font-normal text-text-0';

function StatusPill({
  tone,
  children,
}: {
  tone: 'success' | 'warning' | 'neutral';
  children: ReactNode;
}) {
  return (
    <span
      className={cn('om-badge', tone === 'warning' && 'om-dla-badge-warn')}
      data-active={tone === 'success' ? 'true' : undefined}
    >
      {children}
    </span>
  );
}

function providerStatusTone(
  authStatus: 'ready' | 'login-required' | 'needs-key' | 'not-installed' | 'unknown',
): 'success' | 'warning' | 'neutral' {
  if (authStatus === 'ready') return 'success';
  if (authStatus === 'login-required' || authStatus === 'needs-key') return 'warning';
  return 'neutral';
}

function providerStatusLabel(
  authStatus: 'ready' | 'login-required' | 'needs-key' | 'not-installed' | 'unknown',
): string {
  switch (authStatus) {
    case 'ready':
      return 'Ready';
    case 'login-required':
      return 'Sign-in required';
    case 'needs-key':
      return 'Configure API key';
    case 'not-installed':
      return 'Not installed';
    case 'unknown':
      return 'Check CLI';
  }
}

function formatProviderVersion(
  raw: string | undefined,
  t: (key: string, params?: Record<string, string | number>) => string,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const builtInMatch = trimmed.match(/^built-in(?:\s+(.+))?$/i);
  if (builtInMatch) {
    return builtInMatch[1]
      ? t('Built-in {version}', { version: builtInMatch[1] })
      : t('Built-in');
  }
  const semver = trimmed.match(/\b(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)\b/);
  if (semver?.[1]) return `v${semver[1]}`;
  return trimmed;
}

function formatProviderDetail(
  detail: string | undefined,
  authStatus: 'ready' | 'login-required' | 'needs-key' | 'not-installed' | 'unknown',
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (!detail || detail === 'Local CLI ready') {
    return authStatus === 'ready'
      ? t('Local CLI ready')
      : t('Install locally and sign in via terminal');
  }
  const cliReady = detail.match(/^Local CLI ready \((.+)\)$/);
  if (cliReady?.[1]) {
    return t('Local CLI ready ({path})', { path: cliReady[1] });
  }
  const usingKeychain = detail.match(/^Using (.+) \((.+)\) directly via local Keychain$/);
  if (usingKeychain?.[1] && usingKeychain[2]) {
    return t('Using {provider} ({model}) directly via local Keychain', {
      provider: usingKeychain[1],
      model: usingKeychain[2],
    });
  }
  if (detail.startsWith('Install Claude Code CLI')) {
    return t('Install Claude Code CLI (`npm i -g @anthropic-ai/claude-code`) and sign in via terminal.');
  }
  if (detail.startsWith('Install Codex CLI')) {
    return t('Install Codex CLI (`npm i -g @openai/codex`) and run `codex login`.');
  }
  if (detail.startsWith('Configure a local Text BYOK API key')) {
    return t('Add your own API key (or local Ollama) in Custom API Keys to enable the built-in chat engine.');
  }
  return detail;
}

function providerDisplayTitle(
  providerId: string,
  rawLabel: string,
  t: (key: string) => string,
): string {
  if (providerId === 'pi-byok') {
    return t('Built-in Model (API Key)');
  }
  return rawLabel;
}

function modalityLabel(
  mod: ByokMediaModality,
  t: (key: string) => string,
): string {
  if (mod === 'image') return t('Image');
  if (mod === 'video') return t('Video');
  return t('Audio');
}

export function allocateProviderId(
  label: string,
  fallback: string,
  existingIds: ReadonlySet<string>,
): string {
  const clean = label
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const base = clean || fallback || 'custom-provider';
  if (!existingIds.has(base)) return base;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export function DesktopLocalAgentSettings() {
  const { t } = useLocalAgentCopy();
  const toast = useToast();
  const isGuest = useIsKnownCloudGuest();
  const localAgent = useDesktopLocalAgent();
  const snapshot = localAgent.snapshot;

  const [activeTab, setActiveTab] = useState<SettingsTab>('agents');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Text BYOK editor state (Pi Agent)
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [presetId, setPresetId] = useState<string>('openai');
  const [textLabel, setTextLabel] = useState<string>('OpenAI');
  const [textProtocol, setTextProtocol] = useState<ByokTextProtocol>('openai');
  const [textBaseUrl, setTextBaseUrl] = useState<string>('https://api.openai.com/v1');
  const [textModel, setTextModel] = useState<string>('gpt-5');
  const [textApiKey, setTextApiKey] = useState<string>('');
  const [textRequiresKey, setTextRequiresKey] = useState<boolean>(true);
  const [discoveredModels, setDiscoveredModels] = useState<readonly string[]>([]);

  // Media BYOK inline editor state
  const [editingMediaId, setEditingMediaId] = useState<ByokMediaProviderId | null>(null);
  const [mediaBaseUrl, setMediaBaseUrl] = useState<string>('');
  const [mediaModel, setMediaModel] = useState<string>('');
  const [mediaApiKey, setMediaApiKey] = useState<string>('');

  // Legacy paste payload
  const [legacyPayload, setLegacyPayload] = useState<string>('');

  const hasSnapshot = snapshot !== null;
  useEffect(() => {
    if (!hasSnapshot) return;
    trackLocalAgentPanelViewed();
  }, [hasSnapshot]);

  if (!snapshot) {
    return (
      <div className="om-settings-page">
        <h1 className="om-title">{t('Local Agents')}</h1>
        <SettingsLoading />
      </div>
    );
  }

  const runAction = async (
    key: string,
    fn: () => Promise<unknown>,
    successMsg?: string,
  ): Promise<void> => {
    setBusyKey(key);
    try {
      await fn();
      if (successMsg) toast.showToast(successMsg, 'info');
    } catch (error) {
      toast.showToast(error instanceof Error ? error.message : t('Operation failed'), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const applyTextPreset = (nextPresetId: string) => {
    setPresetId(nextPresetId);
    const preset = DESKTOP_TEXT_PROVIDER_PRESETS.find(item => item.id === nextPresetId);
    if (!preset) return;
    setEditingTextId(null);
    setTextLabel(preset.label);
    setTextProtocol(preset.protocol);
    setTextBaseUrl(preset.baseUrl);
    setTextModel(preset.defaultModel);
    setTextRequiresKey(preset.requiresApiKey);
    setTextApiKey('');
    setDiscoveredModels([]);
  };

  const beginEditTextProvider = (row: ByokTextProviderSummary) => {
    setEditingTextId(row.id);
    setTextLabel(row.label);
    setTextProtocol(row.protocol);
    setTextBaseUrl(row.baseUrl);
    setTextModel(row.defaultModel);
    setTextRequiresKey(row.requiresApiKey);
    setTextApiKey('');
    setDiscoveredModels([]);
  };

  const beginEditMediaProvider = (row: ByokMediaProviderSummary) => {
    setEditingMediaId(row.providerId);
    setMediaBaseUrl(row.baseUrl ?? '');
    setMediaModel(row.defaultModel ?? '');
    setMediaApiKey('');
  };

  const configuredTextProviders = snapshot.textProviders.filter(isConfiguredTextProvider);

  const handleSaveText = async () => {
    if (!textLabel.trim() || !textBaseUrl.trim() || !textModel.trim()) {
      toast.showToast(t('Fill in provider name, base URL, and model'), 'error');
      return;
    }
    const existingIds = new Set(configuredTextProviders.map(item => item.id));
    const targetId = editingTextId ?? allocateProviderId(textLabel, presetId, existingIds);
    await runAction(
      'save-text',
      async () => {
        await saveDesktopByokTextProvider({
          id: targetId,
          label: textLabel.trim(),
          protocol: textProtocol,
          baseUrl: textBaseUrl.trim(),
          defaultModel: textModel.trim(),
          ...(textApiKey.trim() ? { apiKey: textApiKey.trim() } : { preserveExistingKey: true }),
          requiresApiKey: textRequiresKey,
          setAsDefault: configuredTextProviders.length === 0,
        });
        trackLocalByokTextSave(textProtocol);
        setTextApiKey('');
        setEditingTextId(null);
        setDiscoveredModels([]);
      },
      t('Text provider saved to OS Keychain'),
    );
  };

  const handleTestText = async () => {
    await runAction('test-text', async () => {
      let result;
      try {
        result = await testDesktopByokTextProvider({
          ...(editingTextId ? { id: editingTextId } : {}),
          protocol: textProtocol,
          baseUrl: textBaseUrl.trim(),
          model: textModel.trim(),
          ...(textApiKey.trim() ? { apiKey: textApiKey.trim() } : {}),
        });
      } catch (err) {
        trackLocalByokTextTestResult('failure');
        throw err;
      }
      trackLocalByokTextTestResult(result.ok ? 'success' : 'failure');
      const models = result.ok && result.discoveredModels?.length ? result.discoveredModels : [];
      setDiscoveredModels(models);
      toast.showToast(
        result.ok
          ? models.length > 0
            ? t('Connection succeeded ({ms}ms) · {count} models', { ms: result.latencyMs, count: models.length })
            : t('Connection succeeded ({ms}ms)', { ms: result.latencyMs })
          : result.message,
        result.ok ? 'info' : 'error',
      );
    });
  };

  const handleSaveMedia = async (providerId: ByokMediaProviderId) => {
    await runAction(
      `save-media-${providerId}`,
      async () => {
        await saveDesktopByokMediaProvider({
          providerId,
          baseUrl: mediaBaseUrl.trim() || undefined,
          defaultModel: mediaModel.trim() || undefined,
          ...(mediaApiKey.trim() ? { apiKey: mediaApiKey.trim() } : { preserveExistingKey: true }),
        });
        trackLocalByokMediaSave(providerId);
        setEditingMediaId(null);
        setMediaApiKey('');
      },
      t('Multimodal provider saved to OS Keychain'),
    );
  };

  const handleTestMedia = async (providerId: ByokMediaProviderId) => {
    await runAction(`test-media-${providerId}`, async () => {
      let result;
      try {
        result = await testDesktopByokMediaProvider({
          providerId,
          baseUrl: editingMediaId === providerId ? mediaBaseUrl.trim() || undefined : undefined,
          apiKey: editingMediaId === providerId ? mediaApiKey.trim() || undefined : undefined,
        });
      } catch (err) {
        trackLocalByokMediaTestResult('failure');
        throw err;
      }
      trackLocalByokMediaTestResult(result.ok ? 'success' : 'failure');
      toast.showToast(
        result.ok
          ? t('Connection succeeded ({ms}ms)', { ms: result.latencyMs })
          : result.message,
        result.ok ? 'info' : 'error',
      );
    });
  };

  const handleModalityDefault = async (modality: ByokMediaModality, rawValue: string) => {
    const providerId = rawValue === '__auto__' ? null : (rawValue as ByokMediaProviderId);
    await runAction(
      `route-${modality}`,
      async () => {
        await updateDesktopMediaRouting({
          defaultMediaProviders: { [modality]: providerId },
        });
        trackLocalByokMediaRoutingChange(modality);
      },
      t('Media routing updated'),
    );
  };

  const configuredMediaCount = snapshot.mediaProviders.filter(item => item.hasApiKey).length;
  const readyProvidersCount = snapshot.providers.filter(
    item => item.installed && item.authStatus === 'ready',
  ).length;

  return (
    <div className="om-settings-page om-dla-page">
      <header className="om-dla-head">
        <div className="om-dla-head-copy">
          <h1 className="om-title">{t('Local Agents')}</h1>
          <p className="om-muted">
            {t(
              'Connect your local CLI agents (Claude Code, Codex) or configure local BYOK keys for the built-in Pi Agent. Keys stay in your OS Keychain and never upload to OpenDesign.',
            )}
          </p>
        </div>
        <div className="om-dla-head-actions">
          <StatusPill tone={readyProvidersCount > 0 ? 'success' : 'neutral'}>
            {t('{count} ready', { count: readyProvidersCount })}
          </StatusPill>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={<RiRefreshLine />}
            loading={busyKey === 'rescan'}
            onClick={() => {
              trackLocalAgentRescanClick('all');
              void runAction(
                'rescan',
                async () => {
                  await refreshDesktopLocalProviders();
                  await refreshDesktopLocalAgentSnapshot();
                },
                t('Local agents rescanned'),
              );
            }}
          >
            {t('Rescan')}
          </Button>
        </div>
      </header>

      <Tabs
        value={activeTab}
        onValueChange={value => {
          const nextTab = value as SettingsTab;
          setActiveTab(nextTab);
          trackLocalAgentSettingsTabClick(nextTab);
        }}
      >
        <TabsList aria-label={t('Local Agent configuration sections')}>
          <Tab value="agents">{t('CLI Agents & MCP')}</Tab>
          <Tab value="text">
            {t('Text BYOK')} ({configuredTextProviders.length})
          </Tab>
          <Tab value="media">
            {t('Multimodal BYOK')} ({configuredMediaCount}/{snapshot.mediaProviders.length})
          </Tab>
          <Tab value="legacy">{t('Import Legacy Config')}</Tab>
          <TabsIndicator />
        </TabsList>

        <TabPanel value="agents">
          <div className="om-dla-tab-stack">
            {/* Local CLI Agents (T3 Code-style detection list) */}
            <section className="om-dla-section">
              <div className="om-dla-section-head">
                <div className="om-dla-section-copy">
                  <h2 className="om-subtitle">{t('Detected Local Agents')}</h2>
                  <p className="om-muted">
                    {t(
                      'Once ready, pick "Local Agent" directly in the Studio composer to run turns inside the Super Agent sidebar.',
                    )}
                  </p>
                </div>
              </div>

              <div className="om-dla-provider-list">
                {snapshot.providers.map(provider => {
                  const iconId =
                    provider.id === 'claude'
                      ? 'claude'
                      : provider.id === 'codex'
                        ? 'codex'
                        : 'opendesign';
                  const displayTitle = providerDisplayTitle(provider.id, provider.label, t);
                  const versionLabel =
                    provider.id === 'pi-byok'
                      ? t('Built-in')
                      : formatProviderVersion(provider.version, t);
                  return (
                    <div key={provider.id} className="om-dla-provider-row">
                      <div className="om-dla-provider-lead">
                        <ProviderAvatar
                          name={displayTitle}
                          provider={{ id: iconId, custom: false }}
                        />
                        <div className="om-dla-provider-meta">
                          <div className="om-dla-provider-title">
                            <span>{displayTitle}</span>
                            {versionLabel && (
                              <span className="om-muted">
                                {versionLabel}
                              </span>
                            )}
                            <StatusPill tone={providerStatusTone(provider.authStatus)}>
                              {t(providerStatusLabel(provider.authStatus))}
                            </StatusPill>
                          </div>
                          <span className="om-dla-provider-sub">
                            {formatProviderDetail(provider.detail, provider.authStatus, t)}
                          </span>
                        </div>
                      </div>
                      <div className="om-dla-row-actions">
                        {provider.id === 'pi-byok' ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            icon={<RiShieldCheckLine />}
                            onClick={() => {
                              setActiveTab('text');
                              trackLocalAgentSettingsTabClick('text');
                            }}
                          >
                            {t('Configure API Key')}
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            icon={<RiTerminalBoxLine />}
                            loading={busyKey === `probe-${provider.id}`}
                            onClick={() => {
                              trackLocalAgentRescanClick(provider.id === 'claude' ? 'claude' : 'codex');
                              void runAction(
                                `probe-${provider.id}`,
                                () => refreshDesktopLocalProviders(),
                                t('Agent status refreshed'),
                              );
                            }}
                          >
                            {t('Check status')}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Cloud MCP In-Client Authorization */}
            <section className="om-dla-section">
              <div className="om-dla-section-head">
                <div className="om-dla-section-copy">
                  <h2 className="om-subtitle">{t('OpenDesign Cloud MCP')}</h2>
                  <p className="om-muted">
                    {t(
                      'Authorize once inside the desktop client so your local agents can invoke OpenDesign Studio tools (Game, Motion, Design, TV). Auto-refreshes for 30 days.',
                    )}
                  </p>
                </div>
                <StatusPill tone={snapshot.cloudMcp.connected ? 'success' : 'neutral'}>
                  {snapshot.cloudMcp.connected
                    ? snapshot.cloudMcp.toolCount
                      ? t('Connected · {count} tools', { count: snapshot.cloudMcp.toolCount })
                      : t('Connected')
                    : t('Not connected')}
                </StatusPill>
              </div>

              <div className="om-dla-provider-row">
                <div className="om-dla-provider-lead">
                  <span className="om-dla-icon-badge" aria-hidden="true">
                    <RiCloudLine size={18} />
                  </span>
                  <div className="om-dla-provider-meta">
                    <div className="om-dla-provider-title">
                      <code>{snapshot.cloudMcp.endpoint}</code>
                    </div>
                    <span className="om-dla-provider-sub">
                      {snapshot.cloudMcp.lastError
                        ? snapshot.cloudMcp.lastError
                        : snapshot.cloudMcp.connected
                          ? t('Active via local MCP relay across Claude Code, Codex, and built-in BYOK')
                          : isGuest
                            ? t('Sign in to your OpenDesign account first to authorize Cloud MCP')
                            : t('Opens an in-client authorization window using your active desktop session')}
                    </span>
                  </div>
                </div>
                <div className="om-dla-row-actions">
                  {snapshot.cloudMcp.connected ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      loading={busyKey === 'mcp-disconnect'}
                      onClick={() => {
                        trackLocalMcpDisconnectClick();
                        void runAction(
                          'mcp-disconnect',
                          () => disconnectDesktopCloudMcp(),
                          t('Cloud MCP disconnected'),
                        );
                      }}
                    >
                      {t('Disconnect')}
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        icon={<RiPlugLine />}
                        loading={busyKey === 'mcp-connect'}
                        onClick={() => {
                          trackLocalMcpConnectClick('in_client');
                          void runAction(
                            'mcp-connect',
                            async () => {
                              try {
                                const res = await connectDesktopCloudMcp({ forceSystemBrowser: false });
                                trackLocalMcpConnectResult(res.connected ? 'success' : 'failure');
                              } catch (err) {
                                trackLocalMcpConnectResult('failure');
                                throw err;
                              }
                            },
                            t('Cloud MCP connected'),
                          );
                        }}
                      >
                        {busyKey === 'mcp-connect'
                          ? t('Authorizing…')
                          : isGuest
                            ? t('Sign in & Connect MCP')
                            : t('Connect Cloud MCP')}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        icon={<RiExternalLinkLine />}
                        loading={busyKey === 'mcp-connect-browser'}
                        onClick={() => {
                          trackLocalMcpConnectClick('browser');
                          void runAction(
                            'mcp-connect-browser',
                            async () => {
                              try {
                                const res = await connectDesktopCloudMcp({ forceSystemBrowser: true });
                                trackLocalMcpConnectResult(res.connected ? 'success' : 'failure');
                              } catch (err) {
                                trackLocalMcpConnectResult('failure');
                                throw err;
                              }
                            },
                            t('Cloud MCP connected'),
                          );
                        }}
                      >
                        {t('Use browser (Google/Apple)')}
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {snapshot.cloudMcp.lastError && (
                <Alert
                  variant="error"
                  compact
                  className="w-full"
                  description={snapshot.cloudMcp.lastError}
                />
              )}
            </section>
          </div>
        </TabPanel>

        <TabPanel value="text">
          <div className="om-dla-tab-stack">
            <section className="om-dla-section">
              <div className="om-dla-section-head">
                <div className="om-dla-section-copy">
                  <h2 className="om-subtitle">
                    {editingTextId ? t('Edit Model Provider') : t('Add Model Provider')}
                  </h2>
                  <p className="om-muted">
                    {t('Encrypted in OS Keychain. Sent directly from your device to your provider endpoint.')}
                  </p>
                </div>
              </div>

              <div className="om-dla-card">
                <div className="om-dla-form-grid">
                  <div className="om-dla-field">
                    <span className="om-dla-field-label">{t('Provider preset')}</span>
                    <Select
                      label={t('Provider preset')}
                      className={FORM_SELECT_CLASS}
                      value={presetId}
                      onCommit={applyTextPreset}
                      options={DESKTOP_TEXT_PROVIDER_PRESETS.map(p => ({
                        value: p.id,
                        label: p.label,
                      }))}
                    />
                  </div>
                  <div className="om-dla-field">
                    <span className="om-dla-field-label">{t('Protocol')}</span>
                    <Select
                      label={t('Protocol')}
                      className={FORM_SELECT_CLASS}
                      value={textProtocol}
                      onCommit={value => setTextProtocol(value as ByokTextProtocol)}
                      options={[
                        { value: 'openai', label: 'OpenAI-Compatible' },
                        { value: 'anthropic', label: 'Anthropic Messages' },
                        { value: 'google', label: 'Google Gemini' },
                        { value: 'azure', label: 'Azure OpenAI' },
                        { value: 'ollama', label: 'Ollama (Local)' },
                        ...(textProtocol === 'aihubmix' ? [{ value: 'aihubmix', label: 'AiHubMix (Legacy)' }] : []),
                        ...(textProtocol === 'senseaudio' ? [{ value: 'senseaudio', label: 'SenseAudio (Legacy)' }] : []),
                      ]}
                    />
                  </div>
                  <div className="om-dla-field">
                    <span className="om-dla-field-label">{t('Display name')}</span>
                    <Input
                      size="default"
                      value={textLabel}
                      onValueChange={setTextLabel}
                      placeholder="OpenAI"
                    />
                  </div>
                  <div className="om-dla-field">
                    <span className="om-dla-field-label">{t('Default model')}</span>
                    <Input
                      size="default"
                      value={textModel}
                      onValueChange={setTextModel}
                      placeholder="gpt-5"
                    />
                    {discoveredModels.length > 0 && (
                      <Select
                        label={t('Discovered models ({count})', { count: discoveredModels.length })}
                        className={FORM_SELECT_CLASS}
                        value={discoveredModels.includes(textModel) ? textModel : '__pick__'}
                        onCommit={value => {
                          if (value && value !== '__pick__') setTextModel(value);
                        }}
                        options={[
                          {
                            value: '__pick__',
                            label: t('Pick discovered model ({count})', { count: discoveredModels.length }),
                          },
                          ...discoveredModels.map(modelId => ({
                            value: modelId,
                            label: modelId,
                          })),
                        ]}
                      />
                    )}
                  </div>
                  <div className="om-dla-field">
                    <span className="om-dla-field-label">{t('Base URL')}</span>
                    <Input
                      size="default"
                      value={textBaseUrl}
                      onValueChange={setTextBaseUrl}
                      placeholder="https://api.openai.com/v1"
                    />
                  </div>
                  <div className="om-dla-field">
                    <span className="om-dla-field-label">{t('API key (local Keychain)')}</span>
                    <Input
                      size="default"
                      type="password"
                      value={textApiKey}
                      onValueChange={setTextApiKey}
                      placeholder={
                        editingTextId
                          ? t('Leave blank to keep existing key')
                          : textRequiresKey
                            ? 'sk-...'
                            : t('Optional for Ollama')
                      }
                    />
                  </div>
                </div>

                <Divider />

                <div className="om-dla-form-footer">
                  <span className="om-muted">
                    {t('Requests are sent directly from your device to your provider endpoint.')}
                  </span>
                  <div className="om-dla-row-actions">
                    {editingTextId && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => applyTextPreset(presetId)}
                      >
                        {t('Cancel')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      loading={busyKey === 'test-text'}
                      onClick={() => void handleTestText()}
                    >
                      {busyKey === 'test-text' ? t('Testing…') : t('Test connection')}
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      icon={<RiAddLine />}
                      loading={busyKey === 'save-text'}
                      onClick={() => void handleSaveText()}
                    >
                      {editingTextId ? t('Update provider') : t('Save provider')}
                    </Button>
                  </div>
                </div>
              </div>
            </section>

            {configuredTextProviders.length > 0 && (
              <section className="om-dla-section">
                <h2 className="om-subtitle">{t('Saved Text Providers')}</h2>
                <div className="om-dla-provider-list">
                  {configuredTextProviders.map(row => (
                    <div key={row.id} className="om-dla-provider-row">
                      <div className="om-dla-provider-lead">
                        <span className="om-dla-icon-badge" aria-hidden="true">
                          <RiComputerLine size={16} />
                        </span>
                        <div className="om-dla-provider-meta">
                          <div className="om-dla-provider-title">
                            <span>{row.label}</span>
                            <code>{row.defaultModel}</code>
                            {row.isDefault && (
                              <StatusPill tone="success">{t('Default')}</StatusPill>
                            )}
                          </div>
                          <span className="om-dla-provider-sub">
                            {row.baseUrl} · {row.keyMask ? row.keyMask : t('No API key')}
                          </span>
                        </div>
                      </div>
                      <div className="om-dla-row-actions">
                        {!row.isDefault && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            icon={<RiCheckLine />}
                            loading={busyKey === `default-${row.id}`}
                            onClick={() =>
                              void runAction(
                                `default-${row.id}`,
                                () =>
                                  saveDesktopByokTextProvider({
                                    id: row.id,
                                    label: row.label,
                                    protocol: row.protocol,
                                    baseUrl: row.baseUrl,
                                    defaultModel: row.defaultModel,
                                    preserveExistingKey: true,
                                    requiresApiKey: row.requiresApiKey,
                                    setAsDefault: true,
                                  }),
                                t('Default provider updated'),
                              )
                            }
                          >
                            {t('Set default')}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => beginEditTextProvider(row)}
                        >
                          {t('Edit')}
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          size="xs"
                          icon={<RiDeleteBinLine />}
                          aria-label={t('Delete')}
                          loading={busyKey === `del-${row.id}`}
                          onClick={() =>
                            void runAction(
                              `del-${row.id}`,
                              async () => {
                                await deleteDesktopByokTextProvider(row.id);
                                trackLocalByokTextDelete(row.protocol);
                              },
                              t('Provider removed'),
                            )
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </TabPanel>

        <TabPanel value="media">
          <div className="om-dla-tab-stack">
            <section className="om-dla-section">
              <div className="om-dla-section-head">
                <div className="om-dla-section-copy">
                  <h2 className="om-subtitle">{t('Multimodal Routing')}</h2>
                  <p className="om-muted">
                    {t(
                      'Image, video, and audio generation uses OpenDesign Cloud by default. Switch to Custom keys first below if you want to call your own provider endpoints directly.',
                    )}
                  </p>
                </div>
                <StatusPill
                  tone={snapshot.mediaRoutingMode === 'byok-first' && configuredMediaCount > 0 ? 'success' : 'neutral'}
                >
                  {snapshot.mediaRoutingMode === 'byok-first'
                    ? t('Custom first')
                    : t('OpenDesign Cloud default')}
                </StatusPill>
              </div>

              <div className="om-dla-card">
                <div className="om-dla-routing-stack">
                  <div className="om-dla-field">
                    <span className="om-dla-field-label">{t('Routing strategy')}</span>
                    <Select
                      label={t('Routing strategy')}
                      className={FORM_SELECT_CLASS}
                      value={snapshot.mediaRoutingMode}
                      onCommit={value =>
                        void runAction(
                          'routing-mode',
                          async () => {
                            const nextMode = value as MediaRoutingMode;
                            await updateDesktopMediaRouting({ mediaRoutingMode: nextMode });
                            trackLocalByokMediaRoutingChange(nextMode);
                          },
                          t('Routing strategy updated'),
                        )
                      }
                      options={[
                        { value: 'cloud-only', label: t('OpenDesign Cloud (Recommended)') },
                        { value: 'byok-first', label: t('Custom keys first (fall back to OpenDesign Cloud)') },
                      ]}
                    />
                  </div>
                  <div className="om-dla-form-grid om-dla-form-grid--three">
                    {(['image', 'video', 'audio'] as const).map(modality => {
                      const eligible = snapshot.mediaProviders.filter(p => p.modalities.includes(modality));
                      return (
                        <div key={modality} className="om-dla-field">
                          <span className="om-dla-field-label">
                            {modality === 'image'
                              ? t('Image default')
                              : modality === 'video'
                                ? t('Video default')
                                : t('Audio default')}
                          </span>
                          <Select
                            label={modality}
                            className={FORM_SELECT_CLASS}
                            value={snapshot.defaultMediaProviders[modality] ?? '__auto__'}
                            onCommit={value => void handleModalityDefault(modality, value)}
                            options={[
                              { value: '__auto__', label: t('Auto') },
                              ...eligible.map(item => ({
                                value: item.providerId,
                                label: item.hasApiKey ? `${item.label} ✓` : item.label,
                              })),
                            ]}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            <section className="om-dla-section">
              <h2 className="om-subtitle">
                {t('Multimodal Providers')} ({configuredMediaCount}/{snapshot.mediaProviders.length})
              </h2>
              <div className="om-dla-media-grid">
                {snapshot.mediaProviders.map(row => {
                  const isEditing = editingMediaId === row.providerId;
                  return (
                    <div key={row.providerId} className="om-dla-media-card">
                      <div className="om-dla-media-card-head">
                        <strong>{row.label}</strong>
                        <StatusPill tone={row.hasApiKey ? 'success' : 'neutral'}>
                          {row.hasApiKey
                            ? row.source === 'env'
                              ? t('Env key')
                              : row.keyMask || t('Configured')
                            : t('Not set')}
                        </StatusPill>
                      </div>
                      <div className="om-dla-modalities">
                        {row.modalities.map(mod => (
                          <span key={mod} className="om-badge">
                            {modalityLabel(mod, t)}
                          </span>
                        ))}
                      </div>
                      {isEditing ? (
                        <>
                          <Input
                            size="default"
                            value={mediaBaseUrl}
                            onValueChange={setMediaBaseUrl}
                            placeholder={row.baseUrl}
                            aria-label={`${row.label} Base URL`}
                          />
                          <Input
                            size="default"
                            value={mediaModel}
                            onValueChange={setMediaModel}
                            placeholder={row.defaultModel || t('Default model')}
                            aria-label={`${row.label} Default Model`}
                          />
                          <Input
                            size="default"
                            type="password"
                            value={mediaApiKey}
                            onValueChange={setMediaApiKey}
                            placeholder={row.hasApiKey ? t('Leave blank to keep key') : t('Paste API key')}
                            aria-label={`${row.label} API Key`}
                          />
                          <div className="om-dla-row-actions">
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              loading={busyKey === `save-media-${row.providerId}`}
                              onClick={() => void handleSaveMedia(row.providerId)}
                            >
                              {t('Save')}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              loading={busyKey === `test-media-${row.providerId}`}
                              onClick={() => void handleTestMedia(row.providerId)}
                            >
                              {t('Test')}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setEditingMediaId(null)}
                            >
                              {t('Cancel')}
                            </Button>
                          </div>
                        </>
                      ) : (
                        <div className="om-dla-row-actions">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => beginEditMediaProvider(row)}
                          >
                            {row.hasApiKey ? t('Edit') : t('Configure')}
                          </Button>
                          {row.hasApiKey && (
                            <>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                loading={busyKey === `test-media-${row.providerId}`}
                                onClick={() => void handleTestMedia(row.providerId)}
                              >
                                {t('Test')}
                              </Button>
                              <Button
                                type="button"
                                variant="danger"
                                size="xs"
                                icon={<RiDeleteBinLine />}
                                aria-label={t('Delete')}
                                loading={busyKey === `clear-media-${row.providerId}`}
                                onClick={() =>
                                  void runAction(
                                    `clear-media-${row.providerId}`,
                                    async () => {
                                      await deleteDesktopByokMediaProvider(row.providerId);
                                      trackLocalByokMediaDelete(row.providerId);
                                    },
                                    t('Key removed'),
                                  )
                                }
                              />
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </TabPanel>

        <TabPanel value="legacy">
          <div className="om-dla-tab-stack">
            <section className="om-dla-section">
              <div className="om-dla-section-head">
                <div className="om-dla-section-copy">
                  <h2 className="om-subtitle">{t('Import from Legacy Desktop')}</h2>
                  <p className="om-muted">
                    {t(
                      'Read-only import of provider endpoints and API keys from your previous OpenDesign desktop installation into the new OS Keychain store.',
                    )}
                  </p>
                </div>
                <StatusPill
                  tone={
                    snapshot.legacyScan.foundLegacyDir ||
                    snapshot.legacyScan.mediaEntries.length > 0 ||
                    snapshot.legacyScan.textHints.length > 0
                      ? 'success'
                      : 'neutral'
                  }
                >
                  {snapshot.legacyScan.foundLegacyDir ||
                  snapshot.legacyScan.mediaEntries.length > 0 ||
                  snapshot.legacyScan.textHints.length > 0
                    ? t('Config detected')
                    : t('No legacy config found')}
                </StatusPill>
              </div>

              {(snapshot.legacyScan.foundLegacyDir ||
                snapshot.legacyScan.mediaEntries.length > 0 ||
                snapshot.legacyScan.textHints.length > 0) && (
                <div className="om-dla-provider-row">
                  <div className="om-dla-provider-lead">
                    <span className="om-dla-icon-badge" aria-hidden="true">
                      <RiDownload2Line size={18} />
                    </span>
                    <div className="om-dla-provider-meta">
                      <div className="om-dla-provider-title">
                        <span>
                          {t('{text} text + {media} multimodal provider(s)', {
                            text: snapshot.legacyScan.textHints.length,
                            media: snapshot.legacyScan.mediaEntries.length,
                          })}
                        </span>
                      </div>
                      <span className="om-dla-provider-sub">
                        <code>
                          {snapshot.legacyScan.legacyDirLabel || snapshot.legacyScan.localStorageNote}
                        </code>
                      </span>
                    </div>
                  </div>
                  <div className="om-dla-row-actions">
                    {!snapshot.legacyScan.dismissed && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          void runAction('legacy-dismiss', async () => {
                            await dismissDesktopLegacyScan();
                            trackLocalLegacyImport('dismiss');
                          })
                        }
                      >
                        {t('Dismiss')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      icon={<RiDownload2Line />}
                      loading={busyKey === 'legacy-import'}
                      onClick={() =>
                        void runAction('legacy-import', async () => {
                          try {
                            const res = await importDesktopLegacyScan();
                            trackLocalLegacyImport('scan_success');
                            toast.showToast(
                              t('Imported {text} text and {media} media provider(s)', {
                                text: res.importedTextCount,
                                media: res.importedMediaCount,
                              }),
                              'info',
                            );
                          } catch (err) {
                            trackLocalLegacyImport('scan_failure');
                            throw err;
                          }
                        })
                      }
                    >
                      {t('One-click import')}
                    </Button>
                  </div>
                </div>
              )}

              <div className="om-dla-card">
                <div className="om-dla-section-copy">
                  <h3 className="om-subtitle">{t('Manual import')}</h3>
                  <p className="om-muted">
                    {t('Paste legacy models.json, provider JSON, or KEY=VALUE lines to import into OS Keychain.')}
                  </p>
                </div>
                <div className="om-dla-field">
                  <span className="om-dla-field-label">
                    {t('Manual fallback · paste models.json / provider JSON')}
                  </span>
                  <textarea
                    className="om-dla-textarea"
                    value={legacyPayload}
                    onChange={event => setLegacyPayload(event.target.value)}
                    placeholder={'{\n  "providers": {\n    "openai": { "apiKey": "sk-..." }\n  }\n}'}
                  />
                </div>
                <Divider />
                <div className="om-dla-form-footer">
                  <span className="om-muted">
                    {t('Read-only import into OS Keychain. Your legacy files are never modified.')}
                  </span>
                  <div className="om-dla-row-actions">
                    {legacyPayload.trim() && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setLegacyPayload('')}
                      >
                        {t('Clear')}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={!legacyPayload.trim()}
                      loading={busyKey === 'legacy-paste'}
                      onClick={() =>
                        void runAction('legacy-paste', async () => {
                          try {
                            const res = await importDesktopLegacyPaste(legacyPayload);
                            trackLocalLegacyImport('paste_success');
                            setLegacyPayload('');
                            toast.showToast(
                              t('Imported {text} text and {media} media provider(s)', {
                                text: res.importedTextCount,
                                media: res.importedMediaCount,
                              }),
                              'info',
                            );
                          } catch (err) {
                            trackLocalLegacyImport('paste_failure');
                            throw err;
                          }
                        })
                      }
                    >
                      {t('Import pasted JSON')}
                    </Button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </TabPanel>
      </Tabs>

      <StudioToastViewport {...toast} />
    </div>
  );
}
