import { stageFilterBar } from '../utils/stageFilterBar';
import type { ReactNode, Ref } from 'react';
import { Button } from 'open-design-ui/button';
import { CategoryStrip } from './CategoryStrip';
import { useI18n } from '../i18n/I18n';
import { RiArrowRightLine } from 'open-design-ui/icons';

export function ExploreShelf<T extends string>({ title, categoriesLabel, categories, selected, onCategory, action, onOpen, renderCategory, filters, extraAction, plainCategoryArrows, animateSelection, sectionRef, pinFilters, children }: {
  title: string; categoriesLabel: string; categories: readonly (readonly [T, string])[]; selected: T;
  renderCategory?: (id: T) => ReactNode; onCategory: (id: T) => void; action?: string; onOpen?: (trigger: HTMLButtonElement) => void;
  pinFilters?: boolean; filters?: ReactNode; extraAction?: ReactNode; plainCategoryArrows?: boolean; animateSelection?: boolean; sectionRef?: Ref<HTMLElement>; children: ReactNode;
}) {
  const { t } = useI18n();
  return <section ref={sectionRef} className="om-explore-shelf" aria-label={t(title)}>
    <header className="om-discovery-heading">
      <h2>{t(title)}</h2>
      {(action && onOpen || extraAction) && <div className="om-control-row">
        {action && onOpen && <Button size="sm" type="button" variant="secondary" className="om-button" onClick={event => onOpen(event.currentTarget)}>{t(action)}<RiArrowRightLine size={16} /></Button>}
        {extraAction}
      </div>}
    </header>
    <div ref={pinFilters ? stageFilterBar : undefined} className="om-shelf-toolbar">
      <CategoryStrip label={categoriesLabel} selection={selected} plainArrows={plainCategoryArrows}>
        {categories.map(([value, name]) => <Button size="sm" key={value} type="button" variant="secondary" className="om-button om-filter-pill" aria-label={t(name)} aria-pressed={selected === value}
          onClick={() => onCategory(value)}>{renderCategory?.(value) ?? t(name)}</Button>)}
      </CategoryStrip>
      {filters}
    </div>
    {animateSelection ? <div key={selected} className="om-route-surface">{children}</div> : children}
  </section>;
}
