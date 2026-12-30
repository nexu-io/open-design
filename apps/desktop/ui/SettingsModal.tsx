import { useEffect, useState } from "react";
import type {
  ByokConnectionTestResult,
  ByokMediaProviderId,
  ByokMediaProviderSummary,
  ByokTextProviderSummary,
  LocalAgentBootstrapSnapshot,
  MediaRoutingMode,
} from "@open-design/bridge-contract";
import { Alert } from "open-design-ui/alert";
import { Button } from "open-design-ui/button";
import {
  RiCheckLine,
  RiCloudLine,
  RiCloudOffLine,
  RiDeleteBin6Line,
  RiDownloadCloud2Line,
  RiImageLine,
  RiKey2Line,
  RiRefreshLine,
  RiShieldKeyholeLine,
  RiTerminalBoxLine,
  RiVideoLine,
  RiVolumeUpLine,
} from "open-design-ui/icons";
import { Input } from "open-design-ui/input";
import { Modal } from "open-design-ui/modal";
import { Tabs, TabsList, TabsPanel, TabsTrigger } from "open-design-ui/tabs";
import type localAgentCopy from "../src/i18n/local-agent.json";
import type { WorkbenchBridge } from "./bridge.js";

type CopyBundle = (typeof localAgentCopy)["zh"];

export interface SettingsModalProps {
  readonly open: boolean;
  readonly initialTab: "byoa" | "text" | "media" | "legacy";
  readonly onClose: () => void;
  readonly snapshot: LocalAgentBootstrapSnapshot;
  readonly bridge: WorkbenchBridge;
  readonly copy: CopyBundle;
  readonly onSnapshotPatch: (patch: Partial<LocalAgentBootstrapSnapshot>) => void;
  readonly onRefreshAll: () => Promise<void>;
}

interface ProviderDraft {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export function SettingsModal({
  open,
  initialTab,
  onClose,
  snapshot,
  bridge,
  copy,
  onSnapshotPatch,
  onRefreshAll,
}: SettingsModalProps) {
  const [tab, setTab] = useState<string>(initialTab);
  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [textDrafts, setTextDrafts] = useState<Record<string, ProviderDraft>>({});
  const [mediaDrafts, setMediaDrafts] = useState<Record<string, ProviderDraft>>({});
  const [testResults, setTestResults] = useState<Record<string, ByokConnectionTestResult>>({});
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [mediaFilter, setMediaFilter] = useState<"all" | "image" | "video" | "audio">("all");

  const t = copy.settings;

  const getTextDraft = (p: ByokTextProviderSummary): ProviderDraft =>
    textDrafts[p.id] ?? { baseUrl: p.baseUrl, model: p.defaultModel, apiKey: "" };

  const setTextDraftField = (p: ByokTextProviderSummary, field: keyof ProviderDraft, value: string): void => {
    setTextDrafts((prev) => ({
      ...prev,
      [p.id]: { ...getTextDraft(p), [field]: value },
    }));
  };

  const getMediaDraft = (p: ByokMediaProviderSummary): ProviderDraft =>
    mediaDrafts[p.providerId] ?? { baseUrl: p.baseUrl, model: p.defaultModel ?? "", apiKey: "" };

  const setMediaDraftField = (p: ByokMediaProviderSummary, field: keyof ProviderDraft, value: string): void => {
    setMediaDrafts((prev) => ({
      ...prev,
      [p.providerId]: { ...getMediaDraft(p), [field]: value },
    }));
  };

  const handleSaveText = async (p: ByokTextProviderSummary, setAsDefault?: boolean): Promise<void> => {
    const draft = getTextDraft(p);
    setBusyKey(`text-save-${p.id}`);
    setNotice(null);
    try {
      const updated = await bridge.saveTextProvider({
        id: p.id,
        label: p.label,
        protocol: p.protocol,
        baseUrl: draft.baseUrl,
        defaultModel: draft.model || p.defaultModel,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : { preserveExistingKey: true }),
        ...(setAsDefault !== undefined ? { setAsDefault } : {}),
      });
      onSnapshotPatch({ textProviders: updated });
      setTextDrafts((prev) => ({
        ...prev,
        [p.id]: { baseUrl: draft.baseUrl, model: draft.model || p.defaultModel, apiKey: "" },
      }));
      const providers = await bridge.refreshProviders();
      onSnapshotPatch({ providers });
      setNotice({ kind: "ok", text: `${p.label} · ${t.saved}` });
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Save failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestText = async (p: ByokTextProviderSummary): Promise<void> => {
    const draft = getTextDraft(p);
    setBusyKey(`text-test-${p.id}`);
    setNotice(null);
    try {
      const res = await bridge.testTextProvider({
        id: p.id,
        protocol: p.protocol,
        baseUrl: draft.baseUrl,
        model: draft.model,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
      });
      setTestResults((prev) => ({ ...prev, [`text:${p.id}`]: res }));
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Test failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearText = async (p: ByokTextProviderSummary): Promise<void> => {
    setBusyKey(`text-del-${p.id}`);
    setNotice(null);
    try {
      const updated = await bridge.deleteTextProvider(p.id);
      onSnapshotPatch({ textProviders: updated });
      const providers = await bridge.refreshProviders();
      onSnapshotPatch({ providers });
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Delete failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveMedia = async (p: ByokMediaProviderSummary): Promise<void> => {
    const draft = getMediaDraft(p);
    setBusyKey(`media-save-${p.providerId}`);
    setNotice(null);
    try {
      const updated = await bridge.saveMediaProvider({
        providerId: p.providerId,
        baseUrl: draft.baseUrl,
        defaultModel: draft.model || p.defaultModel,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : { preserveExistingKey: true }),
      });
      onSnapshotPatch({ mediaProviders: updated });
      setMediaDrafts((prev) => ({
        ...prev,
        [p.providerId]: { baseUrl: draft.baseUrl, model: draft.model || p.defaultModel || "", apiKey: "" },
      }));
      setNotice({ kind: "ok", text: `${p.label} · ${t.saved}` });
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Save failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleTestMedia = async (p: ByokMediaProviderSummary): Promise<void> => {
    const draft = getMediaDraft(p);
    setBusyKey(`media-test-${p.providerId}`);
    setNotice(null);
    try {
      const res = await bridge.testMediaProvider({
        providerId: p.providerId,
        baseUrl: draft.baseUrl,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
      });
      setTestResults((prev) => ({ ...prev, [`media:${p.providerId}`]: res }));
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Test failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleClearMedia = async (p: ByokMediaProviderSummary): Promise<void> => {
    setBusyKey(`media-del-${p.providerId}`);
    setNotice(null);
    try {
      const updated = await bridge.deleteMediaProvider(p.providerId);
      onSnapshotPatch({ mediaProviders: updated });
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Delete failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRoutingChange = async (
    nextMode: MediaRoutingMode,
    defaults?: {
      readonly image?: ByokMediaProviderId | null;
      readonly video?: ByokMediaProviderId | null;
      readonly audio?: ByokMediaProviderId | null;
    },
  ): Promise<void> => {
    setNotice(null);
    try {
      const updated = await bridge.updateMediaRouting({
        mediaRoutingMode: nextMode,
        ...(defaults ? { defaultMediaProviders: defaults } : {}),
      });
      onSnapshotPatch({
        mediaRoutingMode: updated.mediaRoutingMode,
        defaultMediaProviders: updated.defaultMediaProviders,
      });
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Routing update failed" });
    }
  };

  const handleConnectMcp = async (): Promise<void> => {
    setBusyKey("mcp-connect");
    setNotice(null);
    try {
      const status = await bridge.connectCloudMcp();
      onSnapshotPatch({ cloudMcp: status });
      setNotice({ kind: "ok", text: copy.topbar.mcpConnected });
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "OAuth failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDisconnectMcp = async (): Promise<void> => {
    setBusyKey("mcp-disconnect");
    setNotice(null);
    try {
      const status = await bridge.disconnectCloudMcp();
      onSnapshotPatch({ cloudMcp: status });
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Disconnect failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportScan = async (): Promise<void> => {
    setBusyKey("legacy-scan");
    setNotice(null);
    try {
      const res = await bridge.importLegacyScan();
      await onRefreshAll();
      setNotice({
        kind: "ok",
        text: `${t.importSuccess}: ${String(res.importedTextCount)} Text + ${String(res.importedMediaCount)} Media`,
      });
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Import failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportPaste = async (): Promise<void> => {
    if (!pasteText.trim()) return;
    setBusyKey("legacy-paste");
    setNotice(null);
    try {
      const res = await bridge.importLegacyPaste(pasteText);
      setPasteText("");
      await onRefreshAll();
      setNotice({
        kind: "ok",
        text: `${t.importSuccess}: ${String(res.importedTextCount)} Text + ${String(res.importedMediaCount)} Media`,
      });
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : "Parse failed" });
    } finally {
      setBusyKey(null);
    }
  };

  const filteredMedia =
    mediaFilter === "all"
      ? snapshot.mediaProviders
      : snapshot.mediaProviders.filter((m) => m.modalities.includes(mediaFilter));

  const configuredFor = (modality: "image" | "video" | "audio"): readonly ByokMediaProviderSummary[] =>
    snapshot.mediaProviders.filter((m) => m.hasApiKey && m.modalities.includes(modality));

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t.title}
      size="lg"
      className="la-settings-modal"
      footer={
        <div className="la-row-actions">
          <Button variant="primary" size="md" onClick={onClose}>
            {t.close}
          </Button>
        </div>
      }
    >
      <div className="la-settings-body">
        <Alert variant="neutral" icon={<RiShieldKeyholeLine size={16} />} description={t.subtitle} />

        {notice && (
          <Alert
            variant={notice.kind === "ok" ? "success" : "error"}
            compact
            closable
            onClose={() => setNotice(null)}
            description={notice.text}
          />
        )}

        <Tabs
          value={tab}
          onValueChange={(next) => setTab(String(next))}
          variant="capsule"
          size="small"
        >
          <TabsList>
            <TabsTrigger value="byoa" icon={<RiTerminalBoxLine size={14} />}>
              {t.tabByoa}
            </TabsTrigger>
            <TabsTrigger value="text" icon={<RiKey2Line size={14} />}>
              {t.tabTextByok}
            </TabsTrigger>
            <TabsTrigger value="media" icon={<RiImageLine size={14} />}>
              {t.tabMediaByok}
            </TabsTrigger>
            <TabsTrigger value="legacy" icon={<RiDownloadCloud2Line size={14} />}>
              {t.tabLegacy}
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: BYOA CLIs & Cloud MCP */}
          <TabsPanel value="byoa">
            <div className="la-provider-list">
              <div className="la-settings-card">
                <div className="la-settings-card-head">
                  <div>
                    <div className="la-artifact-title">{t.cloudMcpSection}</div>
                    <div className="la-artifact-sub">{snapshot.cloudMcp.endpoint}</div>
                  </div>
                  <span className={`la-pill ${snapshot.cloudMcp.connected ? "la-pill-brand" : ""}`}>
                    <span className={`la-dot ${snapshot.cloudMcp.connected ? "la-dot-ok" : "la-dot-muted"}`} />
                    {snapshot.cloudMcp.connected
                      ? `${copy.topbar.mcpConnected}${snapshot.cloudMcp.toolCount ? ` · ${String(snapshot.cloudMcp.toolCount)} ${copy.sidebar.cloudMcpTools}` : ""}`
                      : copy.topbar.mcpDisconnected}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "var(--od-muted)" }}>{t.cloudMcpDesc}</div>
                <div className="la-row-actions">
                  {snapshot.cloudMcp.connected ? (
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<RiCloudOffLine size={14} />}
                      loading={busyKey === "mcp-disconnect"}
                      onClick={() => void handleDisconnectMcp()}
                    >
                      {t.disconnectMcp}
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<RiCloudLine size={14} />}
                      loading={busyKey === "mcp-connect"}
                      onClick={() => void handleConnectMcp()}
                    >
                      {t.connectMcp}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<RiRefreshLine size={14} />}
                    loading={busyKey === "refresh-cli"}
                    onClick={async () => {
                      setBusyKey("refresh-cli");
                      setNotice(null);
                      try {
                        const next = await bridge.refreshProviders();
                        onSnapshotPatch({ providers: next });
                      } catch (error) {
                        setNotice({ kind: "err", text: error instanceof Error ? error.message : "Refresh failed" });
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                  >
                    {t.refreshCli}
                  </Button>
                </div>
              </div>

              {snapshot.providers.map((p) => (
                <div key={p.id} className="la-settings-card">
                  <div className="la-settings-card-head">
                    <div className="la-row-actions">
                      <span className="la-artifact-title">{p.label}</span>
                      {p.version && <span className="la-pill">{p.version}</span>}
                    </div>
                    <span
                      className={`la-pill ${p.authStatus === "ready" ? "la-pill-brand" : p.authStatus === "needs-key" ? "la-pill-warning" : ""}`}
                    >
                      <span
                        className={`la-dot ${p.authStatus === "ready" ? "la-dot-ok" : p.authStatus === "needs-key" ? "la-dot-warn" : "la-dot-muted"}`}
                      />
                      {p.authStatus === "ready"
                        ? t.cliReady
                        : p.authStatus === "needs-key"
                          ? t.cliNeedsKey
                          : t.cliMissing}
                    </span>
                  </div>
                  {p.detail && <div className="la-artifact-sub">{p.detail}</div>}
                </div>
              ))}
            </div>
          </TabsPanel>

          {/* Tab 2: Text BYOK for Built-in Pi Agent */}
          <TabsPanel value="text">
            <div className="la-provider-list">
              {snapshot.textProviders.map((p) => {
                const draft = getTextDraft(p);
                const test = testResults[`text:${p.id}`];
                return (
                  <div key={p.id} className="la-settings-card">
                    <div className="la-settings-card-head">
                      <div className="la-row-actions">
                        <span className="la-artifact-title">{p.label}</span>
                        <span className="la-pill">{p.protocol}</span>
                        {p.isDefault && <span className="la-pill la-pill-brand">{t.isDefault}</span>}
                      </div>
                      <span className={`la-pill ${p.hasApiKey ? "la-pill-brand" : ""}`}>
                        {p.hasApiKey
                          ? `${t.keychainTag} · ${p.keyMask ?? "••••"}`
                          : p.requiresApiKey
                            ? t.unconfiguredTag
                            : "Local No-Key"}
                      </span>
                    </div>

                    <div className="la-settings-grid">
                      <label className="la-field">
                        <span className="la-field-label">{t.providerBaseUrl}</span>
                        <Input
                          size="sm"
                          value={draft.baseUrl}
                          onValueChange={(val) => setTextDraftField(p, "baseUrl", val)}
                        />
                      </label>
                      <label className="la-field">
                        <span className="la-field-label">{t.providerModel}</span>
                        <Input
                          size="sm"
                          value={draft.model}
                          onValueChange={(val) => setTextDraftField(p, "model", val)}
                        />
                      </label>
                    </div>

                    {p.requiresApiKey && (
                      <label className="la-field">
                        <span className="la-field-label">{t.providerApiKey}</span>
                        <Input
                          size="sm"
                          type="password"
                          placeholder={p.keyMask ? `${p.keyMask} (${t.keychainTag})` : t.providerApiKeyPlaceholder}
                          value={draft.apiKey}
                          onValueChange={(val) => setTextDraftField(p, "apiKey", val)}
                        />
                      </label>
                    )}

                    <div className="la-row-actions">
                      <Button
                        variant="primary"
                        size="xs"
                        icon={<RiCheckLine size={13} />}
                        loading={busyKey === `text-save-${p.id}`}
                        onClick={() => void handleSaveText(p)}
                      >
                        {t.save}
                      </Button>
                      {!p.isDefault && (
                        <Button
                          variant="outline"
                          size="xs"
                          loading={busyKey === `text-save-${p.id}`}
                          onClick={() => void handleSaveText(p, true)}
                        >
                          {t.setDefault}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="xs"
                        loading={busyKey === `text-test-${p.id}`}
                        onClick={() => void handleTestText(p)}
                      >
                        {busyKey === `text-test-${p.id}` ? t.testing : t.test}
                      </Button>
                      {p.hasApiKey && (
                        <Button
                          variant="ghost"
                          size="xs"
                          icon={<RiDeleteBin6Line size={13} />}
                          loading={busyKey === `text-del-${p.id}`}
                          onClick={() => void handleClearText(p)}
                        >
                          {t.clearKey}
                        </Button>
                      )}
                      {test && (
                        <span className={test.ok ? "la-status-msg" : "la-status-err"}>
                          {test.message} ({String(test.latencyMs)}ms)
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </TabsPanel>

          {/* Tab 3: All 14 Legacy Multimodal BYOK Providers */}
          <TabsPanel value="media">
            <div className="la-provider-list">
              <div className="la-settings-card">
                <div className="la-settings-card-head">
                  <span className="la-artifact-title">{t.mediaRoutingTitle}</span>
                  <div className="la-row-actions">
                    <Button
                      variant={snapshot.mediaRoutingMode === "byok-first" ? "primary" : "outline"}
                      size="xs"
                      onClick={() => void handleRoutingChange("byok-first")}
                    >
                      {copy.chat.routingByokFirst}
                    </Button>
                    <Button
                      variant={snapshot.mediaRoutingMode === "cloud-only" ? "primary" : "outline"}
                      size="xs"
                      onClick={() => void handleRoutingChange("cloud-only")}
                    >
                      {copy.chat.routingCloudOnly}
                    </Button>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: "var(--od-muted)" }}>{t.mediaRoutingDesc}</div>

                <div className="la-settings-grid">
                  {(["image", "video", "audio"] as const).map((mod) => {
                    const label = mod === "image" ? t.defaultImage : mod === "video" ? t.defaultVideo : t.defaultAudio;
                    const options = configuredFor(mod);
                    return (
                      <label key={mod} className="la-field">
                        <span className="la-field-label">{label}</span>
                        <select
                          className="la-select"
                          value={snapshot.defaultMediaProviders[mod] ?? ""}
                          onChange={(e) => {
                            const val = e.target.value ? (e.target.value as ByokMediaProviderId) : null;
                            void handleRoutingChange(snapshot.mediaRoutingMode, { [mod]: val });
                          }}
                        >
                          <option value="">{t.autoSelect}</option>
                          {options.map((opt) => (
                            <option key={opt.providerId} value={opt.providerId}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="la-row-actions">
                {(["all", "image", "video", "audio"] as const).map((f) => (
                  <Button
                    key={f}
                    variant={mediaFilter === f ? "secondary" : "ghost"}
                    size="xs"
                    icon={
                      f === "image" ? (
                        <RiImageLine size={13} />
                      ) : f === "video" ? (
                        <RiVideoLine size={13} />
                      ) : f === "audio" ? (
                        <RiVolumeUpLine size={13} />
                      ) : undefined
                    }
                    onClick={() => setMediaFilter(f)}
                  >
                    {f.toUpperCase()} ({String(f === "all" ? snapshot.mediaProviders.length : snapshot.mediaProviders.filter((m) => m.modalities.includes(f)).length)})
                  </Button>
                ))}
              </div>

              {filteredMedia.map((p) => {
                const draft = getMediaDraft(p);
                const test = testResults[`media:${p.providerId}`];
                return (
                  <div key={p.providerId} className="la-settings-card">
                    <div className="la-settings-card-head">
                      <div className="la-row-actions">
                        <span className="la-artifact-title">{p.label}</span>
                        {p.modalities.map((m) => (
                          <span key={m} className="la-pill">
                            {m}
                          </span>
                        ))}
                      </div>
                      <span className={`la-pill ${p.hasApiKey ? "la-pill-brand" : ""}`}>
                        {p.source === "keychain"
                          ? `${t.keychainTag} · ${p.keyMask ?? "••••"}`
                          : p.source === "env"
                            ? `${t.envTag} · ${p.keyMask ?? "••••"}`
                            : t.unconfiguredTag}
                      </span>
                    </div>

                    <div className="la-settings-grid">
                      <label className="la-field">
                        <span className="la-field-label">{t.providerBaseUrl}</span>
                        <Input
                          size="sm"
                          value={draft.baseUrl}
                          onValueChange={(val) => setMediaDraftField(p, "baseUrl", val)}
                        />
                      </label>
                      <label className="la-field">
                        <span className="la-field-label">{t.providerModel}</span>
                        <Input
                          size="sm"
                          value={draft.model}
                          onValueChange={(val) => setMediaDraftField(p, "model", val)}
                        />
                      </label>
                    </div>

                    <label className="la-field">
                      <span className="la-field-label">{t.providerApiKey}</span>
                      <Input
                        size="sm"
                        type="password"
                        placeholder={p.keyMask ? `${p.keyMask} (${p.source})` : t.providerApiKeyPlaceholder}
                        value={draft.apiKey}
                        onValueChange={(val) => setMediaDraftField(p, "apiKey", val)}
                      />
                    </label>

                    <div className="la-row-actions">
                      <Button
                        variant="primary"
                        size="xs"
                        icon={<RiCheckLine size={13} />}
                        loading={busyKey === `media-save-${p.providerId}`}
                        onClick={() => void handleSaveMedia(p)}
                      >
                        {t.save}
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        loading={busyKey === `media-test-${p.providerId}`}
                        onClick={() => void handleTestMedia(p)}
                      >
                        {busyKey === `media-test-${p.providerId}` ? t.testing : t.test}
                      </Button>
                      {p.source === "keychain" && (
                        <Button
                          variant="ghost"
                          size="xs"
                          icon={<RiDeleteBin6Line size={13} />}
                          loading={busyKey === `media-del-${p.providerId}`}
                          onClick={() => void handleClearMedia(p)}
                        >
                          {t.clearKey}
                        </Button>
                      )}
                      {test && (
                        <span className={test.ok ? "la-status-msg" : "la-status-err"}>
                          {test.message} ({String(test.latencyMs)}ms)
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </TabsPanel>

          {/* Tab 4: Clean Legacy 0.27.x Migration */}
          <TabsPanel value="legacy">
            <div className="la-provider-list">
              <div className="la-settings-card">
                <div className="la-settings-card-head">
                  <span className="la-artifact-title">{t.legacyScanTitle}</span>
                  {snapshot.legacyScan.legacyDirLabel && (
                    <span className="la-pill la-pill-brand">{snapshot.legacyScan.legacyDirLabel}</span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: "var(--od-muted)" }}>{snapshot.legacyScan.localStorageNote}</div>

                <div className="la-row-actions">
                  {snapshot.legacyScan.textHints.map((hint) => (
                    <span key={`t:${hint.id}`} className="la-pill la-pill-info">
                      Text · {hint.label} ({hint.keyMask})
                    </span>
                  ))}
                  {snapshot.legacyScan.mediaEntries.map((entry) => (
                    <span key={`m:${entry.providerId}`} className="la-pill la-pill-brand">
                      Media · {entry.providerId} ({entry.keyMask ?? "••••"})
                    </span>
                  ))}
                </div>

                {(snapshot.legacyScan.textHints.length > 0 || snapshot.legacyScan.mediaEntries.length > 0) && (
                  <div className="la-row-actions">
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<RiDownloadCloud2Line size={14} />}
                      loading={busyKey === "legacy-scan"}
                      onClick={() => void handleImportScan()}
                    >
                      {t.importDetected}
                    </Button>
                  </div>
                )}
              </div>

              <div className="la-settings-card">
                <div className="la-artifact-title">{t.legacyPasteTitle}</div>
                <textarea
                  className="la-textarea-paste"
                  placeholder={t.legacyPastePlaceholder}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                />
                <div className="la-row-actions">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!pasteText.trim()}
                    loading={busyKey === "legacy-paste"}
                    onClick={() => void handleImportPaste()}
                  >
                    {t.importPasted}
                  </Button>
                </div>
              </div>
            </div>
          </TabsPanel>
        </Tabs>
      </div>
    </Modal>
  );
}
