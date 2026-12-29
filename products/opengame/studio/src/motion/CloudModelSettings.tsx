import { Alert } from 'open-design-ui/alert';
import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import type { DirectoryModel, ProviderConnection } from '../../../shared/provider-directory';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { gatewayRequest, type CloudApiError } from './gatewayClient';
import * as tracking from './pageTracking';
import { notifyProvidersChanged, useProviderDirectory, type CloudProviderDirectory } from './useProviderDirectory';
import { ProviderAvatar, ModelAvatar, SettingsError, SettingsLoading } from './settingsPrimitives';
import { modelKindLabel } from './ModelEditor';
import { modelDisplayLabel, modelMediaCapabilities, shouldShowInlineModelId } from './modelMediaCapabilities';
import { ModelCatalog } from './ModelCatalog';
import { navigateToHostedLogin } from './accountLogin';
import { buildLoginUrl, useAccountSummary } from './AccountSettings';
import { hasEntitlementModalListeners, openEntitlementModal, useCloudWebMode } from './entitlementModalBus';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import { isDesktopApp } from '../utils/platformHost';
import { RiCheckLine, RiExternalLinkLine, RiLockLine, RiLoginBoxLine, RiRefreshLine, RiSparklingFill, RiSparklingLine } from 'open-design-ui/icons';

export function CloudModelSettings({
  onClose,
  openAccount,
  openSubscription,
}: {
  onClose?: () => void;
  openAccount?: () => void;
  openSubscription?: () => void;
  initialCategory?: string;
  providerId?: string | null;
  onProviderChange?: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const directory = useProviderDirectory();
  const signedOut = useModelSettingsSignedOut(directory.authRequired);
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const data = directory.data;
  const provider = data?.providers.find(item => item.id === 'opendesign') ?? data?.providers[0];
  const models = data?.models ?? [];
  const isMockGateway = data?.gatewayMode === 'mock';

  async function syncCatalog() {
    setBusy(true);
    try {
      await gatewayRequest('models/catalog?refresh=true');
      notifyProvidersChanged();
      toast.showToast(t('Models synced'), 'info');
    } catch (error) {
      toast.showToast(error instanceof Error ? error.message : t('Could not sync models'), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function setDefaultModel(model: DirectoryModel, selected: boolean) {
    if (!['image', 'video', 'audio'].includes(model.kind)) return;
    setBusy(true);
    try {
      const nextDefaults: Record<string, string | undefined> = {
        image: data?.defaults.image,
        video: data?.defaults.video,
        audio: data?.defaults.audio,
        [model.kind]: selected ? undefined : model.id,
      };
      await gatewayRequest('models/defaults', 'PUT', nextDefaults);
      notifyProvidersChanged();
      toast.showToast(t('Default model updated'), 'info');
    } catch (error) {
      const apiErr = error as CloudApiError;
      if (apiErr.status === 403) {
        toast.showToast(t('Workspace admin permission is required to change default models.'), 'error');
      } else {
        toast.showToast(error instanceof Error ? error.message : t('Could not save settings'), 'error');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="om-settings-page" aria-label={t('Model settings')}>
      {signedOut ? <ModelSettingsSignInGuide openAccount={openAccount} /> : directory.error ? <SettingsError retry={directory.refresh} /> : !data || !provider ? <SettingsLoading /> : (
        <>
          <header className="om-settings-row">
            <div className="om-provider-heading">
              <ProviderAvatar name={provider.label} provider={provider} />
              <div>
                <h1 className="om-title">{t('OpenDesign Cloud Models')}</h1>
                <span className="om-muted">{t('Unified platform media generation · No BYOK API keys required')}</span>
              </div>
            </div>
            <div className="om-settings-actions">
              {openAccount && (
                <Button size="sm" variant="ghost" className="om-button h-auto" onClick={openAccount}>
                  {t('Manage account')}
                </Button>
              )}
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary disabled={busy} onClick={() => void syncCatalog()}>
                <RiRefreshLine size={15} />
                {t(busy ? 'Working…' : 'Sync models')}
              </Button>
            </div>
          </header>

          {isMockGateway && (
            <Alert
              variant="neutral"
              role="status"
              data-mock-gateway="true"
              className="w-full"
              title={
                <span className="inline-flex items-center gap-2">
                  <span>{t('Local Mock Models')}</span>
                  <span className="om-badge" data-active="true">MODEL_GATEWAY_MODE=mock</span>
                </span>
              }
              description={t('Media generation returns deterministic local fixture assets (PNG image, MP4 video, WAV audio) without external API calls or billing. Configure MODEL_GATEWAY_MODE=opendesign with platform credentials for live models.')}
            />
          )}

          <GatewayStatusCard provider={provider} data={data} openAccount={models.length > 0 ? openAccount : undefined} />

          <section className="om-model-section" aria-label={t('Models')}>
            <div className="om-settings-row">
              <h2 className="om-subtitle">{t('Available models')} <span className="om-muted">{models.length}</span></h2>
            </div>
            {models.length > 0 ? (
              <ModelCatalog
                models={models}
                render={model => (
                  <ModelRow
                    key={model.id}
                    model={model}
                    provider={provider}
                    selected={data.defaults[model.kind] === model.id}
                    busy={busy}
                    onSelect={selected => void setDefaultModel(model, selected)}
                  />
                )}
              />
            ) : (
              <EmptyModelCatalogCard openAccount={openSubscription ?? openAccount} />
            )}
          </section>

          {onClose && (
            <Button size="sm" variant="ghost" className="om-button h-auto" onClick={onClose}>
              {t('Back to editor')}
            </Button>
          )}
        </>
      )}
      <StudioToastViewport {...toast} />
    </section>
  );
}

/**
 * Workspace model settings need an OpenDesign session. Guests can read the public preview catalog,
 * so its contents cannot tell a guest from a signed-in workspace: guests get a sign-in guide
 * instead of model rows or plan upgrade prompts.
 */
export function useModelSettingsSignedOut(catalogAuthRequired: boolean): boolean {
  const cloudWeb = useCloudWebMode();
  const { account } = useAccountSummary({ eager: cloudWeb });
  const guestMode = Boolean(useOptionalWorkspaceChrome()?.guestMode);
  return catalogAuthRequired || guestMode || (cloudWeb && account?.state === 'signed-out');
}

export function ModelSettingsSignInGuide({ openAccount }: { openAccount?: () => void }) {
  const { t } = useI18n();
  const cloudWeb = useCloudWebMode();
  const startSignIn = () => {
    if (cloudWeb && !isDesktopApp() && hasEntitlementModalListeners()) {
      openEntitlementModal({ mode: 'guest', hookId: 'settings_signin' });
      return;
    }
    if (openAccount) {
      openAccount();
      return;
    }
    const loginUrl = buildLoginUrl(undefined, tracking.reportSignInClick('settings_signin', 'provider_list'));
    void navigateToHostedLogin(loginUrl, { hookId: 'settings_signin' });
  };
  return (
    <div className="om-empty om-asset-empty" data-guest-auth-guide="true">
      <RiLockLine size={32} />
      <h2 className="om-subtitle">{t('Sign in with OpenDesign to continue.')}</h2>
      <p className="om-muted">{t('Sign in with OpenDesign to access your cloud workspace, personal access tokens, and unified image, video, speech and music generation.')}</p>
      <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={startSignIn}>
        <RiLoginBoxLine size={16} />
        {t('Sign in with OpenDesign')}
      </Button>
    </div>
  );
}

function GatewayStatusCard({
  provider,
  data,
  openAccount,
}: {
  provider: ProviderConnection;
  data: CloudProviderDirectory;
  openAccount?: () => void;
}) {
  const { t, locale } = useI18n();
  const billing = data.billing;
  return (
    <div className="om-card om-card-stack">
      <div className="om-settings-row">
        <div className="om-settings-tags">
          {provider.kinds.map(kind => <span className="om-badge" key={kind}>{modelKindLabel(kind, t, locale)}</span>)}
          <span className="om-badge" data-active={provider.available}>
            {t(provider.available ? 'Available' : 'Unavailable')}
          </span>
          {billing?.plan && <span className="om-badge">{billing.plan}</span>}
        </div>
        {openAccount && !provider.available && (
          <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={openAccount}>
            {t('Check account & plan')}
          </Button>
        )}
      </div>
      <p className="om-muted">
        {t(provider.reason || 'All media models are provisioned and billed centrally through your OpenDesign workspace.')}
      </p>
    </div>
  );
}

function EmptyModelCatalogCard({
  openAccount,
}: {
  openAccount?: () => void;
}) {
  const { t } = useI18n();
  return (
    <section className="om-card om-plan-guide" data-empty-models="true">
      <div className="om-plan-guide-head">
        <h3 className="om-title">{t('No media models available yet')}</h3>
      </div>
      <p className="om-muted">
        {t('Your OpenDesign workspace currently has no available image, video or audio models.')}
      </p>
      {openAccount && (
        <div className="om-settings-actions">
          <Button size="sm" variant="ghost" className="om-button h-auto" onClick={openAccount}>
            {t('Check account & plan')}
          </Button>
        </div>
      )}
    </section>
  );
}

function ModelRow({
  model,
  provider,
  selected,
  busy,
  onSelect,
}: {
  model: DirectoryModel;
  provider: ProviderConnection;
  selected: boolean;
  busy: boolean;
  onSelect: (selected: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const canSetDefault = ['image', 'video', 'audio'].includes(model.kind);
  const displayLabel = modelDisplayLabel(model);
  const showModelId = shouldShowInlineModelId(displayLabel, model.modelId, provider.protocol);
  const idHint = !showModelId && model.modelId.trim() && model.modelId.trim() !== displayLabel.trim() ? model.modelId : undefined;
  const capabilityHints = modelMediaCapabilities(model, t);
  return (
    <div className="om-model-row" data-selected={selected || undefined}>
      <ModelAvatar name={displayLabel} modelId={model.modelId} provider={provider} />
      <div className="om-model-name">
        <div className="om-model-title">
          <strong title={idHint}>{displayLabel}</strong>
          {showModelId && <small className="om-muted om-model-id">{model.modelId}</small>}
        </div>
        {capabilityHints.length > 0 && <small className="om-muted om-model-capabilities">{capabilityHints.join(' · ')}</small>}
      </div>
      <span className="om-badge om-model-kind-badge">{modelKindLabel(model.kind, t, locale)}</span>
      {canSetDefault && (
        <Button size="sm"
          variant="ghost"
          className="om-button h-auto om-model-default-button"
          data-active={selected || undefined}
          aria-pressed={selected}
          disabled={busy || !model.enabled || !provider.available}
          aria-label={t('Use {model} as default', { model: displayLabel })}
          onClick={() => onSelect(selected)}
        >
          {selected ? <><RiCheckLine size={14} />{t('Default')}</> : t('Use model')}
        </Button>
      )}
    </div>
  );
}
