import { Button } from "open-design-ui/button";
import { Input } from "open-design-ui/input";
import { Tabs, TabsList, TabsTrigger } from "open-design-ui/tabs";
import { EmptyState } from "../components/ui/EmptyState";
import { Tooltip } from "../components/ui/Tooltip";
import { useState, type ReactNode } from 'react';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { modelKinds, type DirectoryModel } from '../../../shared/provider-directory';
import { useI18n } from '../i18n/I18n';
import { modelKindLabel } from './ModelEditor';
import { modelDisplayLabel } from './modelMediaCapabilities';
import { RiArrowDownSLine, RiArrowRightSLine, RiFolderLine, RiFolderOpenLine, RiSearchLine } from "open-design-ui/icons";

export function ModelCatalog({ models, defaultIds, render }: { models: DirectoryModel[]; defaultIds?: ReadonlySet<string>; render: (model: DirectoryModel) => ReactNode }) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState(''), [activeKind, setActiveKind] = useState('all'), [grouped, setGrouped] = useState(true), [collapsed, setCollapsed] = useState<string[]>([]);
  const kindCounts = modelKinds.map(kind => ({ kind, count: models.filter(model => model.kind === kind).length })).filter(item => item.count > 0);
  const showKindTabs = kindCounts.length > 1;
  const resolvedKind = activeKind === 'all' || kindCounts.some(item => item.kind === activeKind) ? activeKind : 'all';
  const scopedModels = resolvedKind === 'all' ? models : models.filter(model => model.kind === resolvedKind);
  const trimmedQuery = query.trim();
  const matched = rankSearchResults(scopedModels, trimmedQuery, model => ({
    id: model.modelId,
    title: modelDisplayLabel(model),
    subtitle: model.group ?? '',
    tags: [model.kind, model.provider],
    aliases: [model.label, model.id],
  })).map(r => r.item);
  const filtered = [...matched].sort((a, b) => {
    if (defaultIds?.size) {
      const aDefault = defaultIds.has(a.id) ? 0 : 1;
      const bDefault = defaultIds.has(b.id) ? 0 : 1;
      if (aDefault !== bDefault) return aDefault - bDefault;
    }
    return 0;
  });
  const hasNamedGroups = models.some(model => Boolean(model.group?.trim()));
  const showGroups = grouped && hasNamedGroups;
  const groups = Map.groupBy(filtered, model => showGroups ? model.group?.trim() || 'Ungrouped' : '');
  const groupKeys = [...groups.keys()];
  const allCollapsed = groupKeys.length > 0 && groupKeys.every(group => collapsed.includes(group));
  const showToolbar = showKindTabs || models.length > 1 || hasNamedGroups;
  return <>
    {showToolbar && <>
      <div className="om-model-toolbar">
        {showKindTabs && (
          <Tabs
            variant="text"
            size="mini"
            value={resolvedKind}
            onValueChange={next => setActiveKind(String(next))}
            className="contents"
          >
            <TabsList className="om-model-kind-tabs" aria-label={t('Model type')} activateOnFocus>
              <TabsTrigger value="all" className="om-model-kind-tab">
                <span>{t('All')}</span><small>{models.length}</small>
              </TabsTrigger>
              {kindCounts.map(({ kind, count }) => (
                <TabsTrigger key={kind} value={kind} className="om-model-kind-tab">
                  <span>{modelKindLabel(kind, t, locale)}</span><small>{count}</small>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}
        <div className="om-model-search-row">
          <Input size="default" type="search" prefix={<RiSearchLine size={15} className="text-text-muted" />} aria-label={t('Search models')} placeholder={t('Search models…')} value={query} onValueChange={setQuery} />
          {hasNamedGroups && <div className="om-model-filter-controls">
            <Tooltip label={t('Group models')} wrap><Button size="xs" variant="ghost" className="om-button om-icon-button" aria-label={t('Group models')} aria-pressed={grouped} onClick={() => setGrouped(value => !value)} icon={(grouped ? <RiFolderOpenLine size={15} /> : <RiFolderLine size={15} />)} /></Tooltip>
            {showGroups && <Tooltip label={t(allCollapsed ? 'Expand all groups' : 'Collapse all groups')} wrap><Button size="xs" variant="ghost" className="om-button om-icon-button" aria-label={t(allCollapsed ? 'Expand all groups' : 'Collapse all groups')} onClick={() => setCollapsed(allCollapsed ? [] : groupKeys)} icon={(allCollapsed ? <RiArrowRightSLine size={16} /> : <RiArrowDownSLine size={16} />)} /></Tooltip>}
          </div>}
        </div>
      </div>
    </>}
    <div className="om-model-list">{[...groups].map(([group, values]) => <section key={group}>{showGroups && <Button variant="plain" className="om-nav-item om-model-group" aria-expanded={!collapsed.includes(group)} onClick={() => setCollapsed(current => current.includes(group) ? current.filter(value => value !== group) : [...current, group])}>{collapsed.includes(group) ? <RiArrowRightSLine size={14} /> : <RiArrowDownSLine size={14} />}<span>{group === 'Ungrouped' ? t(group) : group}</span><small className="om-muted">{values.length}</small></Button>}{(!showGroups || !collapsed.includes(group)) && values.map(render)}</section>)}
      {!filtered.length && (
        <EmptyState
          icon="box-3-line"
          titleAs="h3"
          title={t(models.length ? 'No matching models' : 'Choose your models')}
          description={t(models.length ? 'Try another search or clear the filters.' : 'Sync the provider catalogue or add a model by its exact ID.')}
        />
      )}
    </div>
  </>;
}
