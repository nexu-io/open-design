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
import { Badge } from "open-design-ui/badge";
import { Button } from "open-design-ui/button";
import { Divider } from "open-design-ui/divider";
import {
  Dropdown,
  DropdownContent,
  DropdownRadioGroup,
  DropdownRadioItem,
  DropdownTrigger,
} from "open-design-ui/dropdown";
import { Form, FormItem } from "open-design-ui/form";
import {
  RiArrowDownSLine,
  RiArrowUpSLine,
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
import { Paragraph, Text } from "open-design-ui/typography";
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
  const [expandedTextId, setExpandedTextId] = useState<string | null>(null);
  const [expandedMediaId, setExpandedMediaId] = useState<ByokMediaProviderId | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [textDrafts, setTextDrafts] = useState<Record<string, ProviderDraft>>({});
  const [mediaDrafts, setMediaDrafts] = useState<Record<string, ProviderDraft>>({});
  const [testResults, setTestResults] = useState<Record<string, ByokConnectionTestResult>>({});
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [mediaFilter, setMediaFilter] = useState<"all" | "image" | "video" | "audio">("all");

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setExpandedTextId((prev) => {
      if (prev) return prev;
      const firstConfigured = snapshot.textProviders.find((p) => p.isDefault || p.hasApiKey);
      return firstConfigured?.id ?? snapshot.textProviders[0]?.id ?? null;
    });
    setExpandedMediaId((prev) => {
      if (prev) return prev;
      const firstConfigured = snapshot.mediaProviders.find((p) => p.hasApiKey);
      return firstConfigured?.providerId ?? snapshot.mediaProviders[0]?.providerId ?? null;
    });
  }, [open, initialTab, snapshot.textProviders, snapshot.mediaProviders]);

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

  const renderStatusDot = (status: string) =>
    status === "ready" ? (
      <Badge dot variant="success" size="sm" />
    ) : status === "needs-key" ? (
      <Badge dot variant="warning" size="sm" />
    ) : (
      <span className="la-dot-idle" aria-hidden="true" />
    );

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
        <Alert variant="neutral" compact icon={<RiShieldKeyholeLine size={15} />} description={t.subtitle} />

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
            <div className="la-provider-stack">
              <div className="la-section-panel">
                <div className="la-section-row-head">
                  <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <Text size="sm" strong>
                      {t.cloudMcpSection}
                    </Text>
                    <Text size="xs" tone="muted">
                      {snapshot.cloudMcp.endpoint}
                    </Text>
                  </div>
                  <span className="la-status-inline">
                    {snapshot.cloudMcp.connected ? (
                      <Badge dot variant="success" size="sm" />
                    ) : (
                      <span className="la-dot-idle" aria-hidden="true" />
                    )}
                    <Text size="xs" tone={snapshot.cloudMcp.connected ? "success" : "muted"}>
                      {snapshot.cloudMcp.connected
                        ? `${copy.topbar.mcpConnected}${snapshot.cloudMcp.toolCount ? ` · ${String(snapshot.cloudMcp.toolCount)} ${copy.sidebar.cloudMcpTools}` : ""}`
                        : copy.topbar.mcpDisconnected}
                    </Text>
                  </span>
                </div>

                <Paragraph tone="muted">{t.cloudMcpDesc}</Paragraph>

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

              <Divider />

              {snapshot.providers.map((p) => (
                <div key={p.id} className="la-section-panel">
                  <div className="la-section-row-head">
                    <div className="la-row-actions">
                      <Text size="sm" strong>
                        {p.label}
                      </Text>
                      {p.version && (
                        <Text size="xs" code tone="muted">
                          {p.version}
                        </Text>
                      )}
                    </div>
                    <span className="la-status-inline">
                      {renderStatusDot(p.authStatus)}
                      <Text
                        size="xs"
                        tone={
                          p.authStatus === "ready"
                            ? "success"
                            : p.authStatus === "needs-key"
                              ? "warning"
                              : "muted"
                        }
                      >
                        {p.authStatus === "ready"
                          ? t.cliReady
                          : p.authStatus === "needs-key"
                            ? t.cliNeedsKey
                            : t.cliMissing}
                      </Text>
                    </span>
                  </div>
                  {p.detail && (
                    <Text size="xs" tone="muted">
                      {p.detail}
                    </Text>
                  )}
                </div>
              ))}
            </div>
          </TabsPanel>

          {/* Tab 2: Text BYOK for Built-in Pi Agent (Compact Accordion + open-design-ui Form/Input) */}
          <TabsPanel value="text">
            <div className="la-provider-stack">
              {snapshot.textProviders.map((p) => {
                const draft = getTextDraft(p);
                const test = testResults[`text:${p.id}`];
                const isOpen = expandedTextId === p.id;
                return (
                  <div key={p.id} className="la-provider-item" data-expanded={isOpen ? "true" : undefined}>
                    <button
                      type="button"
                      className="la-provider-summary"
                      aria-expanded={isOpen}
                      onClick={() => setExpandedTextId(isOpen ? null : p.id)}
                    >
                      <div className="la-provider-summary-left">
                        {p.hasApiKey || !p.requiresApiKey ? (
                          <Badge dot variant="success" size="sm" />
                        ) : (
                          <span className="la-dot-idle" aria-hidden="true" />
                        )}
                        <Text size="sm" strong>
                          {p.label}
                        </Text>
                        <Text size="xs" code tone="muted">
                          {p.protocol}
                        </Text>
                        {p.isDefault && (
                          <Text size="xs" code tone="success">
                            {t.isDefault}
                          </Text>
                        )}
                      </div>
                      <div className="la-provider-summary-right">
                        <Text size="xs" tone={p.hasApiKey ? "success" : "muted"}>
                          {p.hasApiKey
                            ? `${t.keychainTag} · ${p.keyMask ?? "••••"}`
                            : p.requiresApiKey
                              ? t.unconfiguredTag
                              : t.localNoKeyTag}
                        </Text>
                        {isOpen ? <RiArrowUpSLine size={16} /> : <RiArrowDownSLine size={16} />}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="la-provider-editor">
                        <Divider />
                        <Form size="default" onSubmit={(e) => e.preventDefault()}>
                          <div className="la-settings-grid-2">
                            <FormItem label={t.providerBaseUrl}>
                              <Input
                                size="default"
                                value={draft.baseUrl}
                                onValueChange={(val) => setTextDraftField(p, "baseUrl", val)}
                              />
                            </FormItem>
                            <FormItem label={t.providerModel}>
                              <Input
                                size="default"
                                value={draft.model}
                                onValueChange={(val) => setTextDraftField(p, "model", val)}
                              />
                            </FormItem>
                          </div>

                          {p.requiresApiKey && (
                            <FormItem label={t.providerApiKey}>
                              <Input
                                size="default"
                                type="password"
                                placeholder={p.keyMask ? `${p.keyMask} (${t.keychainTag})` : t.providerApiKeyPlaceholder}
                                value={draft.apiKey}
                                onValueChange={(val) => setTextDraftField(p, "apiKey", val)}
                              />
                            </FormItem>
                          )}
                        </Form>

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
                            <Text size="xs" tone={test.ok ? "success" : "danger"}>
                              {test.message} ({String(test.latencyMs)}ms)
                            </Text>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </TabsPanel>

          {/* Tab 3: All 14 Legacy Multimodal BYOK Providers (Official Dropdown + Tabs + Accordion) */}
          <TabsPanel value="media">
            <div className="la-provider-stack">
              <div className="la-section-panel">
                <div className="la-section-row-head">
                  <Text size="sm" strong>
                    {t.mediaRoutingTitle}
                  </Text>
                  <Tabs
                    value={snapshot.mediaRoutingMode}
                    onValueChange={(next) => void handleRoutingChange(next as MediaRoutingMode)}
                    variant="capsule"
                    size="mini"
                  >
                    <TabsList>
                      <TabsTrigger value="byok-first">{copy.chat.routingByokFirst}</TabsTrigger>
                      <TabsTrigger value="cloud-only">{copy.chat.routingCloudOnly}</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>

                <Text size="xs" tone="muted">
                  {t.mediaRoutingDesc}
                </Text>

                {/* Official open-design-ui Dropdowns for Default Image / Video / Audio Providers */}
                <div className="la-settings-grid-3">
                  {(["image", "video", "audio"] as const).map((mod) => {
                    const label =
                      mod === "image" ? t.defaultImage : mod === "video" ? t.defaultVideo : t.defaultAudio;
                    const options = configuredFor(mod);
                    const currentId = snapshot.defaultMediaProviders[mod];
                    const currentLabel =
                      options.find((opt) => opt.providerId === currentId)?.label ?? t.autoSelect;
                    return (
                      <div key={mod} className="la-dropdown-field">
                        <Text size="xs" tone="muted">
                          {label}
                        </Text>
                        <Dropdown>
                          <DropdownTrigger size="sm" className="la-dropdown-field-trigger">
                            <span className="la-picker-label">{currentLabel}</span>
                            <RiArrowDownSLine size={14} />
                          </DropdownTrigger>
                          <DropdownContent
                            placement="bottom-start"
                            positionerClassName="la-dropdown-above-modal"
                            className="la-dropdown-panel"
                          >
                            <DropdownRadioGroup
                              value={currentId ?? "__auto__"}
                              onValueChange={(val) => {
                                const resolved = val === "__auto__" ? null : (val as ByokMediaProviderId);
                                void handleRoutingChange(snapshot.mediaRoutingMode, { [mod]: resolved });
                              }}
                            >
                              <DropdownRadioItem value="__auto__">{t.autoSelect}</DropdownRadioItem>
                              {options.map((opt) => (
                                <DropdownRadioItem key={opt.providerId} value={opt.providerId}>
                                  {opt.label}
                                </DropdownRadioItem>
                              ))}
                            </DropdownRadioGroup>
                          </DropdownContent>
                        </Dropdown>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Official open-design-ui Tabs for Modality Filtering */}
              <Tabs
                value={mediaFilter}
                onValueChange={(next) => setMediaFilter(next as "all" | "image" | "video" | "audio")}
                variant="capsule"
                size="mini"
              >
                <TabsList>
                  <TabsTrigger value="all">
                    {t.filterAll} ({String(snapshot.mediaProviders.length)})
                  </TabsTrigger>
                  <TabsTrigger value="image" icon={<RiImageLine size={13} />}>
                    {t.filterImage} ({String(snapshot.mediaProviders.filter((m) => m.modalities.includes("image")).length)})
                  </TabsTrigger>
                  <TabsTrigger value="video" icon={<RiVideoLine size={13} />}>
                    {t.filterVideo} ({String(snapshot.mediaProviders.filter((m) => m.modalities.includes("video")).length)})
                  </TabsTrigger>
                  <TabsTrigger value="audio" icon={<RiVolumeUpLine size={13} />}>
                    {t.filterAudio} ({String(snapshot.mediaProviders.filter((m) => m.modalities.includes("audio")).length)})
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              {/* Compact Accordion List of All 14 Legacy Multimodal Providers */}
              {filteredMedia.map((p) => {
                const draft = getMediaDraft(p);
                const test = testResults[`media:${p.providerId}`];
                const isOpen = expandedMediaId === p.providerId;
                return (
                  <div key={p.providerId} className="la-provider-item" data-expanded={isOpen ? "true" : undefined}>
                    <button
                      type="button"
                      className="la-provider-summary"
                      aria-expanded={isOpen}
                      onClick={() => setExpandedMediaId(isOpen ? null : p.providerId)}
                    >
                      <div className="la-provider-summary-left">
                        {p.hasApiKey ? (
                          <Badge dot variant="success" size="sm" />
                        ) : (
                          <span className="la-dot-idle" aria-hidden="true" />
                        )}
                        <Text size="sm" strong>
                          {p.label}
                        </Text>
                        {p.modalities.map((m) => (
                          <Text key={m} size="xs" code tone="muted">
                            {m}
                          </Text>
                        ))}
                      </div>
                      <div className="la-provider-summary-right">
                        <Text size="xs" tone={p.hasApiKey ? "success" : "muted"}>
                          {p.source === "keychain"
                            ? `${t.keychainTag} · ${p.keyMask ?? "••••"}`
                            : p.source === "env"
                              ? `${t.envTag} · ${p.keyMask ?? "••••"}`
                              : t.unconfiguredTag}
                        </Text>
                        {isOpen ? <RiArrowUpSLine size={16} /> : <RiArrowDownSLine size={16} />}
                      </div>
                    </button>

                    {isOpen && (
                      <div className="la-provider-editor">
                        <Divider />
                        <Form size="default" onSubmit={(e) => e.preventDefault()}>
                          <div className="la-settings-grid-2">
                            <FormItem label={t.providerBaseUrl}>
                              <Input
                                size="default"
                                value={draft.baseUrl}
                                onValueChange={(val) => setMediaDraftField(p, "baseUrl", val)}
                              />
                            </FormItem>
                            <FormItem label={t.providerModel}>
                              <Input
                                size="default"
                                value={draft.model}
                                onValueChange={(val) => setMediaDraftField(p, "model", val)}
                              />
                            </FormItem>
                          </div>

                          <FormItem label={t.providerApiKey}>
                            <Input
                              size="default"
                              type="password"
                              placeholder={p.keyMask ? `${p.keyMask} (${p.source})` : t.providerApiKeyPlaceholder}
                              value={draft.apiKey}
                              onValueChange={(val) => setMediaDraftField(p, "apiKey", val)}
                            />
                          </FormItem>
                        </Form>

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
                            <Text size="xs" tone={test.ok ? "success" : "danger"}>
                              {test.message} ({String(test.latencyMs)}ms)
                            </Text>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </TabsPanel>

          {/* Tab 4: Clean Legacy 0.27.x Migration */}
          <TabsPanel value="legacy">
            <div className="la-provider-stack">
              <div className="la-section-panel">
                <div className="la-section-row-head">
                  <Text size="sm" strong>
                    {t.legacyScanTitle}
                  </Text>
                  {snapshot.legacyScan.legacyDirLabel && (
                    <Text size="xs" code tone="success">
                      {snapshot.legacyScan.legacyDirLabel}
                    </Text>
                  )}
                </div>
                <Text size="xs" tone="muted">
                  {snapshot.legacyScan.localStorageNote}
                </Text>

                <div className="la-row-actions">
                  {snapshot.legacyScan.textHints.map((hint) => (
                    <Text key={`t:${hint.id}`} size="xs" code>
                      Text · {hint.label} ({hint.keyMask})
                    </Text>
                  ))}
                  {snapshot.legacyScan.mediaEntries.map((entry) => (
                    <Text key={`m:${entry.providerId}`} size="xs" code tone="success">
                      Media · {entry.providerId} ({entry.keyMask ?? "••••"})
                    </Text>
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

              <div className="la-section-panel">
                <Text size="sm" strong>
                  {t.legacyPasteTitle}
                </Text>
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
