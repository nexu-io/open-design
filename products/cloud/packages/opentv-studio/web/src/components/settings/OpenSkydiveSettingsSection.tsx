import { LegacyVoiceServices } from './LegacyVoiceServices';
import { BRAND } from '@shared/brand';
import { visibleInterval } from '@/utils/visibleInterval';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiDownload2Line from 'open-design-ui/icons/download-2-line';
import RiMicLine from 'open-design-ui/icons/mic-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiShieldCheckLine from 'open-design-ui/icons/shield-check-line';
import RiStopLine from 'open-design-ui/icons/stop-line';
import { Button } from 'open-design-ui/button';
import { getHost, nativePermissions, relaunchAndReturn, type NativePermissionSnapshot } from '../../host';
import { useI18n } from '../../store/useI18n';
import { useAppStore } from '../../store/useAppStore';
import { LazyStyle } from '../common/LazyStyle';
import voiceCss from '@/components/voice/voiceStyles';
import { OpenSkydiveLocalModelLibrary, mlxHardware, type LocalModelEntry } from './OpenSkydiveLocalModelLibrary';
import {
  observeOpenSkydiveVisibility,
  readOpenSkydivePrefs,
  subscribeOpenSkydivePrefs,
  writeOpenSkydivePrefs,
  type OpenSkydiveMode,
  type OpenSkydivePrefs,
  type OpenSkydiveSttEngine,
  type VisionModelOption,
} from '../voice/openSkydivePrefs';

// LocalModelEntry is defined and exported by OpenSkydiveLocalModelLibrary.

function formatSize(mb: number | null): string {
  if (mb === null) return '—';
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

export function OpenSkydiveSettingsSection() {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const accountStatus = useAppStore((s) => s.accountStatus);
  const providers = useAppStore((s) => s.providers);
  const setSettingsSection = useAppStore((s) => s.setSettingsSection);
  const pushToast = useAppStore((s) => s.pushToast);

  const [duplexReady, setDuplexReady] = useState(false);
  const [prefs, setPrefs] = useState<OpenSkydivePrefs>(() => readOpenSkydivePrefs());
  const duplex = prefs.sttEngine === 'duplex';
  const [visionModels, setVisionModels] = useState<VisionModelOption[]>([]);
  const [defaultVisionSpec, setDefaultVisionSpec] = useState<string>('');
  const [localModels, setLocalModels] = useState<LocalModelEntry[]>([]);
  const [totalMb, setTotalMb] = useState<number | null>(0);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [vlmStarting, setVlmStarting] = useState(false);

  const [micGranted, setMicGranted] = useState(false);
  const [osPerms, setOsPerms] = useState({ supported: false, accessibility: false, screenCapture: false });
  const [osHint, setOsHint] = useState<string | null>(null);
  const host = getHost();
  const isDesktopApp = host.surface === 'desktop' && host.available(nativePermissions);

  useEffect(() => subscribeOpenSkydivePrefs(setPrefs), []);

  const visibleSignal = useRef<AbortSignal | null>(null);
  const fetchStatus = useCallback(async () => {
    const signal = visibleSignal.current;
    if (!signal || signal.aborted || document.hidden) return;
    try {
      const qs = `?locale=${encodeURIComponent(locale)}`;
      const [statusRes, localRes] = await Promise.all([
        fetch(`/api/voice-companion/status${qs}${duplex ? '&duplex=1' : ''}`, { signal }),
        fetch(`/api/voice-companion/local-models${qs}`, { signal }),
      ]);
      if (statusRes.ok) {
        const data = (await statusRes.json()) as {
          amphionLiveReady?: boolean;
          visionModels?: VisionModelOption[];
          defaultVisionModel?: string;
        };
        if (signal.aborted) return;
        setDuplexReady(data.amphionLiveReady === true);
        if (Array.isArray(data.visionModels)) setVisionModels(data.visionModels);
        if (data.defaultVisionModel) {
          setDefaultVisionSpec(data.defaultVisionModel);
          const cur = readOpenSkydivePrefs();
          const exists = data.visionModels?.some((m) => m.spec === cur.visionModelSpec && m.available);
          if (!cur.visionModelSpec || !exists) {
            writeOpenSkydivePrefs({ visionModelSpec: data.defaultVisionModel });
          }
        }
      }
      if (localRes.ok) {
        const ldata = (await localRes.json()) as { models: LocalModelEntry[]; totalInstalledMb: number | null };
        if (signal.aborted) return;
        setLocalModels(ldata.models || []);
        setTotalMb(ldata.totalInstalledMb ?? null);
      }
    } catch {
      // Ignore transient poll errors.
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [duplex, locale]);

  const refreshPermissions = useCallback(async () => {
    if (host.available(nativePermissions)) {
      const res = await host.invoke<NativePermissionSnapshot>(nativePermissions, 'getStatus').catch(() => null);
      if (res?.ok && res.data) {
        setMicGranted(Boolean(res.data.microphone));
        setOsPerms({
          supported: res.data.supported,
          accessibility: res.data.accessibility,
          screenCapture: res.data.screenCapture,
        });
        return;
      }
    }
    try {
      if (navigator.permissions) {
        const st = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        setMicGranted(st.state === 'granted');
      }
    } catch {
      // Ignore unsupported permissions query.
    }
    try {
      const res = await fetch('/api/voice-companion/os-permissions');
      if (res.ok) {
        const data = (await res.json()) as { supported: boolean; accessibility: boolean; screenCapture: boolean };
        setOsPerms(data);
      }
    } catch {
      // Ignore.
    }
  }, [host]);

  useEffect(() => {
    return observeOpenSkydiveVisibility((signal) => {
      visibleSignal.current = signal;
      void fetchStatus();
      void refreshPermissions();
    });
  }, [fetchStatus, refreshPermissions, providers, accountStatus?.signedIn]);

  // Poll native TCC permissions every 1.5s while this settings page is open so toggles update immediately.
  useEffect(() => {
    return visibleInterval(() => void refreshPermissions(), 1500, null);
  }, [refreshPermissions]);

  // Poll while downloading or starting local VLM so speed/progress stays live.
  useEffect(() => {
    const active = localModels.some((m) => m.downloadState === 'downloading' || m.starting || m.verifying) || vlmStarting;
    if (!active) return;
    return visibleInterval(() => void fetchStatus(), 1500, null);
  }, [localModels, vlmStarting, fetchStatus]);

  const activeSpec = prefs.visionModelSpec || defaultVisionSpec;
  const activeOption = useMemo(
    () => visionModels.find((m) => m.spec === activeSpec) ?? visionModels[0],
    [visionModels, activeSpec],
  );

  const groupedModels = useMemo(() => {
    const order: Array<VisionModelOption['group']> = ['opendesign', 'byok', 'local-builtin', 'local-ollama'];
    const map = new Map<VisionModelOption['group'], { label: string; items: VisionModelOption[] }>();
    for (const m of visionModels) {
      const existing = map.get(m.group);
      if (existing) {
        existing.items.push(m);
      } else {
        map.set(m.group, { label: m.groupLabel, items: [m] });
      }
    }
    return order
      .map((g) => (map.has(g) ? { group: g, ...map.get(g)! } : null))
      .filter((x): x is { group: VisionModelOption['group']; label: string; items: VisionModelOption[] } => Boolean(x));
  }, [visionModels]);

  const byokCount = useMemo(
    () => providers.filter((p) => (p.kind === 'openai-compatible' || p.kind === 'atlascloud') && p.enabled && p.hasApiKey).length,
    [providers],
  );

  const localVlmEntry = localModels.find((m) => m.id === 'qwen2.5-vl-7b');

  const handleSelectVisionModel = (spec: string) => {
    writeOpenSkydivePrefs({ visionModelSpec: spec });
    const chosen = visionModels.find((m) => m.spec === spec);
    if (chosen) {
      pushToast(isZh ? `OpenSkydive 看屏模型已切换为 ${chosen.label}` : `Switched OpenSkydive vision model to ${chosen.label}`, 'success');
    }
  };

  const handleStartLocalVlm = async () => {
    setVlmStarting(true);
    try {
      const res = await fetch('/api/voice-companion/local-models/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'qwen2.5-vl-7b' }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; running?: boolean; starting?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        pushToast(data.error || (isZh ? '启动内置本地视觉模型失败' : 'Failed to start local VLM'), 'error');
      } else {
        pushToast(
          data.running ? t.agentFeedback.providerReady
            : (isZh ? '正在加载 Qwen2.5-VL-7B 到本机 Apple Silicon...' : 'Loading Qwen2.5-VL-7B on Apple Silicon...'),
          'info',
        );
      }
      await fetchStatus();
    } finally {
      setVlmStarting(false);
    }
  };
  const handleStopLocalVlm = async () => {
    setBusyId('qwen2.5-vl-7b');
    try {
      await fetch('/api/voice-companion/local-models/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'qwen2.5-vl-7b' }),
      });
      pushToast(isZh ? '已停止内置本地视觉引擎，释放内存' : 'Stopped local VLM server', 'info');
      await fetchStatus();
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadModel = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch('/api/voice-companion/local-models/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        pushToast(data.error || (isZh ? '下载启动失败' : 'Failed to start download'), 'error');
      }
      await fetchStatus();
    } finally {
      setBusyId(null);
    }
  };

  const handlePauseModel = async (id: string) => {
    setBusyId(id);
    try {
      await fetch('/api/voice-companion/local-models/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      await fetchStatus();
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteModel = async (m: LocalModelEntry) => {
    if (!await useAppStore.getState().requestConfirmation(isZh ? `确定删除「${m.name}」的本机权重文件吗？可随时重新下载。` : `Delete local weights for ${m.name}?`)) {
      return;
    }
    setBusyId(m.id);
    try {
      const res = await fetch(`/api/voice-companion/local-models/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        pushToast(data.error || (isZh ? '删除失败' : 'Failed to delete'), 'error');
      } else {
        pushToast(isZh ? `已清理 ${m.name} 本地权重` : `Deleted ${m.name}`, 'success');
      }
      await fetchStatus();
    } finally {
      setBusyId(null);
    }
  };

  const requestMic = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      setMicGranted(true);
      pushToast(isZh ? '麦克风权限已开启' : 'Microphone permission granted', 'success');
    } catch {
      pushToast(isZh ? `请在系统设置中允许 ${BRAND.displayName} 访问麦克风` : 'Allow microphone in System Settings', 'error');
    }
  };

  const openOsPermGuide = async (pane: 'accessibility' | 'screen') => {
    setOsHint(null);
    if (host.available(nativePermissions)) {
      const res = await host.invoke<NativePermissionSnapshot>(nativePermissions, 'openGuide', { pane, locale }).catch(() => null);
      if (res?.ok && res.data) {
        setOsPerms({
          supported: res.data.supported,
          accessibility: res.data.accessibility,
          screenCapture: res.data.screenCapture,
        });
        if (!res.data.accessibility || !res.data.screenCapture) {
          setOsHint(
            isZh
              ? '已打开系统设置并在屏幕右侧浮出拖拽指引，直接把图标拖进权限列表即可。'
              : 'Opened System Settings with a floating drag guide on the right.',
          );
        }
        return;
      }
    }
    await fetch('/api/voice-companion/request-os-permission', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: pane }),
    });
    void refreshPermissions();
  };

  const relaunchToSettings = () => relaunchAndReturn(host, () => window.localStorage, 'openskydive-settings');

  return (
    <div className="otv-sc-page">
      {voiceCss && <LazyStyle id="voice-companion" css={voiceCss} />}
      <div className="otv-sc-page-inner">
        <div className="otv-sc-page-header">
          <div className="otv-sk-set-head">
            <span className="otv-sk-set-icon">
              <RiMicLine size={16} />
            </span>
            <div>
              <h1 className="otv-sc-page-title">OpenSkydive</h1>
              <p className="otv-sc-page-desc">
                {isZh
                  ? '实时语音与操控屏幕配置。直接复用软件内已登录的 OpenDesign 账号或自定义 BYOK 供应商，也支持一键下载内置纯离线视觉模型（免装 Ollama）。'
                  : 'Real-time voice and screen control. Reuse your OpenDesign account or configured BYOK providers, or run the built-in offline MLX vision model with zero Ollama dependency.'}
              </p>
            </div>
          </div>
        </div>

        {host.surface === 'desktop' && <LegacyVoiceServices />}

        {/* 1. System Permissions Summary (top of OpenSkydive settings) */}
        <section className="otv-sc-card">
          <div className="otv-sc-card-head">
            <div className="otv-sk-set-inline">
              <RiShieldCheckLine size={15} />
              <h2 className="otv-sc-card-title">{isZh ? '系统权限' : 'System Permissions'}</h2>
            </div>
            <Button type="button" variant="ghost" size="sm" icon={<RiRefreshLine size={13} />} onClick={() => void refreshPermissions()}>
              {isZh ? '重新检测' : 'Recheck'}
            </Button>
          </div>
          {osHint && (
            <div className="otv-sc-row otv-sk-set-hint-row">
              <div className="otv-sc-row-desc otv-sk-set-accent-text">{osHint}</div>
            </div>
          )}

          <div className="otv-sc-row">
            <div className="otv-sc-row-info">
              <div className="otv-sc-row-label">{isZh ? '麦克风' : 'Microphone'}</div>
              <div className="otv-sc-row-desc">{isZh ? '接收语音指令（纯本机识别）。' : 'Capture voice commands locally.'}</div>
            </div>
            {micGranted ? (
              <span className="otv-sc-pill otv-sc-pill--success"><RiCheckLine size={12} /> {isZh ? '已开启' : 'Granted'}</span>
            ) : (
              <Button type="button" variant="primary" size="sm" onClick={() => void requestMic()}>
                {isZh ? '允许' : 'Allow'}
              </Button>
            )}
          </div>

          {osPerms.supported && (
            <>
              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '辅助功能（可选）' : 'Accessibility (Optional)'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh ? '跨应用点击与键盘输入，勾选后立即生效、无需重启。' : 'Cross-app clicking & typing, takes effect immediately.'}
                  </div>
                </div>
                {osPerms.accessibility ? (
                  <span className="otv-sc-pill otv-sc-pill--success"><RiCheckLine size={12} /> {isZh ? '已开启' : 'Granted'}</span>
                ) : (
                  <Button type="button" variant="secondary" size="sm" onClick={() => void openOsPermGuide('accessibility')}>
                    {isZh ? '前往开启' : 'Enable'}
                  </Button>
                )}
              </div>

              <div className="otv-sc-row">
                <div className="otv-sc-row-info">
                  <div className="otv-sc-row-label">{isZh ? '屏幕录制（可选）' : 'Screen Recording (Optional)'}</div>
                  <div className="otv-sc-row-desc">
                    {isZh ? '看清当前画布与其他桌面窗口，授权后点「重启生效」。' : 'See screen content across windows (restart required after granting).'}
                  </div>
                </div>
                {osPerms.screenCapture ? (
                  <span className="otv-sc-pill otv-sc-pill--success"><RiCheckLine size={12} /> {isZh ? '已开启' : 'Granted'}</span>
                ) : (
                  <div className="otv-sk-set-actions">
                    <Button type="button" variant="secondary" size="sm" onClick={() => void openOsPermGuide('screen')}>
                      {isZh ? '前往开启' : 'Enable'}
                    </Button>
                    {isDesktopApp && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => void relaunchToSettings()}>
                        {isZh ? '重启生效' : 'Restart'}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {/* 2. Vision Brain Model Selection */}
        <section className="otv-sc-card">
          <div className="otv-sc-card-head">
            <div>
              <h2 className="otv-sc-card-title">{isZh ? '看屏视觉大脑' : 'Vision Brain'}</h2>
              <p className="otv-sc-row-desc otv-sk-set-subdesc">
                {isZh
                  ? '优先复用你在「模型供应商」中配置的账号与 API Key，无需重复填写；没有云端订阅时可直接启用内置离线模型。'
                  : 'Reuses your OpenDesign account and BYOK API keys automatically, or runs fully offline locally.'}
              </p>
            </div>
            <div className="otv-sk-set-actions">
              <Button type="button" variant="secondary" size="sm" icon={<RiRefreshLine size={13} />} onClick={() => void fetchStatus()}>
                {isZh ? '刷新模型' : 'Refresh'}
              </Button>
              <Button type="button" variant="secondary" size="sm" icon={<RiArrowRightUpLine size={13} />} onClick={() => setSettingsSection('providers')}>
                {isZh ? '配置供应商 / API Key' : 'Manage Providers'}
              </Button>
            </div>
          </div>

          <div className="otv-sc-row">
            <div className="otv-sc-row-info">
              <div className="otv-sc-row-label">{isZh ? '当前默认看屏模型' : 'Active Vision Model'}</div>
              <div className="otv-sc-row-desc">
                {activeOption
                  ? `${activeOption.groupLabel}${activeOption.note ? ` · ${activeOption.note}` : ''}`
                  : isZh
                    ? '正在检测可用视觉模型...'
                    : 'Checking available vision models...'}
              </div>
            </div>
            <select
              className="otv-ff-select otv-sk-set-select"
              value={activeSpec}
              onChange={(e) => handleSelectVisionModel(e.target.value)}
            >
              {groupedModels.map((g) => (
                <optgroup key={g.group} label={g.label}>
                  {g.items.map((m) => (
                    <option key={m.spec} value={m.spec} disabled={!m.available}>
                      {m.label}
                      {!m.available ? (isZh ? ' (未就绪)' : ' (Unavailable)') : m.running ? (isZh ? ' · 运行中' : ' · Running') : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          <div className="otv-sc-row">
            <div className="otv-sc-row-info">
              <div className="otv-sk-set-inline">
                <span className="otv-sc-row-label">{isZh ? 'OpenDesign 云端账号' : 'OpenDesign Cloud'}</span>
                <span className={`otv-sc-pill ${accountStatus?.signedIn ? 'otv-sc-pill--success' : ''}`}>
                  {accountStatus?.signedIn ? (isZh ? '已登录 · 可直接调用' : 'Signed in') : (isZh ? '未登录' : 'Not signed in')}
                </span>
              </div>
              <div className="otv-sc-row-desc">
                {accountStatus?.signedIn
                  ? isZh
                    ? '已自动同步账号下的 DeepSeek V4 Vision / Gemini / GPT / Claude 多模态模型，共享工作区额度。'
                    : 'Automatically synced multimodal models from your OpenDesign workspace.'
                  : isZh
                    ? '登录 OpenDesign 账号即可零配置使用云端多模态视觉模型，无需手动申请 API Key。'
                    : 'Sign in with OpenDesign to unlock cloud vision models with zero configuration.'}
              </div>
            </div>
            {!accountStatus?.signedIn && (
              <Button type="button" variant="primary" size="sm" onClick={() => setSettingsSection('account')}>
                {isZh ? '前往登录' : 'Sign in'}
              </Button>
            )}
          </div>

          <div className="otv-sc-row">
            <div className="otv-sc-row-info">
              <div className="otv-sk-set-inline">
                <span className="otv-sc-row-label">{isZh ? '自有 API Key（复用模型供应商）' : 'BYOK Providers'}</span>
                <span className={`otv-sc-pill ${byokCount > 0 ? 'otv-sc-pill--success' : ''}`}>
                  {byokCount > 0
                    ? isZh
                      ? `已接入 ${byokCount} 个供应商`
                      : `${byokCount} connected`
                    : isZh
                      ? '暂未配置'
                      : 'None configured'}
                </span>
              </div>
              <div className="otv-sc-row-desc">
                {isZh
                  ? '支持 OpenAI、Gemini、DeepSeek、OpenRouter、New API、AtlasCloud 及任意 OpenAI 兼容端点，在「模型供应商」中配好 Key 后自动出现在上方列表。'
                  : 'Supports OpenAI, Gemini, DeepSeek, OpenRouter, AtlasCloud, and any OpenAI-compatible endpoint configured in Model Providers.'}
              </div>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => setSettingsSection('providers')}>
              {byokCount > 0 ? (isZh ? '管理 Key' : 'Manage') : (isZh ? '去添加 API Key' : 'Add API Key')}
            </Button>
          </div>

          <div className="otv-sc-row">
            <div className="otv-sc-row-info">
              <div className="otv-sk-set-inline">
                <span className="otv-sc-row-label">{isZh ? '内置纯离线本地视觉（免 Ollama）' : 'Built-in Offline Local Vision'}</span>
                {localVlmEntry?.canDownload === false && mlxHardware(localVlmEntry.id)}
                {localVlmEntry?.needsRepair ? (
                  <span className="otv-sc-pill">{t.openskydive.modelsStatusRepair}</span>
                ) : localVlmEntry?.verifying ? (
                  <span className="otv-sc-pill">{t.openskydive.modelsStatusVerifying}</span>
                ) : localVlmEntry?.running ? (
                  <span className="otv-sc-pill otv-sc-pill--success">{isZh ? '本机运行中 · 免费' : 'Running locally'}</span>
                ) : localVlmEntry?.starting || vlmStarting ? (
                  <span className="otv-sc-pill">{isZh ? '正在加载权重...' : 'Loading weights...'}</span>
                ) : localVlmEntry?.installed ? (
                  <span className="otv-sc-pill">{isZh ? '已下载 · 待启动' : 'Downloaded · Ready'}</span>
                ) : (
                  <span className="otv-sc-pill">{isZh ? '未下载 (5.3 GB)' : 'Not downloaded'}</span>
                )}
              </div>
              <div className="otv-sc-row-desc">
                {isZh
                  ? 'Qwen2.5-VL-7B-Instruct (MLX 4-bit)：完全内置启动，不依赖 Ollama。无云端额度或断网时也能完整看屏操作。'
                  : 'Qwen2.5-VL-7B-Instruct (MLX 4-bit): managed directly by OpenSkydive with zero Ollama dependency.'}
                {localVlmEntry && !localVlmEntry.runtimeReady && (
                  <>
                    {' '}
                    {isZh
                      ? '（首次启动将自动在 ~/.opentv/openskydive/mlx-vlm/.venv 初始化本机 Python + mlx-vlm 环境，需 Apple Silicon Mac 与 Python 3）'
                      : '(First start auto-provisions ~/.opentv/openskydive/mlx-vlm/.venv with mlx-vlm; requires Apple Silicon Mac + Python 3.)'}
                  </>
                )}
              </div>
            </div>
            <div className="otv-sk-set-actions">
              {localVlmEntry?.installed ? (
                <>
                  {localVlmEntry.running ? (
                    <>
                      {activeSpec !== 'builtin-local:qwen2.5-vl-7b' && (
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => handleSelectVisionModel('builtin-local:qwen2.5-vl-7b')}
                        >
                          {isZh ? '设为默认' : 'Use Default'}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        icon={<RiStopLine size={13} />}
                        disabled={busyId === 'qwen2.5-vl-7b'}
                        onClick={() => void handleStopLocalVlm()}
                      >
                        {isZh ? '停止' : 'Stop'}
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      icon={<RiPlayLine size={13} />}
                      disabled={localVlmEntry.canStart === false || vlmStarting || Boolean(localVlmEntry.starting || localVlmEntry.verifying)}
                      onClick={() => void handleStartLocalVlm()}
                    >
                      {vlmStarting || localVlmEntry.starting ? (isZh ? '启动中...' : 'Starting...') : (isZh ? '启动本地视觉' : 'Start Local VLM')}
                    </Button>
                  )}
                </>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  icon={<RiDownload2Line size={13} />}
                  disabled={!localVlmEntry?.canDownload || busyId === 'qwen2.5-vl-7b' || localVlmEntry.downloadState === 'downloading'}
                  onClick={() => void handleDownloadModel('qwen2.5-vl-7b')}
                >
                  {localVlmEntry?.downloadState === 'downloading'
                    ? `${localVlmEntry.downloadPercent}%`
                    : (isZh ? '一键下载 (5.3 GB)' : 'Download')}
                </Button>
              )}
            </div>
          </div>
        </section>

        {/* 3. Interaction & Voice Preferences */}
        <section className="otv-sc-card">
          <div className="otv-sc-card-head">
            <h2 className="otv-sc-card-title">{isZh ? '语音与操控偏好' : 'Voice & Control Preferences'}</h2>
          </div>

          <div className="otv-sc-row">
            <div className="otv-sc-row-info">
              <div className="otv-sc-row-label">{isZh ? '默认操控模式' : 'Control Mode'}</div>
              <div className="otv-sc-row-desc">
                {prefs.mode === 'drive'
                  ? isZh
                    ? '自动执行：说完直接看屏操作，你动鼠标或按 Esc 立即暂停让权。'
                    : 'Drive: acts directly on screen and yields immediately when you touch the mouse.'
                  : prefs.mode === 'guide'
                    ? isZh
                      ? '仅指引：绝不点击界面，只在屏幕上画框标步骤教你操作。'
                      : 'Guide: read-only visual annotations without clicking anything.'
                    : isZh
                      ? '预演确认：先框出计划点击的目标，等你确认后再执行。'
                      : 'Dry-run: previews planned steps on screen before executing.'}
              </div>
            </div>
            <div className="otv-sk-set-btn-group">
              {([
                ['drive', isZh ? '自动执行' : 'Drive'],
                ['guide', isZh ? '仅指引' : 'Guide'],
                ['dry-run', isZh ? '预演' : 'Dry-run'],
              ] as Array<[OpenSkydiveMode, string]>).map(([m, label]) => (
                <Button
                  key={m}
                  type="button"
                  variant={prefs.mode === m ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => writeOpenSkydivePrefs({ mode: m })}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <div className="otv-sc-row">
            <div className="otv-sc-row-info">
              <div className="otv-sc-row-label">{isZh ? '语音识别引擎' : 'Speech Recognition'}</div>
              <div className="otv-sc-row-desc">
                {duplex ? t.openskydive.duplexTip : prefs.sttEngine === 'stream'
                  ? isZh
                    ? '流式语音 (Zipformer)：纯本地运行，边说边出字、延迟最低。'
                    : 'Streaming local Zipformer ASR with lowest latency.'
                  : prefs.sttEngine === 'local'
                    ? isZh
                      ? '本地精修 (SenseVoice)：说完后整句转写，中英混说与标点更准。'
                      : 'Local utterance SenseVoiceSmall with higher accuracy.'
                    : isZh
                      ? '浏览器识别：不占本机算力，需联网环境。'
                      : 'Browser Web Speech API (requires internet).'}
              </div>
            </div>
            <div className="otv-sk-set-btn-group">
              {([
                ['duplex', 'AmphionLive · ' + (!duplex ? t.openskydive.duplexDisabled
                  : duplexReady ? t.openskydive.duplexLabel : t.openskydive.duplexUnavailable)],
                ['stream', isZh ? '流式语音' : 'Streaming'],
                ['local', isZh ? '本地精修' : 'Local'],
                ['browser', isZh ? '浏览器' : 'Browser'],
              ] as Array<[OpenSkydiveSttEngine, string]>).map(([eng, label]) => (
                <Button
                  key={eng}
                  type="button"
                  variant={prefs.sttEngine === eng ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => writeOpenSkydivePrefs({ sttEngine: eng })}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <div className="otv-sc-row">
            <div className="otv-sc-row-info">
              <div className="otv-sc-row-label">{isZh ? '悬浮胶囊显示' : 'Floating Launcher'}</div>
              <div className="otv-sc-row-desc">
                {prefs.hidden
                  ? isZh
                    ? '已隐藏悬浮入口，按 ⌥Space 可随时唤起说话。'
                    : 'Hidden from canvas; press ⌥Space anytime to wake.'
                  : prefs.collapsed
                    ? isZh
                      ? '已收起为迷你圆球，点击或按 ⌥Space 即可展开。'
                      : 'Collapsed to a compact floating orb; click or press ⌥Space to expand.'
                    : isZh
                      ? '当前显示完整悬浮胶囊，可拖拽到任意位置或一键收起。'
                      : 'Showing full floating capsule; draggable anywhere or collapsible.'}
              </div>
            </div>
            <div className="otv-sk-set-btn-group">
              <Button
                type="button"
                variant={!prefs.hidden && !prefs.collapsed ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => writeOpenSkydivePrefs({ collapsed: false, hidden: false })}
              >
                {isZh ? '展开' : 'Expanded'}
              </Button>
              <Button
                type="button"
                variant={!prefs.hidden && prefs.collapsed ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => writeOpenSkydivePrefs({ collapsed: true, hidden: false })}
              >
                {isZh ? '收起为圆球' : 'Compact Orb'}
              </Button>
              <Button
                type="button"
                variant={prefs.hidden ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => writeOpenSkydivePrefs({ collapsed: false, hidden: true })}
              >
                {isZh ? '隐藏' : 'Hidden'}
              </Button>
            </div>
          </div>

          <div className="otv-sc-row">
            <div className="otv-sc-row-info">
              <div className="otv-sc-row-label">{isZh ? '语音反馈播报' : 'Spoken Feedback'}</div>
              <div className="otv-sc-row-desc">
                {isZh ? '执行关键操作或完成任务时进行简短语音提示。' : 'Speak brief confirmations when completing tasks.'}
              </div>
            </div>
            <Button
              type="button"
              variant={prefs.ttsOn ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => writeOpenSkydivePrefs({ ttsOn: !prefs.ttsOn })}
            >
              {prefs.ttsOn ? (isZh ? '已开启' : 'On') : (isZh ? '已静音' : 'Muted')}
            </Button>
          </div>
        </section>

        {/* 4. Local Offline Model Library (grouped by role with clear pick-one / optional guidance) */}
        <OpenSkydiveLocalModelLibrary
          locale={locale}
          localModels={localModels.map(m => m.id === 'amphionlive-9b' ? { ...m, running: duplex && duplexReady && m.installed } : m)}
          totalMb={totalMb}
          loading={loading}
          busyId={busyId}
          vlmStarting={vlmStarting}
          formatSize={formatSize}
          onRefresh={() => void fetchStatus()}
          onStartLocalVlm={() => void handleStartLocalVlm()}
          onStopLocalVlm={() => void handleStopLocalVlm()}
          onPauseModel={(id) => void handlePauseModel(id)}
          onDownloadModel={(id) => void handleDownloadModel(id)}
          onDeleteModel={(m) => void handleDeleteModel(m)}
        />
      </div>
    </div>
  );
}
