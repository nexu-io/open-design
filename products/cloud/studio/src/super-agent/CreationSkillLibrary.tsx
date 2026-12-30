import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { RiCloseLine, RiSearchLine } from 'open-design-ui/icons';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { ChipRail } from '../motion/game/ChipRail';
import { Skeleton } from '../components/ui/Skeleton';
import { ensureLocaleNamespaces, translate, useI18n } from '../i18n/I18n';
import { ResourceThumbnail, resourceDisplaySubtitle, resourceDisplayTitle, resourceKey } from './ResourcePickerDialog';
import titles from '../../../shared/design-mention-titles.zh-CN.json';
import {
  availableStudiosForScene,
  skillDisplay,
  skillScenes,
  skillsForScene,
  visibleLibrarySkills,
  type SkillStudioKey,
} from './skillDisplay';
import { ShowcaseTabGlide } from './ShowcaseTabGlide';
import { useShowcaseTabGlide } from '../components/useShowcaseTabGlide';
import { useComposerResources } from './useComposerResources';
import './creationSkillLibrary.css';

export function CreationSkillLibrary({ selectedId, onClose, onSelect, onDetail }: {
  selectedId?: string;
  onDetail: (item: SuperAgentResourceAttachment, card: HTMLButtonElement) => void;
  onClose: () => void;
  onSelect: (item: SuperAgentResourceAttachment) => void;
}) {
  const { locale, t } = useI18n();
  const [scene, setScene] = useState(-1);
  const [studio, setStudio] = useState<SkillStudioKey>('all');
  const [query, setQuery] = useState('');
  const searchChinese = !locale.startsWith('zh') && /\p{Script=Han}/u.test(query);
  const [chineseReady, setChineseReady] = useState(false);
  useEffect(() => {
    if (!searchChinese || chineseReady) return;
    void ensureLocaleNamespaces('zh-CN', ['skills'])
      .then(() => setChineseReady(true))
      .catch(() => {
        // fail-open: Chinese search still matches loaded titles and skillAliases if the zh-CN chunk fails
      });
  }, [searchChinese, chineseReady]);
  const { result, retry } = useComposerResources('skills', true, locale, '', true);
  const scroll = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeButton.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [scene, studio, query]);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const skillAliases = titles.skillAliases as Record<string, string[] | undefined>;
  const visibleItems = visibleLibrarySkills(result?.items ?? []);
  const filters = [
    { id: -1, label: t('All') },
    ...skillScenes.map((option, id) => ({ id, label: t(option.label) })),
    ...(visibleItems.some(item => item.kind === 'workflow') ? [{ id: -4, label: t('Workflows') }] : []),
  ];
  const studios = availableStudiosForScene(result?.items ?? [], scene);
  const activeStudio: SkillStudioKey = studio === 'all' || studios.some(item => item.key === studio) ? studio : 'all';
  const { trackRef, pill } = useShowcaseTabGlide(String(scene), 'creation-skills', filters.map(f => f.label).join('|'));
  const cards = skillsForScene(result?.items ?? [], scene, activeStudio).map(item => {
    const display = skillDisplay(item, locale);
    const title = resourceDisplayTitle(display, t);
    const subtitle = resourceDisplaySubtitle(display, t);
    const aliases = item.kind === 'design-skill' && Object.hasOwn(skillAliases, item.id)
      ? (skillAliases[item.id] ?? [])
      : [];
    const chineseTitle = searchChinese && chineseReady ? translate('zh-CN', skillDisplay(item, 'zh-CN').title) : undefined;
    const legacyChineseTitle = (locale.startsWith('zh') || (searchChinese && chineseReady)) ? translate('zh-CN', item.title) : undefined;
    const text = [title, subtitle, chineseTitle, legacyChineseTitle, item.id, item.title, item.subtitle, item.kind, ...(item.tags ?? []), ...aliases].join(' ').toLowerCase();
    return { item, title, subtitle, text };
  }).filter(card => terms.every(term => card.text.includes(term)));

  return (
    <section className="om-creation-skills" ref={scroll} aria-label={t('Skill library')} onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !event.defaultPrevented) {
        event.stopPropagation();
        onClose();
      }
    }}>
      <header>
        <ChipRail className="om-sa-showcase-tabs om-creation-skills-scenes" role="group" aria-label={t('Skill library')}
          trackRef={trackRef} data-glide-ready={pill ? 'true' : undefined}>
          <ShowcaseTabGlide pill={pill} />
          {filters.map(({ label, id }) => (
            <Button key={id} className="om-sa-showcase-tab" data-active={scene === id || undefined} variant="plain" type="button" aria-pressed={scene === id}
              onClick={() => { setScene(id); setStudio('all'); }}>{label}</Button>
          ))}
        </ChipRail>
        <Input type="search" value={query} onChange={event => setQuery(event.target.value)}
          placeholder={t('Search skills and workflows…')} aria-label={t('Search skills and workflows…')}
          prefix={<RiSearchLine size={16} />} />
        <Button ref={closeButton} type="button" variant="ghost" aria-label={t('Close')}
          icon={<RiCloseLine size={18} />} onClick={onClose} />
        {studios.length > 1 && (
          <div className="om-creation-skills-studios" role="group" aria-label={t('Filter by studio')}>
            <Button variant="plain" type="button" aria-pressed={activeStudio === 'all'}
              onClick={() => setStudio('all')}>{t('All')}</Button>
            {studios.map(option => (
              <Button key={option.key} variant="plain" type="button" aria-pressed={activeStudio === option.key}
                onClick={() => setStudio(option.key)}>{t(option.label)}</Button>
            ))}
          </div>
        )}
      </header>
      {result?.failed && <div role="status">{t('Could not load workspace resources')}
        <Button variant="ghost" onClick={retry}>{t('Retry')}</Button>
      </div>}
      {result && !result.failed && !cards.length && <p role="status">{t('No matches')}</p>}
      <div className="om-creation-skills-grid">
        {!result && Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="aspect-video w-full" />)}
        {cards.map(({ item, title, subtitle }) => (
          <article key={resourceKey(item)}>
            <Button variant="plain" type="button" className="om-skill-open" aria-label={title} onClick={event => onDetail(item, event.currentTarget)} />
            <div className="om-creation-skill-art" aria-hidden="true"><ResourceThumbnail item={item} iconSize={40} /></div>
            <div className="om-creation-skill-info">
              <h2>{title}</h2>
              <Button type="button" size="sm" variant="ghost" aria-label={t('Use') + ' ' + title}
                onClick={() => onSelect(item)}>{selectedId === item.id ? t('Selected') : t('Use')}</Button>
              {subtitle && <p title={subtitle}>{subtitle}</p>}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
