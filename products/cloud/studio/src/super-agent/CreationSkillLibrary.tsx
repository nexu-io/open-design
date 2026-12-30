import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { RiCloseLine, RiSearchLine } from 'open-design-ui/icons';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { CategoryStrip } from '../motion/CategoryStrip';
import { stageFilterBar } from '../utils/stageFilterBar';
import { Skeleton } from '../components/ui/Skeleton';
import { useI18n } from '../i18n/I18n';
import { ResourceThumbnail, resourceDisplaySubtitle, resourceDisplayTitle, resourceKey } from './ResourcePickerDialog';
import { skillDisplay, skillScenes, skillsForScene } from './skillDisplay';
import { useComposerResources } from './useComposerResources';
import './creationSkillLibrary.css';

export function CreationSkillLibrary({ selectedId, onClose, onSelect }: {
  selectedId?: string;
  onClose: () => void;
  onSelect: (item: SuperAgentResourceAttachment) => void;
}) {
  const { locale, t } = useI18n();
  const [scene, setScene] = useState(-1);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchButton = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState('');
  const { result, retry } = useComposerResources('skills', true, locale, '', true);
  const scroll = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeButton.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [scene, query]);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const filters = [
    { id: -1, label: t('All') },
    { id: -2, label: t('Design skills') },
    { id: -3, label: 'Motion' },
    ...(result?.items.some(item => item.kind === 'workflow') ? [{ id: -4, label: t('Workflows') }] : []),
    ...skillScenes.map((option, id) => ({ id, label: t(option.label) })),
  ];
  const cards = skillsForScene(result?.items ?? [], scene).map(item => {
    const display = skillDisplay(item, locale);
    const title = resourceDisplayTitle(display, t);
    const subtitle = resourceDisplaySubtitle(display, t);
    const text = [title, subtitle, item.id, item.title, item.subtitle, item.kind, ...(item.tags ?? [])].join(' ').toLowerCase();
    return { item, title, subtitle, text };
  }).filter(card => terms.every(term => card.text.includes(term)));

  return (
    <section className="om-creation-skills" ref={scroll} aria-label={t('Skill library')} onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !event.defaultPrevented) {
        event.stopPropagation();
        if (searchOpen) {
          event.preventDefault();
          setQuery('');
          setSearchOpen(false);
          requestAnimationFrame(() => searchButton.current?.focus());
          return;
        }
        onClose();
      }
    }}>
      <header ref={stageFilterBar} data-stage-always-pinned="">
        <CategoryStrip label={t('Skill library')} selection={String(scene)} neutral>
          {filters.map(({ label, id }) => (
            <Button key={id} variant="plain" type="button" aria-pressed={scene === id}
              onClick={() => setScene(id)}>{label}</Button>
          ))}
        </CategoryStrip>
        {searchOpen ? (
          <div className="om-creation-search-field">
            <Input autoFocus type="search" value={query} onChange={event => setQuery(event.target.value)}
              onBlur={() => { if (!query.trim()) setSearchOpen(false); }}
              placeholder={t('Search skills and workflows…')} aria-label={t('Search skills and workflows…')}
              prefix={<RiSearchLine size={16} />} />
          </div>
        ) : (
          <Button ref={searchButton} className="om-creation-search" type="button" variant="ghost"
            aria-label={t('Search skills and workflows…')} icon={<RiSearchLine size={18} />}
            onClick={() => setSearchOpen(true)} />
        )}
        <Button ref={closeButton} type="button" variant="ghost" aria-label={t('Close')}
          icon={<RiCloseLine size={18} />} onClick={onClose} />
      </header>
      {result?.failed && <div role="status">{t('Could not load workspace resources')}
        <Button variant="ghost" onClick={retry}>{t('Retry')}</Button>
      </div>}
      {result && !result.failed && !cards.length && <p role="status">{t('No matches')}</p>}
      <div className="om-creation-skills-grid">
        {!result && Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="aspect-video w-full" />)}
        {cards.map(({ item, title, subtitle }) => (
          <article key={resourceKey(item)}>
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
