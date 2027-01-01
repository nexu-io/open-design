import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { Button } from 'open-design-ui/button';
import { trackV2ElementClicked } from './trackingV2';
import { modelKinds } from '../../../shared/provider-directory';
import { useI18n } from '../i18n/I18n';
import { modelKindLabel } from './ModelSettings';
import { ModelSettingsSignInGuide, useModelSettingsSignedOut } from './CloudModelSettings';
import { ModelSwitcher } from './ModelSwitcher';
import { useProviderDirectory } from './useProviderDirectory';
import { SettingsError, SettingsLoading } from './settingsPrimitives';
import { DefaultAgentCard } from './AgentSettings';

const cloudModelKinds = ['image', 'video', 'audio'] as const;

export function SettingsModels(props: Parameters<typeof CloudDefaultModels>[0]) {
  return useCloudFeatureEnabled('localAgents')
    ? <DefaultModels openProviders={props.openProviders} />
    : <CloudDefaultModels {...props} />;
}

function CloudDefaultModels({ openProviders, openAccount, openSignIn }: { openProviders?: () => void; openAccount: () => void; openSignIn: () => void }) {
  const { t, locale } = useI18n();
  const directory = useProviderDirectory();
  const signedOut = useModelSettingsSignedOut(directory.authRequired);
  const hasModels = (directory.data?.models.length ?? 0) > 0;
  return (
    <div className="om-settings-page">
      <h1 className="om-title">{t('Default models')}</h1>
      <p className="om-muted">{t('Choose the workspace default model for each media capability.')}</p>
      {signedOut ? <ModelSettingsSignInGuide openAccount={openSignIn} /> : directory.error ? <SettingsError retry={directory.refresh} /> : !directory.data ? <SettingsLoading /> : (
        <>
          {!hasModels && (
            <section className="om-card om-plan-guide" data-empty-models="true">
              <div className="om-plan-guide-head">
                <h2 className="om-subtitle">{t('No media models available yet')}</h2>
                <span className="om-badge" data-active="true">{t('Plus and above')}</span>
              </div>
              <p className="om-muted">
                {t('Your OpenDesign workspace currently has no available image, video or audio models. Upgrade to Plus to unlock multimodal generation, then sync models.')}
              </p>
              <div className="om-settings-actions">
                <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => {
                  trackV2ElementClicked(
                    {
                      page: 'settings',
                      area: 'settings_nav',
                      element: 'connect_provider',
                      option_value: 'check_plan',
                      nav_target: 'account',
                    },
                    { studio: 'none', workType: 'none' },
                  );
                  openAccount();
                }}>
                  {t('Check account & plan')}
                </Button>
                {openProviders && (
                  <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => {
                    trackV2ElementClicked(
                      {
                        page: 'settings',
                        area: 'settings_nav',
                        element: 'connect_provider',
                        option_value: 'model_gateway',
                        nav_target: 'settings',
                      },
                      { studio: 'none', workType: 'none' },
                    );
                    openProviders();
                  }}>
                    {t('Model settings')}
                  </Button>
                )}
              </div>
            </section>
          )}
          <div className="om-card">
            {cloudModelKinds.map(kind => {
              const model = directory.data?.models.find(item => item.id === directory.data?.defaults[kind]);
              const provider = directory.data?.providers.find(item => item.id === model?.provider);
              return (
                <div className="om-preference-row" key={kind}>
                  <div>
                    <h2 className="om-subtitle">{modelKindLabel(kind, t, locale)}</h2>
                    <p className="om-muted">
                      {model
                        ? `${provider?.label ?? 'OpenDesign'} · ${model.label}${!provider?.available || !model.enabled ? ' · ' + t('Unavailable') : ''}`
                        : t(directory.data?.defaults[kind] ? 'Unavailable model' : hasModels ? 'No default selected' : 'No models available')}
                    </p>
                  </div>
                  <ModelSwitcher capability={kind} label={t('Choose model')} openSettings={openProviders} />
                </div>
              );
            })}
          </div>
        </>
      )}
      <p className="om-muted">{t('External MCP Agents use these workspace defaults when a generation request omits an explicit model.')}</p>
    </div>
  );
}

function DefaultModels({ openProviders }: { openProviders?: () => void }) {
  const { t, locale } = useI18n(), directory = useProviderDirectory();
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  return <div className="om-settings-page"><h1 className="om-title">{t('Default Agent & models')}</h1><p className="om-muted">{t(modelProvidersEnabled ? 'Choose a provider and model for each capability. Account models and BYOK work together.' : 'Choose the workspace default model for each media capability.')}</p><DefaultAgentCard />
    {directory.error ? <SettingsError retry={directory.refresh} /> : !directory.data ? <SettingsLoading /> : <div className="om-card">{modelKinds.map(kind => {
      const model = directory.data?.models.find(model => model.id === directory.data?.defaults[kind]);
      const provider = directory.data?.providers.find(provider => provider.id === model?.provider);
      return <div className="om-preference-row" key={kind}><div><h2 className="om-subtitle">{modelKindLabel(kind, t, locale)}</h2><p className="om-muted">{model ? `${provider?.label} · ${model.label}${!provider?.available || !model.enabled ? ' · ' + t('Unavailable') : ''}` : t(directory.data?.defaults[kind] ? 'Unavailable model' : 'No default selected')}</p></div><ModelSwitcher capability={kind} label={t('Choose model')} openSettings={openProviders} /></div>;
    })}</div>}
    <p className="om-muted">{t('Language and embedding selections are saved for Agent integrations. Editing is performed by your connected Agent.')}</p>
  </div>;
}
