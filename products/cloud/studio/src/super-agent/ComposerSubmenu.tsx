import { skillDisplay, skillScenes, skillsForScene } from './skillDisplay';
import { SkillIcon } from './SkillIcon';
import { RemixIcon } from '../icons/RemixIcons';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useEffect, useId, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { Popover } from '../components/ui/Popover';
import { Skeleton } from '../components/ui/Skeleton';
import { ensureLocaleLoaded, translate, useI18n } from '../i18n/I18n';
import {
  ResourceThumbnail,
  resourceDisplaySubtitle,
  resourceDisplayTitle,
  resourceKey,
  resourceKindLabel,
} from './ResourcePickerDialog';
import { useComposerResources, type ComposerSubmenuKind } from './useComposerResources';
import { RiCheckLine, RiCloseLine, RiFolderLine, RiSearchLine } from 'open-design-ui/icons';

export function ComposerSubmenu({
  trigger, kind, label, showScenes = false, open, onOpenChange, parentList, selectedKeys, onSelect, onShowAllSkills,
}: {
  showScenes?: boolean;
  onShowAllSkills?: () => void;
  trigger: ReactElement;
  kind: ComposerSubmenuKind;
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parentList?: RefObject<HTMLDivElement | null>;
  selectedKeys: Set<string>;
  onSelect: (item: SuperAgentResourceAttachment) => void;
}) {
  const { t, locale } = useI18n();
  const isProject = kind === 'projects';
  const isLibrary = kind === 'asset' || kind === 'brand-kit';
  const [scene, setScene] = useState(0);
  const sceneFocus = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const { result, retry, loadMore } = useComposerResources(kind, open, locale, query, showScenes);
  const [cursor, setCursor] = useState(0);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const placeholder = {
    projects: t('Search projects…'),
    skills: t('Search skills and workflows…'),
    templates: t('Search templates…'),
    asset: t('Search assets…'),
    'brand-kit': t('Search brand kits…'),
  }[kind];
  const emptyLabel = query.trim() ? (isProject ? t('No matching projects') : t('No matches'))
    : isProject ? t('No projects to reference yet.')
    : kind === 'asset' ? t('No assets found')
    : kind === 'brand-kit' ? t('No Brand Kits found')
    : t('No matches');
  const matchChineseTitles = kind === 'skills' && /\p{Script=Han}/u.test(query);
  const [chineseReady, setChineseReady] = useState(false);
  useEffect(() => {
    if (matchChineseTitles && !chineseReady) {
      void ensureLocaleLoaded('zh-CN').then(() => setChineseReady(true)).catch(() => {});
    }
  }, [matchChineseTitles, chineseReady]);
  const items = useMemo(() => {
    if (isLibrary) return result?.items ?? [];
    if (showScenes) return skillsForScene(result?.items ?? [], scene);
    const terms = query.trim().toLowerCase().split(/\s+/);
    return (result?.items ?? []).filter(item => {
      if (isProject && selectedKeys.has(resourceKey(item))) return false;
      if (!query.trim()) return true;
      const text = [
        item.title, item.id, item.subtitle, item.scenario, resourceDisplayTitle(item, t),
        matchChineseTitles && chineseReady ? resourceDisplayTitle(item, title => translate('zh-CN', title)) : '',
        resourceDisplaySubtitle(item, t), ...(item.tags ?? []),
      ].join(' ').toLowerCase();
      return terms.every(term => text.includes(term));
    });
  }, [result, scene, showScenes, selectedKeys, isProject, isLibrary, query, t, matchChineseTitles, chineseReady]);
  const pending = items.find(item => resourceKey(item) === pendingKey);
  const count = items.length;
  const activeId = cursor < count ? `${listId}-${cursor}` : undefined;
  useEffect(() => {
    if (!open) {
      setScene(0);
      setQuery('');
      setCursor(0);
      setPendingKey(null);
    }
  }, [open]);
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  function dismiss() {
    onOpenChange(false);
    parentList?.current?.focus({ preventScroll: true });
  }

  function choose(index: number) {
    const item = items[index];
    if (!item) return;
    if (isProject) setPendingKey(resourceKey(item));
    else {
      onOpenChange(false);
      onSelect(item);
    }
  }

  return (
    <Popover
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      openOnHover={!!parentList}
      modal={false}
      side={parentList ? 'right' : 'bottom'}
      align="start"
      sideOffset={10}
      collisionAvoidance={{ side: !parentList || isLibrary ? 'flip' : 'shift', align: 'shift', fallbackAxisSide: 'none' }}
      aria-label={label}
      initialFocus={showScenes ? sceneFocus : search}
      finalFocus={parentList ? false : undefined}
      className="om-sa-mention-menu"
      renderPanel={(
        <div
          data-source={kind}
          data-skill-scenes={showScenes || undefined}
          data-composer-submenu
          data-has-projects={isProject && result?.items.length ? true : undefined}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Escape' || (parentList && event.key === 'ArrowLeft' && !query)) {
              event.preventDefault();
              dismiss();
            } else if (showScenes && count && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
              event.preventDefault();
              const delta = event.key === 'ArrowDown' ? 1 : -1;
              const index = (event.target as HTMLElement).getAttribute('role') === 'option'
                ? (cursor + delta + count) % count : delta === 1 ? 0 : count - 1;
              setCursor(index);
              document.getElementById(`${listId}-${index}`)?.focus();
            } else if (event.target === search.current && count) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                setCursor((cursor + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                choose(cursor);
              }
            }
          }}
        />
      )}
    >
      {showScenes ? (
        <div className="om-skill-scenes">
          <div>
            <span><SkillIcon /> Skill</span>
            <Button variant="plain" type="button" aria-pressed={onShowAllSkills ? undefined : scene === -1}
              ref={scene === -1 ? sceneFocus : undefined}
              onClick={() => {
                if (onShowAllSkills) {
                  onOpenChange(false);
                  onShowAllSkills();
                } else {
                  setScene(-1);
                  setCursor(-1);
                }
              }}>
              {t('All')} <RemixIcon name="arrow-right-s-line" size={16} />
            </Button>
          </div>
          <div>
            {skillScenes.map((option, index) => (
              <Button variant="plain" key={option.label} type="button" aria-pressed={scene === index}
                ref={scene === index ? sceneFocus : undefined}
                onClick={() => { setScene(index); setCursor(-1); }}>
                {t(option.label)}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <div className="om-sa-mention-menu-head">
          <Input
            ref={search}
            size="default"
            type="text"
            role="searchbox"
            data-panel-search-input
            className="om-sa-mention-search"
            prefix={<RiSearchLine size={14} className="text-text-muted" />}
            suffix={query ? (
              <Button
                variant="ghost"
                size="xxs"
                className="om-sa-mention-search-clear"
                aria-label={t('Clear search')}
                icon={<RiCloseLine size={13} />}
                onClick={() => { setQuery(''); setCursor(0); search.current?.focus(); }}
              />
            ) : undefined}
            value={query}
            placeholder={placeholder}
            aria-label={isProject ? t('Search projects') : placeholder}
            aria-controls={listId}
            aria-activedescendant={activeId}
            onChange={event => { setQuery(event.target.value); setCursor(0); }}
          />
        </div>
      )}
      {result?.failed && (
        <div className="flex items-center justify-between gap-2 px-3 py-1 text-xs" role="status">
          {isProject ? t('Some projects could not be loaded.') : t('Could not load workspace resources')}
          <Button size="sm" type="button" variant="ghost" onClick={retry}>{t('Retry')}</Button>
        </div>
      )}
      <div className="om-sa-mention-list" id={listId} role="listbox" data-menu-panel aria-label={label}
        onScroll={loadMore && (event => {
          const el = event.currentTarget;
          if (el.scrollHeight - el.scrollTop <= el.clientHeight * 2) loadMore();
        })}>
        {!result ? (
          <div className="om-sa-mention-loading"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>
        ) : !items.length && !result.failed ? (
          <div className="om-sa-mention-empty om-muted flex-1 items-center justify-center" role="status">
            {emptyLabel}
          </div>
        ) : items.map((item, index) => {
          const picked = isProject ? pending === item : selectedKeys.has(resourceKey(item));
          const display = showScenes ? skillDisplay(item, locale) : item;
          const title = resourceDisplayTitle(display, t);
          const subtitle = resourceDisplaySubtitle(display, t);
          return (
            <Button
              key={resourceKey(item)}
              id={`${listId}-${index}`}
              variant="plain"
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={picked}
              data-selected={picked || undefined}
              data-active={!showScenes && cursor === index || undefined}
              className="om-sa-mention-row rounded-(--r3)"
              onMouseDown={event => event.preventDefault()}
              onPointerMove={() => setCursor(index)}
              onClick={() => choose(index)}
            >
              <span className="om-sa-mention-row-thumb" data-kind={item.kind} aria-hidden="true">
                {isProject ? <RiFolderLine size={16} /> : (
                  <ResourceThumbnail item={item} iconSize={16} />
                )}
              </span>
              <span className="om-sa-mention-row-main">
                <strong title={title}>{title}</strong>
                {subtitle && <small title={subtitle}>{subtitle}</small>}
              </span>
              {picked ? (
                <span className="om-sa-mention-row-trailing">
                  <RiCheckLine size={14} aria-hidden="true" />
                  {t('Selected')}
                </span>
              ) : !showScenes && !isProject && !isLibrary && <span className="om-sa-mention-row-kind">{t(resourceKindLabel(item.kind))}</span>}
            </Button>
          );
        })}
      </div>
      {isProject && (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 px-3 py-2">
          <Button size="sm" type="button" variant="ghost" onClick={dismiss}>{t('Cancel')}</Button>
          <Button size="sm" type="button" variant="primary" disabled={!pending} onClick={() => {
            if (!pending) return;
            onOpenChange(false);
            onSelect(pending);
          }}>{t('Reference project')}</Button>
        </div>
      )}
    </Popover>
  );
}
