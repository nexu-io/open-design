import { BRAND } from '@shared/brand';
import { useRef, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiBroadcastLine from 'open-design-ui/icons/broadcast-line';
import RiCheckboxCircleLine from 'open-design-ui/icons/checkbox-circle-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiEyeLine from 'open-design-ui/icons/eye-line';
import RiEyeOffLine from 'open-design-ui/icons/eye-off-line';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiLogoutBoxRLine from 'open-design-ui/icons/logout-box-r-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { Input } from 'open-design-ui/input';
import { cn } from 'open-design-ui/cn';
import { getCostSavingsBadge } from '@shared/model-presets';
import { formatLocalApiError, formatProviderTestFailureMessage } from '@shared/provider-errors';
import type { ProviderConfig, ProviderEndpointExpectation, ProviderKind } from '@shared/types';
import { showAccountAction, planLabel, useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { formatUserError } from '../../utils/errorDisplay';
import { LocalH3Card } from './LocalH3Card';
import { ProviderAvatar } from '../common/BrandIcons';
import { SelectDropdown } from '../common/SelectDropdown';

export function ModelManagerPanel() {
  const t = useI18n();
  const locale = useAppStore((s) => s.locale);
  const providers = useAppStore((s) => s.providers);
  const models = useAppStore((s) => s.models);
  const accountStatus = useAppStore((s) => s.accountStatus);
  const plan = useAppStore(planLabel);
  const accountAction = useAppStore(showAccountAction);
  const saveProvider = useAppStore((s) => s.saveProvider);
  const deleteProvider = useAppStore((s) => s.deleteProvider);
  const testProvider = useAppStore((s) => s.testProvider);
  const refreshAccount = useAppStore((s) => s.refreshAccount);
  const loginOpenDesign = useAppStore((s) => s.loginOpenDesign);
  const logoutOpenDesign = useAppStore((s) => s.logoutOpenDesign);
  const pushToast = useAppStore((s) => s.pushToast);

  const [tab, setTab] = useState<'agent' | 'generation'>('generation');
  const [modalityFilter, setModalityFilter] = useState<'all' | 'image' | 'video' | 'audio'>('all');
  const [search, setSearch] = useState('');
  const [showAddProvider, setShowAddProvider] = useState(false);

  const [drafts, setDrafts] = useState<Record<string, ProviderEndpointExpectation & {
    apiKey: string; baseUrl: string; enabled: boolean;
  }>>({});
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const savingIdRef = useRef<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [creatingSubmitting, setCreatingSubmitting] = useState(false);
  const creatingSubmittingRef = useRef(false);
  const mutating = savingId !== null || creatingSubmitting;
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message?: string }>>({});

  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<ProviderKind>('openai-compatible');
  const [newBaseUrl, setNewBaseUrl] = useState('https://api.openai.com/v1');
  const [newApiKey, setNewApiKey] = useState('');

  const getDraft = (p: ProviderConfig) =>
    Object.hasOwn(drafts, p.id) ? drafts[p.id] : {
      expectedKind: p.kind,
      expectedBaseUrl: p.baseUrl,
      apiKey: '',
      baseUrl: p.baseUrl ?? '',
      enabled: p.enabled,
    };

  const setDraft = (p: ProviderConfig, patch: Partial<{ apiKey: string; baseUrl: string; enabled: boolean }>) => {
    const cur = getDraft(p);
    setDrafts((prev) => ({ ...prev, [p.id]: { ...cur, ...patch } }));
  };

  const handleSaveProvider = async (p: ProviderConfig) => {
    if (savingIdRef.current !== null || creatingSubmittingRef.current) return;
    const d = getDraft(p);
    savingIdRef.current = p.id;
    setSavingId(p.id);
    try {
      await saveProvider({
        id: p.id,
        ...d,
        baseUrl: d.baseUrl.trim() || undefined,
        apiKey: d.apiKey.trim() || undefined,
      });
      setDrafts(previous => {
        const remaining = { ...previous };
        delete remaining[p.id];
        return remaining;
      });
      setTestResults(prev => ({
        ...prev,
        [p.id]: { ok: true, message: locale === 'zh-CN' ? `已保存 ${p.name}` : `Saved ${p.name}` },
      }));
    } catch (error) {
      setTestResults(prev => ({
        ...prev,
        [p.id]: {
          ok: false,
          message: formatLocalApiError(error, locale === 'zh-CN', locale === 'zh-CN' ? '保存失败' : 'Save failed'),
        },
      }));
    } finally {
      savingIdRef.current = null;
      setSavingId(null);
    }
  };

  const handleTest = async (provider: ProviderConfig) => {
    const { id } = provider;
    const draft = getDraft(provider);
    setTestingId(id);
    const currentLocale = useAppStore.getState().locale;
    try {
      const res = await testProvider(id, {
        expectedKind: draft.expectedKind,
        expectedBaseUrl: draft.expectedBaseUrl,
        apiKey: draft.apiKey.trim() || undefined,
        baseUrl: draft.baseUrl.trim() || undefined,
      });
      setTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: res.ok,
          message: res.ok
            ? res.message ??
              (locale === 'zh-CN'
                ? `连接成功${res.modelCount ? `（${res.modelCount} 个模型）` : ''}`
                : `OK${res.modelCount ? ` (${res.modelCount} models)` : ''}`)
            : formatProviderTestFailureMessage(res, {
                providerKind: provider.kind,
                baseUrl: draft.baseUrl.trim() || provider.baseUrl,
                isZh: locale === 'zh-CN',
              }),
        },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          message: formatLocalApiError(
            err,
            locale === 'zh-CN',
            locale === 'zh-CN' ? `连接测试失败，请确认本地 ${BRAND.displayName} 服务正在运行后重试。` : 'Test error',
          ),
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleAddProvider = async () => {
    if (creatingSubmittingRef.current || savingIdRef.current !== null || !newName.trim()) return;
    const id = `custom-${Date.now().toString(36)}`;
    creatingSubmittingRef.current = true;
    setCreatingSubmitting(true);
    try {
      await saveProvider({
        id,
        createOnly: true,
        kind: newKind,
        name: newName.trim(),
        enabled: true,
        baseUrl: newBaseUrl.trim() || undefined,
        apiKey: newApiKey.trim() || undefined,
      });
      setNewName('');
      setNewApiKey('');
      setShowAddProvider(false);
      pushToast(locale === 'zh-CN' ? '已添加供应商' : 'Provider added', 'success');
    } catch (err) {
      pushToast(
        formatLocalApiError(err, locale === 'zh-CN', locale === 'zh-CN' ? '添加供应商失败' : 'Failed to add provider'),
        'error',
      );
    } finally {
      creatingSubmittingRef.current = false;
      setCreatingSubmitting(false);
    }
  };

  const handleDeleteProvider = async (p: ProviderConfig) => {
    if (savingIdRef.current !== null || creatingSubmittingRef.current) return;
    savingIdRef.current = p.id;
    setSavingId(p.id);
    try {
      await deleteProvider(p.id);
      pushToast(locale === 'zh-CN' ? `已移除 ${p.name}` : `Removed ${p.name}`, 'info');
    } catch (err) {
      pushToast(
        formatLocalApiError(err, locale === 'zh-CN', locale === 'zh-CN' ? '删除供应商失败' : 'Failed to remove provider'),
        'error',
      );
    } finally {
      savingIdRef.current = null;
      setSavingId(null);
    }
  };

  const filteredModels = models.filter((m) => {
    if (tab === 'agent') {
      if (m.modality !== 'text') return false;
    } else {
      if (m.modality === 'text') return false;
      if (modalityFilter !== 'all' && m.modality !== modalityFilter) return false;
    }
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      m.displayName.toLowerCase().includes(q) ||
      m.id.toLowerCase().includes(q) ||
      m.categories.some((c) => c.toLowerCase().includes(q))
    );
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-18)' }} data-testid="model-manager-panel">
      {/* OpenDesign Account Card */}
      <div className="otv-card otv-card-pad" style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-10)' }}>
        <div className="otv-form-row">
          <div>
            <div style={{ fontWeight: 600, fontSize: 'var(--od-text-body)' }}>
              OpenDesign Cloud {locale === 'zh-CN' ? '账号模式' : 'Account Mode'}
            </div>
            <div className="otv-muted" style={{ fontSize: 'var(--od-text-sm)', marginTop: 'var(--od-space-2)' }}>
              {accountStatus?.signedIn
                ? `${t.app.signedIn}: ${accountStatus.email ?? accountStatus.userId ?? 'OpenDesign'}`
                : locale === 'zh-CN'
                  ? '未登录时自动使用下方 BYOK (AtlasCloud / 自定义供应商) 密钥运行'
                  : 'Runs in BYOK mode below when signed out; sign in via vela CLI to unlock OpenDesign models'}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)' }}>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              icon={<RiRefreshLine size={13} aria-hidden="true" />}
              onClick={() => void refreshAccount()}
            >
              <span>{t.app.refresh}</span>
            </Button>
            {accountAction && (accountStatus?.signedIn ? (
              <Button
                type="button"
                variant="secondary"
                size="lg"
                icon={<RiLogoutBoxRLine size={13} aria-hidden="true" />}
                onClick={() => void logoutOpenDesign()}
              >
                <span>{t.app.signOut}</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="lg"
                icon={<RiLoginBoxLine size={13} aria-hidden="true" />}
                onClick={() => void loginOpenDesign({ hookId: 'model_manager_signin' })}
              >
                <span>{t.app.signIn}</span>
              </Button>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)', flexWrap: 'wrap' }}>
          <span className={`otv-badge ${accountStatus?.signedIn ? 'otv-badge-success' : ''}`}>
            {accountStatus?.signedIn ? 'OpenDesign Connected' : t.app.byokMode}
          </span>
          {plan && <span className="otv-badge">{plan}</span>}
          <span className="otv-badge">
            vela CLI: {accountStatus?.connectorInstalled ? accountStatus.connectorVersion ?? 'Ready' : 'Not detected'}
          </span>
        </div>
      </div>

      {/* Local MiniMax H3 (Free) Card */}
      <LocalH3Card />

      {/* Providers List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-10)' }}>
        <div className="otv-form-row">
          <div style={{ fontWeight: 600, fontSize: 'var(--od-text-body)' }}>
            {locale === 'zh-CN' ? '模型供应商 (AtlasCloud & BYOK)' : 'Model Providers (AtlasCloud & BYOK)'}
          </div>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={mutating}
            icon={<RiAddLine size={14} aria-hidden="true" />}
            onClick={() => setShowAddProvider((v) => !v)}
            data-testid="add-provider-btn"
          >
            <span>{t.settings.addProvider}</span>
          </Button>
        </div>

        {showAddProvider && (
          <div className="otv-card otv-card-pad" style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-10)' }}>
            <div className="otv-grid-2">
              <div className="otv-form-stack">
                <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>
                  {locale === 'zh-CN' ? '供应商名称' : 'Provider Name'}
                </label>
                <Input
                  value={newName}
                  disabled={creatingSubmitting}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="My OpenAI / Local vLLM"
                />
              </div>
              <div className="otv-form-stack">
                <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>
                  {locale === 'zh-CN' ? '协议类型' : 'Protocol Kind'}
                </label>
                <SelectDropdown
                  size="lg"
                  style={{ width: '100%' }}
                  value={newKind}
                  disabled={creatingSubmitting}
                  ariaLabel={locale === 'zh-CN' ? '协议类型' : 'Protocol Kind'}
                  onValueChange={(val) => setNewKind(val as ProviderKind)}
                  options={[
                    { value: 'openai-compatible', label: 'OpenAI-Compatible' },
                    { value: 'local-video', label: 'Local Video (MiniMax H3 / h3.c / ComfyUI)' },
                    { value: 'atlascloud', label: 'AtlasCloud' },
                    { value: 'fal', label: 'Fal.ai' },
                    { value: 'wavespeed', label: 'WaveSpeed' },
                  ]}
                />
              </div>
              <div className="otv-form-stack">
                <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>Base URL</label>
                <Input
                  value={newBaseUrl}
                  disabled={creatingSubmitting}
                  onChange={(e) => setNewBaseUrl(e.target.value)}
                />
              </div>
              <div className="otv-form-stack">
                <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>API Key</label>
                <Input
                  type="password"
                  value={newApiKey}
                  disabled={creatingSubmitting}
                  onChange={(e) => setNewApiKey(e.target.value)}
                  placeholder="sk-..."
                />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--od-space-8)' }}>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                disabled={creatingSubmitting}
                onClick={() => setShowAddProvider(false)}
              >
                {t.app.cancel}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="lg"
                disabled={creatingSubmitting}
                loading={creatingSubmitting}
                onClick={() => void handleAddProvider()}
              >
                {creatingSubmitting ? (locale === 'zh-CN' ? '保存中...' : 'Saving...') : t.app.create}
              </Button>
            </div>
          </div>
        )}

        {providers.map((p) => {
          const d = getDraft(p);
          const saving = savingId === p.id;
          const revealed = revealedKeys[p.id] === true;
          const testRes = testResults[p.id];
          return (
            <div key={p.id} className="otv-card otv-card-pad" style={{ background: 'var(--otv-surface-2)', gap: 'var(--od-space-10)' }}>
              <div className="otv-form-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)' }}>
                  <ProviderAvatar provider={p} size="sm" />
                  <strong>{p.name}</strong>
                  <span className="otv-badge">{p.kind}</span>
                  {p.hasApiKey && !d.apiKey && (
                    <span className="otv-badge otv-badge-success">
                      Key: {p.apiKeyPreview ?? 'configured'}
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-8)' }}>
                  <Checkbox
                    checked={d.enabled}
                    disabled={saving}
                    onChange={(e) => setDraft(p, { enabled: e.target.checked })}
                  >
                    <span>{d.enabled ? 'Enabled' : 'Disabled'}</span>
                  </Checkbox>

                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    disabled={saving}
                    loading={testingId === p.id}
                    icon={<RiBroadcastLine size={13} aria-hidden="true" />}
                    onClick={() => void handleTest(p)}
                  >
                    <span>{testingId === p.id ? t.settings.testing : t.settings.testConnection}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="primary"
                    size="lg"
                    disabled={mutating}
                    loading={saving}
                    onClick={() => void handleSaveProvider(p)}
                  >
                    {saving ? (locale === 'zh-CN' ? '保存中...' : 'Saving...') : t.settings.saveProvider}
                  </Button>

                  {p.id !== 'atlascloud' && p.id !== 'opendesign-account' && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="lg"
                      disabled={mutating}
                      onClick={() => void handleDeleteProvider(p)}
                      aria-label={t.app.delete}
                      title={t.app.delete}
                      icon={<RiDeleteBinLine size={14} aria-hidden="true" />}
                    />
                  )}
                </div>
              </div>

              {p.kind === 'opendesign-account' ? (
                <div className="otv-muted" style={{ fontSize: 'var(--od-text-sm)' }}>
                  {locale === 'zh-CN'
                    ? '通过上方 OpenDesign Cloud (Vela OAuth) 会话自动鉴权，无需手动填写 API Key。'
                    : 'Authenticated automatically via OpenDesign Cloud (Vela OAuth) session above.'}
                </div>
              ) : (
                <div className="otv-grid-2">
                  <div className="otv-form-stack">
                    <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>API Key</label>
                    <Input
                      className="otv-sc-secret-input"
                      type={revealed ? 'text' : 'password'}
                      value={d.apiKey}
                      disabled={saving}
                      onChange={(e) => setDraft(p, { apiKey: e.target.value })}
                      placeholder={p.hasApiKey ? p.apiKeyPreview ?? '••••••••' : 'Enter API key...'}
                      suffix={
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => setRevealedKeys((prev) => ({ ...prev, [p.id]: !revealed }))}
                          aria-label={revealed ? (locale === 'zh-CN' ? '隐藏密钥' : 'Hide API key') : (locale === 'zh-CN' ? '显示密钥' : 'Show API key')}
                          icon={revealed ? <RiEyeOffLine size={13} aria-hidden="true" /> : <RiEyeLine size={13} aria-hidden="true" />}
                        />
                      }
                    />
                  </div>

                  <div className="otv-form-stack">
                    <label className="otv-muted" style={{ fontSize: 'var(--od-text-xs)' }}>Base URL</label>
                    <Input
                      value={d.baseUrl}
                      disabled={saving}
                      onChange={(e) => setDraft(p, { baseUrl: e.target.value })}
                      placeholder={p.kind === 'atlascloud' ? 'https://api.atlascloud.ai' : 'https://api.openai.com/v1'}
                    />
                  </div>
                </div>
              )}

              {testRes && (
                <div className={`otv-badge ${testRes.ok ? 'otv-badge-success' : 'otv-badge-danger'}`}>
                  <RiCheckboxCircleLine size={12} />
                  <span>{testRes.message}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Model Catalog Browser */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-12)' }}>
        <div className="otv-form-row" style={{ flexWrap: 'wrap' }}>
          <div className="otv-composer-pills">
            <Button
              type="button"
              variant="plain"
              className={cn('otv-pill', tab === 'agent' && 'active')}
              onClick={() => setTab('agent')}
            >
              {t.settings.agentModelsTab}
            </Button>
            <Button
              type="button"
              variant="plain"
              className={cn('otv-pill', tab === 'generation' && 'active')}
              onClick={() => setTab('generation')}
            >
              {t.settings.genModelsTab}
            </Button>

            {tab === 'generation' && (
              <>
                {(['all', 'image', 'video', 'audio'] as const).map((mod) => (
                  <Button
                    key={mod}
                    type="button"
                    variant="plain"
                    className={cn('otv-pill', modalityFilter === mod && 'active')}
                    onClick={() => setModalityFilter(mod)}
                  >
                    {mod.toUpperCase()}
                  </Button>
                ))}
              </>
            )}
          </div>

          <Input
            type="text"
            className="otv-sc-catalog-search"
            prefix={<RiSearchLine size={14} className="otv-subtle" aria-hidden="true" />}
            placeholder={t.settings.searchModels}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--od-space-6)', maxHeight: 280, overflowY: 'auto' }}>
          {filteredModels.slice(0, 60).map((m) => {
            const savings = getCostSavingsBadge(m.costTier, m.priceUsd, m.modality);
            return (
              <div
                key={`${m.providerId}:${m.id}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 'var(--od-space-10)',
                  padding: 'var(--od-space-8) var(--od-space-12)',
                  borderRadius: 'var(--otv-radius-sm)',
                  background: 'var(--otv-surface-2)',
                  flexShrink: 0,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-6)' }}>
                    <strong style={{ fontSize: 'var(--od-text-sm)' }}>{m.displayName}</strong>
                    <span className="otv-badge">{m.modality}</span>
                    {savings && (
                      <span className="otv-badge otv-badge-cyan">
                        <RiSparkling2Line size={10} />
                        {savings}
                      </span>
                    )}
                  </div>
                  <div
                    className="otv-subtle"
                    style={{ fontSize: 'var(--od-text-xs)', fontFamily: 'var(--otv-font-mono)', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {m.id}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--od-space-6)', flexShrink: 0 }}>
                  {m.priceLabel && <span className="otv-badge otv-badge-gold">{m.priceLabel}</span>}
                  <span className="otv-badge">{m.providerId}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
