import { isCloud } from '@/api/cloud';
import React, { useState } from 'react';
import { useMembership } from '../billing/useMembership';
import { benefitLabel } from '../billing/MembershipView';
import RiArrowRightUpLine from 'open-design-ui/icons/arrow-right-up-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiLockLine from 'open-design-ui/icons/lock-line';
import RiLoginBoxLine from 'open-design-ui/icons/login-box-line';
import RiSearchLine from 'open-design-ui/icons/search-line';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { Input } from 'open-design-ui/input';
import { getModelPresentation } from '@shared/model-presentation';
import { isModelAvailable } from '@shared/model-capabilities';
import type { AccountStatus, ModelDescriptor, ModelModality, ProviderConfig } from '@shared/types';
import { ModelAvatar } from '@/components/common/BrandIcons';
import { AttributedOutboundLink } from '@/components/common/AttributedOutboundLink';
import { modelKey } from '@/platform/models';
import { hasConfiguredByokProvider, isPaidMultimodalPlan } from '@/utils/monetization';
import { formatUsdTwoDecimals } from '@/store/cloudQuotePlan';
import type { VideoModelSelectionPlan } from './nodeModeSelection';

export interface IncompatibleModelEntry {
  model: ModelDescriptor;
  plan: VideoModelSelectionPlan;
}

interface DockModelPickerContentProps {
  isZh: boolean;
  modelTab: ModelModality;
  onModelTabChange: (tab: ModelModality) => void;
  modelSearch: string;
  onModelSearchChange: (q: string) => void;
  filteredModels: ModelDescriptor[];
  incompatibleModels?: IncompatibleModelEntry[];
  activeModeLabel?: string;
  localAgentModels?: ModelDescriptor[];
  currentModel?: ModelDescriptor;
  onSelectModel: (model: ModelDescriptor, plan?: VideoModelSelectionPlan) => void;
  canLogin: boolean;
  providers: ProviderConfig[];
  accountStatus: AccountStatus | null;
  pricing: boolean;
  plan?: string;
  upgradeEntryId: string;
  onUpgradeEntryIdRotated: (nextEntryId: string) => void;
  onSignIn: () => void;
  onOpenLocalH3Settings: () => void;
  onOpenLocalAgentsSettings?: () => void;
}

export const DockModelPickerContent: React.FC<DockModelPickerContentProps> = ({
  isZh,
  modelTab,
  onModelTabChange,
  modelSearch,
  onModelSearchChange,
  filteredModels,
  incompatibleModels = [],
  activeModeLabel,
  localAgentModels = [],
  currentModel,
  onSelectModel,
  canLogin,
  providers,
  accountStatus,
  pricing,
  plan,
  upgradeEntryId,
  onUpgradeEntryIdRotated,
  onSignIn,
  onOpenLocalH3Settings,
  onOpenLocalAgentsSettings,
}) => {
  const view = useMembership(modelTab === 'video' && pricing && !!accountStatus?.signedIn);
  const [expanded, setExpanded] = useState<string>();
  const renderModelRow = (m: ModelDescriptor) => {
    const slug = m.providerKind === 'opendesign-account' ? m.id.replace(/^opendesign:/, '') : undefined;
    const benefits = view.grants.filter(grant => grant.model === slug);
    const top = benefits[0];
    const percent = view.data?.discounts.find(row => row.model === slug)?.discountPercent;
    const tag = top?.kind === 'unlimited' ? view.text.unlimited
      : top ? view.text.off(top.discountPercent) : percent ? view.text.off(percent) : undefined;
    const available = isModelAvailable(m);
    const active = available && (m === currentModel || (currentModel !== undefined && modelKey(m) === modelKey(currentModel)));
    const meta = getModelPresentation(m);
    const summary = isZh ? meta.summaryZh : meta.summaryEn;
    const primaryTag = meta.tags[0];
    const priceText =
      m.priceLabel ??
      (typeof m.priceUsd === 'number' && Number.isFinite(m.priceUsd) && m.priceUsd >= 0
        ? formatUsdTwoDecimals(m.priceUsd)
        : undefined);

    const button = (
      <Button
        key={modelKey(m)}
        type="button"
        variant="plain"
        disabled={!available}
        data-available={available ? 'true' : 'false'}
        data-model-group={m.providerKind === 'local-agent' ? 'local-agent' : 'cloud'}
        data-testid={m.providerKind === 'local-agent' ? `dock-local-agent-${m.id.replace(/^local-agent\//, '')}` : undefined}
        title={!available ? m.disabledReason || (isZh ? '当前不可用' : 'Unavailable') : undefined}
        className={cn(
          'otv-mention-item otv-model-row',
          active && 'active',
          !available && 'otv-mention-item--disabled',
        )}
        onClick={() => {
          if (available) onSelectModel(m);
        }}
      >
        <div className="otv-model-row-main">
          <ModelAvatar
            modelId={m.id}
            providerId={m.providerId}
            size="sm"
            preferMark
          />
          <div className="otv-model-row-text">
            <div className="otv-model-row-title-line">
              <span className="otv-model-row-name">{m.displayName}</span>
              {primaryTag && (
                <span
                  className="otv-model-tag"
                  data-tone={primaryTag.tone}
                >
                  {isZh ? primaryTag.labelZh : primaryTag.labelEn}
                </span>
              )}
            </div>
            <div className="otv-model-row-desc">
              {!available && m.disabledReason ? m.disabledReason : summary}
            </div>
          </div>
          <span className="otv-sr-only">{m.id}</span>
        </div>

        <div className="otv-model-row-right">
          {!available ? (
            <span className="otv-model-row-unavailable">
              {isZh ? '不可用' : 'Unavailable'}
            </span>
          ) : (
            <>
              <div className="otv-model-row-meta">
                {priceText && (
                  <span className="otv-model-row-price">{priceText}</span>
                )}
                <span className="otv-model-row-eta">~{meta.etaLabel}</span>
              </div>
              {active && (
                <RiCheckLine
                  size={14}
                  aria-hidden="true"
                  className="otv-model-row-check"
                />
              )}
            </>
          )}
        </div>
      </Button>
    );
    if (!tag || !available) return button;
    const open = expanded === m.id;
    return <div key={modelKey(m)} className="tm-picker-item">
      {button}
      {top ? <Button variant="plain" size="xs" aria-expanded={open} onClick={() => setExpanded(open ? undefined : m.id)}>
        {tag} ⓘ
      </Button> : <span className="otv-model-tag" data-tone="value">{tag}</span>}
      {top && open && benefits.map(g => <div className="tm-picker-info" key={JSON.stringify(g)}>{benefitLabel(g, view)}</div>)}
    </div>;
  };

  const renderIncompatibleModelRow = ({ model: m, plan }: IncompatibleModelEntry) => {
    const available = isModelAvailable(m);
    const meta = getModelPresentation(m);
    const primaryTag = meta.tags[0];
    const note =
      !available && m.disabledReason
        ? m.disabledReason
        : plan.incompatibilityNote || (isZh ? meta.summaryZh : meta.summaryEn);

    return (
      <div
        key={modelKey(m)}
        data-available={available ? 'true' : 'false'}
        data-compatible="false"
        data-target-mode={plan.targetMode}
        data-model-group="cloud"
        title={note}
        className={cn(
          'otv-model-row otv-model-row--incompatible',
          !available && 'otv-mention-item--disabled',
        )}
      >
        <div className="otv-model-row-main">
          <ModelAvatar
            modelId={m.id}
            providerId={m.providerId}
            size="sm"
            preferMark
          />
          <div className="otv-model-row-text">
            <div className="otv-model-row-title-line">
              <span className="otv-model-row-name">{m.displayName}</span>
              {primaryTag && (
                <span
                  className="otv-model-tag"
                  data-tone={primaryTag.tone}
                >
                  {isZh ? primaryTag.labelZh : primaryTag.labelEn}
                </span>
              )}
            </div>
            <div className="otv-model-row-desc otv-model-row-desc--wrap">
              {note}
            </div>
          </div>
          <span className="otv-sr-only">{m.id}</span>
        </div>

        <div className="otv-model-row-right">
          {!available ? (
            <span className="otv-model-row-unavailable">
              {isZh ? '不可用' : 'Unavailable'}
            </span>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="otv-model-switch-btn"
              data-testid={`dock-model-switch-${m.id}`}
              onClick={() => onSelectModel(m, plan)}
            >
              {plan.switchActionLabel}
            </Button>
          )}
        </div>
      </div>
    );
  };

  const showLocalAgentGroup = !isCloud() && modelTab === 'text' && localAgentModels.length > 0;
  const showModeCompatibilityGroups =
    modelTab === 'video' && Boolean(activeModeLabel) && incompatibleModels.length > 0;
  const hasAnyModels =
    showLocalAgentGroup || filteredModels.length > 0 || incompatibleModels.length > 0;
  return (
    <>
      <div className="otv-model-picker-header">
        <div className="otv-seg-tabs">
          {(
            [
              { id: 'text', label: view.text.text },
              { id: 'image', label: view.text.image },
              { id: 'video', label: view.text.video },
              { id: 'audio', label: view.text.audio },
            ] as const
          ).map((m) => (
            <Button
              key={m.id}
              type="button"
              variant="plain"
              className={cn('otv-seg-tab', modelTab === m.id && 'active')}
              onClick={() => onModelTabChange(m.id)}
            >
              {m.label}
            </Button>
          ))}
        </div>

        <Input
          type="text"
          size="default"
          prefix={<RiSearchLine size={13} className="otv-subtle" aria-hidden="true" />}
          value={modelSearch}
          onChange={(e) => onModelSearchChange(e.target.value)}
          placeholder={isZh ? '搜索模型名称…' : 'Search models…'}
          aria-label={isZh ? '搜索模型名称' : 'Search models'}
        />
      </div>

      {!isCloud() && canLogin && !hasConfiguredByokProvider(providers) && !accountStatus?.signedIn && (
        <div
          className="otv-model-banner otv-model-banner-signin"
          data-testid="model-picker-signin-banner"
        >
          <span style={{ fontSize: 'var(--od-text-xs)', fontWeight: 500 }}>
            {isZh ? '免配 Key 一键直连多模态托管模型' : 'Zero-key hosted multimodal models'}
          </span>
          <Button
            type="button"
            variant="primary"
            size="sm"
            icon={<RiLoginBoxLine size={11} aria-hidden="true" />}
            onClick={onSignIn}
          >
            <span>{isZh ? '登录 OpenDesign' : 'Sign in'}</span>
          </Button>
        </div>
      )}

      {!isCloud() && !hasConfiguredByokProvider(providers) &&
        accountStatus?.signedIn &&
        modelTab !== 'text' &&
        pricing &&
        !isPaidMultimodalPlan(plan) && (
          <div
            className="otv-model-banner otv-model-banner-upgrade"
            data-testid="model-picker-upgrade-banner"
          >
            <span className="otv-muted otv-model-banner-label">
              <RiLockLine size={11} aria-hidden="true" />
              <span>
                {isZh
                  ? '托管图/视/音模型需 Go Plus 起解锁'
                  : 'Hosted multimodal models require Go Plus+'}
              </span>
            </span>
            <AttributedOutboundLink
              targetKind="billing_plan"
              hookId="model_picker_upgrade"
              entryId={upgradeEntryId}
              onEntryIdRotated={onUpgradeEntryIdRotated}
              area="model_picker"
              element="model_picker_upgrade"
              recommendedPlan="plus"
              variant="primary"
              size="sm"
              icon={<RiArrowRightUpLine size={11} aria-hidden="true" />}
            >
              <span>{isZh ? '升级 Plus' : 'Upgrade'}</span>
            </AttributedOutboundLink>
          </div>
        )}

      <div className="otv-dock-popover-scroll">
        {hasAnyModels ? (
          <>
            {showLocalAgentGroup && (
              <>
                <div className="otv-mention-section-label" data-testid="dock-local-agents-group">
                  {isZh ? '本地 Coding Agent' : 'Local Coding Agents'}
                </div>
                {localAgentModels.map(renderModelRow)}
              </>
            )}
            {showLocalAgentGroup && filteredModels.length > 0 && (
              <div className="otv-mention-section-label">
                {isZh ? '云端 / API 模型' : 'Cloud & API Models'}
              </div>
            )}
            {showModeCompatibilityGroups ? (
              <>
                <div className="otv-mention-section-label" data-testid="dock-compatible-models-group">
                  {isZh ? `支持「${activeModeLabel}」` : `Supports ${activeModeLabel}`}
                </div>
                {filteredModels.length > 0 ? (
                  filteredModels.map(renderModelRow)
                ) : (
                  <div className="otv-model-group-empty">
                    {isZh
                      ? `当前目录中暂无支持「${activeModeLabel}」的模型`
                      : `No models in the current catalog support ${activeModeLabel}`}
                  </div>
                )}
                <div
                  className="otv-mention-section-label otv-mention-section-label--spaced"
                  data-testid="dock-incompatible-models-group"
                >
                  {isZh
                    ? `其他模型（不支持「${activeModeLabel}」）`
                    : `Other models (${activeModeLabel} unsupported)`}
                </div>
                {incompatibleModels.map(renderIncompatibleModelRow)}
              </>
            ) : (
              filteredModels.map(renderModelRow)
            )}
          </>
        ) : (
          <div className="otv-dock-popover-empty">
            {modelSearch.trim()
              ? isZh
                ? `未找到匹配「${modelSearch.trim()}」的模型`
                : `No models matching "${modelSearch.trim()}"`
              : isZh
                ? '当前分类暂无可用模型'
                : 'No models available in this category'}
          </div>
        )}
      </div>

      {!isCloud() && modelTab === 'text' && localAgentModels.length === 0 && !modelSearch.trim() && onOpenLocalAgentsSettings && (
        <div className="otv-model-local-footer">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            style={{ width: '100%', justifyContent: 'space-between', fontSize: 'var(--od-text-xs)' }}
            onClick={onOpenLocalAgentsSettings}
          >
            <span>{isZh ? '本地 Coding Agent ($0)' : 'Local Coding Agents ($0)'}</span>
            <span style={{ opacity: 0.75 }}>{isZh ? '去检测 / 配置 →' : 'Detect / Setup →'}</span>
          </Button>
        </div>
      )}

      {!isCloud() && modelTab === 'video' &&
        !filteredModels.some((m) => m.providerId === 'local-minimax-h3') &&
        !incompatibleModels.some((entry) => entry.model.providerId === 'local-minimax-h3') && (
        <div className="otv-model-local-footer">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            style={{ width: '100%', justifyContent: 'space-between', fontSize: 'var(--od-text-xs)' }}
            onClick={onOpenLocalH3Settings}
          >
            <span>{isZh ? '本地免费 MiniMax H3 ($0/s)' : 'Local Free MiniMax H3 ($0/s)'}</span>
            <span style={{ opacity: 0.75 }}>{isZh ? '去启动 / 查看进度 →' : 'Setup / Status →'}</span>
          </Button>
        </div>
      )}
    </>
  );
};
