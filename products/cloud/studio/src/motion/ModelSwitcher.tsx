import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useState, useEffect } from 'react';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { modelKinds, type ModelKind } from '../../../shared/provider-directory';
import { Popover } from '../components/ui/Popover';
import { Menu, MenuRadioGroup, MenuRadioItem } from '../components/ui/Menu';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { gatewayRequest } from './gatewayClient';
import { useProviderDirectory, notifyProvidersChanged } from './useProviderDirectory';
import { modelKindLabel, typeIcons } from './ModelEditor';
import { ProviderAvatar, ModelAvatar, SettingsError, SettingsLoading } from './settingsPrimitives';
import { DefaultAgentCard } from './AgentSettings';
import { SettingsSurfaceBoundary } from './SettingsSurfaceBoundary';
import { RiArrowDownSLine, RiCheckLine, RiCloudLine, RiImageLine, RiSearchLine, RiSettings3Line, RiTerminalBoxLine } from 'open-design-ui/icons';

const cloudModelKinds = ['image', 'video', 'audio'] as const;

export function ModelSwitcher({ openSettings, capability, label }: { openSettings?: () => void; capability?: ModelKind; label?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => { const close = () => setOpen(false); window.addEventListener('motion:agents-open', close); return () => window.removeEventListener('motion:agents-open', close); }, []);
  return <Popover open={open} onOpenChange={setOpen} aria-label={t('Select model')} align="end" className="om-model-picker om-selection-panel" trigger={<Button size="sm" variant="ghost" className="om-button h-auto" aria-label={t('Select model')} title={t('Select model')}><span>{label || t('Models')}</span><RiArrowDownSLine size={12} /></Button>}>
    {open && <SettingsSurfaceBoundary surface="model-switcher"><ModelChoices capability={capability} close={() => setOpen(false)} openSettings={openSettings} /></SettingsSurfaceBoundary>}
  </Popover>;
}
function ModelChoices({ capability, close, openSettings }: { capability?: ModelKind; close: () => void; openSettings?: () => void }) {
  const { t, locale } = useI18n(), directory = useProviderDirectory(), toast = useToast();
  const cloud = useCloudDisklessMode();
  const supportedKinds: readonly ModelKind[] = cloud ? cloudModelKinds : modelKinds;
  const [query, setQuery] = useState('');
  const [selectedKind, setKind] = useState<ModelKind>(capability ?? 'image');
  const kind = supportedKinds.includes(selectedKind) ? selectedKind : 'image';
  const [providerId, setProviderId] = useState('all');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState('media');
  const available = directory.data?.providers.filter(provider => provider.available) ?? [];
  const selectedProvider = available.find(provider => provider.id === providerId);
  const byFilter = directory.data?.models.filter(model => {
    if (model.kind !== kind || !model.enabled) return false;
    const provider = available.find(item => item.id === model.provider);
    if (cloud) return Boolean(provider) || available.length === 0;
    if (!provider || (providerId !== 'all' && model.provider !== providerId)) return false;
    return !['image', 'video', 'audio'].includes(kind) || ['media', 'agent', 'account'].includes(provider.protocol)
      || (provider.protocol === 'openai' && kind !== 'video');
  }) ?? [];
  const models = rankSearchResults(byFilter, query, model => ({
    id: model.modelId,
    title: model.label,
    subtitle: available.find(p => p.id === model.provider)?.label ?? model.provider,
    tags: [model.kind, model.provider],
    aliases: [model.id],
  })).map(r => r.item);
  async function choose(model: string | null) {
    setBusy(true);
    try {
      if (cloud) {
        await gatewayRequest('models/defaults', 'PUT', {
          image: directory.data?.defaults.image,
          video: directory.data?.defaults.video,
          audio: directory.data?.defaults.audio,
          [kind]: model ?? undefined,
        });
      } else {
        await gatewayRequest('settings/default-model', 'PUT', { kind, model });
      }
      notifyProvidersChanged();
      close();
    } catch (error) { toast.showToast(error instanceof Error ? error.message : t('Could not select model'), 'error'); }
    finally { setBusy(false); }
  }
  return <>{!cloud && !capability && <div className="om-choice-tabs"><Button variant="plain" className="om-nav-item" aria-pressed={mode === 'media'} onClick={() => setMode('media')}><RiImageLine size={15} />{t('Media models')}</Button><Button variant="plain" className="om-nav-item" aria-pressed={mode === 'agent'} onClick={() => setMode('agent')}><RiTerminalBoxLine size={15} />{t('Agent & model')}</Button></div>}{!cloud && mode === 'agent' ? <DefaultAgentCard compact /> : <><h2 className="om-subtitle">{t('Select model')}</h2><Input size="default" type="search" prefix={<RiSearchLine size={16} className="text-text-muted" />} aria-label={t('Search models')} placeholder={t('Search models…')} value={query} onChange={event => setQuery(event.target.value)} />
    <div className="om-settings-actions">{!capability && <Menu modal={false} trigger={<Button size="sm" variant="ghost" className="om-button h-auto"><RemixIcon name={typeIcons[kind]} size={15} />{modelKindLabel(kind, t, locale)}<RiArrowDownSLine size={14} /></Button>}><MenuRadioGroup value={kind} onValueChange={value => setKind(value as ModelKind)}>{supportedKinds.map(value => <MenuRadioItem closeOnClick key={value} value={value}><RemixIcon name={typeIcons[value]} size={15} />{modelKindLabel(value, t, locale)}</MenuRadioItem>)}</MenuRadioGroup></Menu>}
      {!cloud && <Menu modal={false} trigger={<Button size="sm" variant="ghost" className="om-button h-auto"><span className="om-provider-menu-label">{selectedProvider ? <ProviderAvatar name={selectedProvider.label} provider={selectedProvider} /> : <RiCloudLine size={15} />}{selectedProvider?.label || t('All providers')}</span><RiArrowDownSLine size={14} /></Button>}><MenuRadioGroup value={providerId} onValueChange={value => setProviderId(String(value))}><MenuRadioItem closeOnClick value="all"><RiCloudLine size={15} />{t('All providers')}</MenuRadioItem>{available.map(provider => <MenuRadioItem closeOnClick key={provider.id} value={provider.id}><span className="om-provider-menu-label"><ProviderAvatar name={provider.label} provider={provider} />{provider.label}</span></MenuRadioItem>)}</MenuRadioGroup></Menu>}
    </div>
    {directory.error ? <SettingsError retry={directory.refresh} /> : !directory.data ? <SettingsLoading /> : <div className="om-model-choice-list">{models.map(model => <Button variant="plain" key={model.id} className="om-nav-item" aria-pressed={directory.data?.defaults[kind] === model.id} disabled={busy} onClick={() => void choose(model.id)}><ModelAvatar name={model.label} modelId={model.modelId} provider={available.find(provider => provider.id === model.provider)} /><span className="om-model-choice-label"><strong>{model.label}</strong><small className="om-muted">{available.find(provider => provider.id === model.provider)?.label}</small></span>{directory.data?.defaults[kind] === model.id && <RiCheckLine size={16} />}</Button>)}{!models.length && <div className="om-empty om-muted">{t(cloud ? !query.trim() && directory.data.models.length === 0
      ? 'No media models available yet. Check your OpenDesign plan or sync models in Settings.'
      : 'No enabled models. Refresh the OpenDesign model catalog in Settings.'
      : 'No enabled models. Connect a provider or sync its models.')}</div>}</div>}
    {(openSettings || directory.data?.defaults[kind]) && <div className="om-settings-row om-selection-footer">{openSettings && <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => { close(); openSettings(); }}><RiSettings3Line size={15} />{t(cloud ? 'Model settings' : 'Manage providers')}</Button>}{directory.data?.defaults[kind] && <Button size="sm" variant="ghost" className="om-button h-auto" disabled={busy} onClick={() => void choose(null)}>{t('Reset default')}</Button>}</div>}
    <StudioToastViewport {...toast} /></>}
  </>;
}
