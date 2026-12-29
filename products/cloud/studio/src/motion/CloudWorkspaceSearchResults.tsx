import { Button } from 'open-design-ui/button';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LibraryAsset } from '../../../shared/asset-library';
import type { WorkspaceSearchProps } from './CloudWorkspaceSearch';
import type { Modality } from '../../../shared/gateway';
import { superAgentIntentMeta } from '../../../shared/super-agent-shell';
import { useOptionalAgentTasks } from '../super-agent/AgentTasksContext';
import { creativeStudios, exploreCommunities, studioScenes } from '../../../shared/studio-catalog';
import { useI18n } from '../i18n/I18n';
import { Skeleton } from '../components/ui/Skeleton';
import { RemixIcon } from '../icons/RemixIcons';
import { escapeRegex } from '../utils/regex';
import { assetRequest } from './assetClient';
import { creationKinds } from './AssetCreationVisuals';
import { mediaLabels, modelDestination, sceneDestination, studioIconTone, supportsScene } from './creativeStudios';
import { newTrackingId, reportCommandPaletteSearch, reportCommandPaletteSelect } from './pageTracking';
import { prepareStudioSearchCatalog } from './workspaceSearchCatalog';
import type { SearchItemKind } from './workspaceSearchTypes';
import { motionSkills } from './skillCatalog';
import { ModelAvatar } from './settingsPrimitives';
import { useMediaCatalog } from './useMediaCatalog';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudAccountEpoch, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import {
  gameApi,
  genreLabels,
  type GameSearchProjectItem,
  type GameSearchTemplateItem,
} from './game/gameCatalogRuntime';

type Result = {
  id: string;
  searchKind: SearchItemKind;
  entityId: string;
  label: string;
  detail?: string;
  badge?: string;
  modality?: Modality;
  icon: ReactNode;
  open: () => void;
};

function searchIcon(name: string, tone: Modality | 'agent' | '3d') {
  return <span className="om-creation-icon" data-tone={tone} aria-hidden="true"><RemixIcon name={name} size={16} /></span>;
}

function highlight(text: string, pattern: RegExp | null) {
  return pattern ? text.split(pattern).map((part, index) =>
    index % 2 ? <mark className="om-match-highlight" key={index}>{part}</mark> : part) : text;
}

const assetPageSize = 24;
function useAssetMatches(query: string, offset: number) {
  const cloudGuest = useIsKnownCloudGuest();
  const epoch = useCloudAccountEpoch();
  const [result, setResult] = useState<{ epoch: number; query: string; offset: number; assets?: LibraryAsset[]; nextOffset?: number | null }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!query) return;
    if (cloudGuest) {
      setResult({ epoch, query, offset, assets: [], nextOffset: null });
      return;
    }
    let current = true;
    const timer = window.setTimeout(async () => {
      try {
        const page = await assetRequest<{ assets: LibraryAsset[]; nextOffset: number | null }>({ action: 'list', query, offset, limit: assetPageSize });
        if (current) setResult({ epoch, query, offset, ...page });
      } catch { if (current) setResult({ epoch, query, offset }); }
    }, 180);
    return () => { current = false; window.clearTimeout(timer); };
  }, [cloudGuest, epoch, query, offset, attempt]);
  return { result: result?.epoch === epoch && result.query === query && result.offset === offset ? result : undefined, retry: () => { setResult(undefined); setAttempt(value => value + 1); } };
}

function localizedGameSearchTitle(item: GameSearchTemplateItem, locale: string): string {
  const exact = item.i18n?.[locale]?.title;
  if (exact) return exact;
  const base = locale.split('-')[0]?.toLowerCase();
  if (base && item.i18n) {
    const fallback = Object.entries(item.i18n).find(
      ([key, entry]) => key.toLowerCase().startsWith(`${base}-`) && entry?.title,
    );
    if (fallback?.[1]?.title) return fallback[1].title;
  }
  return item.title;
}

function useGameSearchMatches(query: string, enabled: boolean) {
  const [result, setResult] = useState<{
    query: string;
    templates?: GameSearchTemplateItem[];
    projects?: GameSearchProjectItem[];
    failed?: boolean;
  }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const onAccountChanged = () => {
      setResult(undefined);
      setAttempt(value => value + 1);
    };
    window.addEventListener('motion:account-changed', onAccountChanged);
    return () => window.removeEventListener('motion:account-changed', onAccountChanged);
  }, []);

  useEffect(() => {
    if (!query || !enabled) return;
    let current = true;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const data = await gameApi.search(query, {
          scope: 'all',
          limit: 12,
          signal: controller.signal,
        });
        if (current && !controller.signal.aborted) {
          setResult({
            query,
            templates: Array.isArray(data.templates) ? data.templates : [],
            projects: Array.isArray(data.projects) ? data.projects : [],
            failed: false,
          });
        }
      } catch {
        if (current && !controller.signal.aborted) setResult({ query, failed: true });
      }
    }, 180);
    return () => {
      current = false;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, enabled, attempt]);

  return {
    result: enabled && result?.query === query ? result : undefined,
    retry: () => {
      setResult(undefined);
      setAttempt(value => value + 1);
    },
  };
}

export default function WorkspaceSearchResults({ onSkill, onScene, onStudio, onAsset, onCommunity, onOpenGame, onAgentChat, destination, onLibrary, onAccount, onChoose, query, offset, setOffset, inline }: WorkspaceSearchProps & {
  inline?: boolean;
  query: string;
  offset: number;
  setOffset: (offset: number) => void;
}) {
  const { t, locale } = useI18n();
  const gameStudioEnabled = useCloudFeatureEnabled('gameStudio');
  const openAdsEnabled = useCloudFeatureEnabled('openAds');
  const designStudioEnabled = useCloudFeatureEnabled('designStudio');
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const canSearchGames = Boolean(onOpenGame);
  const tasks = useOptionalAgentTasks();
  const guest = useIsKnownCloudGuest();
  const searchTasks = Boolean(query && onAgentChat && !guest);
  const catalog = useMediaCatalog(Boolean(query)), assets = useAssetMatches(query, offset);
  const games = useGameSearchMatches(query, canSearchGames);
  const terms = query.split(/\s+/).filter(Boolean);
  const pattern = query ? new RegExp('(' + [...terms].sort((a, b) => b.length - a.length).map(escapeRegex).join('|') + ')', 'iu') : null;
  const matches = (...fields: string[]) => terms.every(term => fields.join(' ').toLocaleLowerCase().includes(term));
  const providers = new Map(catalog.catalog?.status.providers.map(provider => [provider.id, provider.label]));
  const studioSearch = prepareStudioSearchCatalog(t, {
    openAdsEnabled,
    studios: creativeStudios.filter(studio =>
      (gameStudioEnabled || studio.id !== 'game') && (designStudioEnabled || studio.id !== 'design')
      && (opentvCloudEnabled || studio.id !== 'tv'),
    ),
  });
  const groups: [string, Result[]][] = [
    ['Tasks', searchTasks && tasks ? tasks.conversations.flatMap(chat => {
      const intent = superAgentIntentMeta(chat.intent, chat);
      const detail = t(intent.label);
      if (!matches(chat.title, intent.label, detail)) return [];
      return [{
        id: `chat:${chat.id}`, searchKind: 'chat' as const, entityId: chat.id,
        label: chat.title, detail, badge: chat.pinned ? t('Pinned chat') : undefined,
        icon: searchIcon(intent.icon, intent.tone === 'coding' || intent.tone === 'neutral' ? 'agent' : intent.tone),
        open: () => onAgentChat?.(chat.id),
      }];
    }) : []],
    ['Studios', studioSearch.entries.filter(({ studio, label, aliases }) => matches(studio.title, label, ...aliases)).map(({ studio, label }) =>
      ({ id: studio.id, searchKind: 'studio' as const, entityId: studio.id, label, icon: searchIcon(studio.icon, studioIconTone(studio)), open: () => onStudio(studio) }))],
    ['Scenes', studioScenes.filter(scene => query && matches(scene.id, t(scene.label), t(scene.hint), t(mediaLabels[scene.modality]))).map(scene =>
      ({ id: scene.id, searchKind: 'scene' as const, entityId: scene.id, label: t(scene.label), detail: t(mediaLabels[scene.modality]), icon: searchIcon(scene.icon, scene.modality), open: () => onScene(sceneDestination(scene, destination)) }))],
    ['Skills', motionSkills.filter(skill => query && matches(skill.name, t(skill.title), t(skill.tagline), t(skill.category))).map(skill =>
      ({ id: skill.id, searchKind: 'skill' as const, entityId: skill.id, label: t(skill.title), detail: t(skill.category), icon: searchIcon('puzzle-line', 'agent'), open: () => onSkill(skill.id) }))],
    ['Communities', exploreCommunities.filter(feed => matches(feed.id, t(feed.label))).map(feed =>
      ({ id: feed.id, searchKind: 'community' as const, entityId: feed.id, label: t(feed.label), icon: searchIcon('apps-2-line', 'video'), open: () => onCommunity(feed) }))],
    ['Models', (catalog.catalog?.models ?? []).filter(model => query && matches(model.id, model.label, providers.get(model.provider) ?? model.provider, t(mediaLabels[model.modality])) && studioScenes.some(scene => supportsScene(model, scene))).map(model =>
      ({ id: model.id, searchKind: 'model' as const, entityId: model.id, label: model.label, detail: providers.get(model.provider) ?? model.provider, modality: model.modality,
        icon: <ModelAvatar name={model.label} modelId={model.modelId} provider={{ id: model.provider, custom: false }} />, open: () => onScene(modelDestination(model, destination)) }))],
    ['Workspace assets', (assets.result?.assets ?? []).map(asset =>
      ({ id: asset.id, searchKind: 'asset' as const, entityId: asset.id, label: asset.name, detail: asset.modality === '3d' ? '3D GLB' : t(mediaLabels[asset.modality]), icon: searchIcon(creationKinds.find(kind => kind.id === asset.modality)?.icon ?? 'folder-open-line', asset.modality), open: () => onAsset(asset.id, asset.currentVersionId) }))],
    ['My games', canSearchGames ? (games.result?.projects ?? []).map(project =>
      ({
        id: `game-project:${project.id}`,
        searchKind: 'game-project' as const,
        entityId: project.id,
        label: project.title,
        detail: t(genreLabels[project.genre] ?? genreLabels.casual),
        icon: searchIcon('gamepad-line', 'video'),
        open: () => onOpenGame?.(project.id),
      })) : []],
    ['Game templates', canSearchGames ? (games.result?.templates ?? []).map(template =>
      ({
        id: `game-template:${template.id}`,
        searchKind: 'game-project' as const,
        entityId: template.id,
        label: localizedGameSearchTitle(template, locale),
        detail: template.source === 'community' && template.external?.author
          ? `${t(genreLabels[template.genre] ?? genreLabels.casual)} · ${template.external.author}`
          : t(genreLabels[template.genre] ?? genreLabels.casual),
        ...(template.source === 'community' ? { badge: t('Community') } : {}),
        icon: searchIcon('gamepad-line', 'video'),
        open: () => onOpenGame?.(template.id),
      })) : []],
  ];
  const choose = (action: () => void, item: { kind: SearchItemKind; id: string }, position: number) => {
    reportCommandPaletteSelect(item, position, 'all', lastSearchIdRef.current, 'open', 'pointer');
    onChoose?.();
    action();
  };
  const loading = query && ((searchTasks && tasks?.loading) || (!catalog.catalog && !catalog.failed) || !assets.result || (canSearchGames && !games.result));
  const resultCount = groups.reduce((sum, [, rows]) => sum + rows.length, 0);
  const settled = Boolean(query && !loading && !catalog.failed && assets.result?.assets && !games.result?.failed);
  const lastSearch = useRef('');
  const lastSearchIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!query) {
      lastSearch.current = '';
      lastSearchIdRef.current = undefined;
    }
    if (!settled || offset || lastSearch.current === query) return;
    const timer = window.setTimeout(() => {
      const searchId = newTrackingId();
      lastSearchIdRef.current = searchId;
      reportCommandPaletteSearch(searchId, query, resultCount, 'all');
      lastSearch.current = query;
    }, 500);
    return () => window.clearTimeout(timer);
  }, [query, settled, resultCount, offset]);
  return <>
      {!inline && <div className="om-search-shortcuts"><Button variant="plain" className="om-nav-item" onClick={() => choose(onLibrary, { kind: 'action', id: 'library' }, 1)}>{searchIcon('folder-open-line', 'audio')}{t('Workspace assets')}</Button><Button variant="plain" className="om-nav-item" onClick={() => choose(onAccount, { kind: 'action', id: 'account' }, 2)}>{searchIcon('user-3-line', 'agent')}{t('Account')}</Button></div>}
      <div className="om-search-results">{groups.map(([title, rows]) => rows.length > 0 && <section key={title} aria-label={t(title)}><h2 className="om-eyebrow">{t(title)}</h2>
        {rows.map((row, rowIndex) => <Button variant="plain" className="om-nav-item" key={row.id} aria-label={[row.label, row.detail, row.badge, row.modality && t(mediaLabels[row.modality])].filter(Boolean).join(', ')} onClick={() => choose(row.open, { kind: row.searchKind, id: row.entityId }, rowIndex + 1)}>
          {row.icon}
          <span className="om-search-result-copy"><strong>{highlight(row.label, pattern)}</strong>{row.detail && <small className="om-muted">{highlight(row.detail, pattern)}</small>}</span>
          {row.modality && <span className="om-badge" data-tone={row.modality}>{t(mediaLabels[row.modality])}</span>}
          {!row.modality && row.badge && <span className="om-badge">{row.badge}</span>}
        </Button>)}
      </section>)}
        {loading && <Skeleton className="om-creative-model-skeleton" />}
        {query && catalog.failed && <Button size="sm" type="button" variant="ghost" className="om-button" onClick={catalog.retry}>{t('Retry loading models')}</Button>}
        {query && assets.result && !assets.result.assets && <Button size="sm" type="button" variant="ghost" className="om-button" onClick={assets.retry}>{t('Retry loading assets')}</Button>}
        {query && canSearchGames && games.result?.failed && <Button size="sm" type="button" variant="ghost" className="om-button" onClick={games.retry}>{t('Retry loading games')}</Button>}
        {query && (offset > 0 || assets.result?.nextOffset != null) && <div className="om-asset-pagination">
          <Button size="sm" variant="ghost" className="om-button h-auto" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - assetPageSize))}>{t('Previous')}</Button>
          <span className="om-muted">{Math.floor(offset / assetPageSize) + 1}</span>
          <Button size="sm" variant="ghost" className="om-button h-auto" disabled={assets.result?.nextOffset == null} onClick={() => { if (assets.result?.nextOffset != null) setOffset(assets.result.nextOffset); }}>{t('Next')}</Button>
        </div>}
        {query && !loading && !catalog.failed && assets.result?.assets && (!canSearchGames || !games.result?.failed) && groups.every(([, rows]) => rows.length === 0) && <p className="om-muted">{t('No matches')}</p>}
      </div>
  </>;
}
