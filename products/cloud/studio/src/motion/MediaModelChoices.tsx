import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useState } from 'react';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import type { Model, Modality } from '../../../shared/gateway';
import { useI18n } from '../i18n/I18n';
import { Skeleton } from '../components/ui/Skeleton';
import { ModelAvatar } from './settingsPrimitives';
import { modelsForScenes, sceneDestination, type StudioScene, studioScenes, supportsScene, modelDestination, type StudioDestination } from './creativeStudios';
import type { useMediaCatalog } from './useMediaCatalog';
import { RiSearchLine, RiSettings3Line } from 'open-design-ui/icons';

export function MediaModelChoices({ kind, scene, destination, onModel, onNavigate, openProviders, catalog, failed, retry }: ReturnType<typeof useMediaCatalog> & {
  onModel: (id: string) => void; kind: Modality; scene?: StudioScene | null; destination?: StudioDestination | null; onNavigate?: (target: StudioDestination) => void; openProviders?: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const providers = new Map(catalog?.status.providers.map(provider => [provider.id, provider]));
  const matchingScenes = scene ? [scene] : studioScenes.filter(item => item.modality === kind);
  const available = (model: Model) => Boolean(providers.get(model.provider)?.available);
  const models = rankSearchResults(modelsForScenes(catalog, kind, matchingScenes), query, model => ({
    id: model.modelId,
    title: model.label,
    subtitle: providers.get(model.provider)?.label ?? model.provider,
    description: model.description,
    tags: [model.modality, model.mode, model.provider],
    aliases: [model.id, ...matchingScenes.filter(s => supportsScene(model, s)).map(s => t(s.label))],
  })).map(r => r.item);
  function selectModel(model: Model) {
    if (scene && onNavigate) onNavigate(sceneDestination(scene, destination, model.id));
    else if (destination && onNavigate) onNavigate(modelDestination(model, destination));
    else onModel(model.id);
  }
  return <>
    <Input size="default" type="search" prefix={<RiSearchLine size={15} className="text-text-muted" />} aria-label={t('Search models')} placeholder={t('Search models…')} value={query} onChange={event => setQuery(event.target.value)} />
    <div className="om-creative-model-list" aria-busy={!failed && !catalog}>
      {failed ? <Button size="sm" variant="ghost" className="om-button h-auto" onClick={retry}>{t('Retry loading models')}</Button>
        : !catalog ? <Skeleton className="om-creative-model-skeleton" />
        : models.length ? models.map(model => <Button variant="plain" key={model.id} className="om-nav-item om-creative-option" aria-current={destination?.model === model.id ? 'page' : undefined} onClick={() => selectModel(model)}>
          <ModelAvatar name={model.label} modelId={model.modelId} provider={{ id: model.provider, custom: false }} />
          <span><strong>{model.label}</strong><small className="om-muted">{providers.get(model.provider)?.label ?? model.provider}{' · '}{matchingScenes.filter(scene => supportsScene(model, scene)).map(scene => t(scene.label)).join(' / ')}{!available(model) && ' · ' + t('Setup required')}</small></span>
        </Button>) : <p className="om-muted">{t(query || scene ? 'No matching models' : openProviders ? 'No enabled models. Connect a provider or sync its models.' : 'No models available')}</p>}
    </div>
    {openProviders && <Button variant="plain" className="om-nav-item" onClick={openProviders}><RiSettings3Line size={15} />{t('Manage providers')}</Button>}
  </>;
}
