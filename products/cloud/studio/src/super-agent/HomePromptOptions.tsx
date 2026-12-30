import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CreationSkillsContext } from '../router/CreationSkillsContext';
import { Button } from 'open-design-ui/button';
import './homeSkills.css';
import { designRoutes } from '../../../shared/design-project';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { CreationSkillLibrary } from './CreationSkillLibrary';
import { RemixIcon } from '../icons/RemixIcons';
import { resourceDisplayTitle } from './ResourcePickerDialog';
import { skillDisplay } from './skillDisplay';

const recommendations = [
  ['viral-video-remix', 'Viral video remix', 'Hot'],
  ['first-last-frame-vfx-transition', 'One-take VFX', 'New'],
  ['ecommerce-listing-kit', 'E-commerce listing', 'Hot'],
  ['product-ad-ugc-video', 'Product ad video'],
  ['remove-ai-slop-realism', 'Remove AI look'],
] as const;

export type HomeSkills = ReturnType<typeof useHomeSkills>;

export function useHomeSkills({ scope, selectedId, disabled, onSelect, onDetail }: {
  scope: string;
  selectedId?: string;
  disabled: boolean;
  onSelect: (item: SuperAgentResourceAttachment) => void;
  onDetail: (item: SuperAgentResourceAttachment, back: () => void) => void;
}) {
  const openCreationSkills = useContext(CreationSkillsContext);
  // The library lives above the editor. A history change must also retire
  // the old thread's card callbacks, even if the shell stays mounted.
  const dismissLibrary = useRef<void | (() => void)>(undefined);
  useLayoutEffect(() => () => {
    dismissLibrary.current?.();
    dismissLibrary.current = undefined;
  }, [scope]);
  const [pending, setPending] = useState<{ item: SuperAgentResourceAttachment; back?: () => void } | null>(null);
  // Apply the selection after the library changes visibility, using the current composer callbacks.
  useEffect(() => {
    if (!pending) return;
    setPending(null);
    if (pending.back) onDetail(pending.item, pending.back);
    else onSelect(pending.item);
  }, [pending, onDetail, onSelect]);
  function showLibrary(trigger: HTMLElement) {
    dismissLibrary.current = openCreationSkills?.({
      trigger,
      render: (close, setDetailOpen) => (
        <CreationSkillLibrary selectedId={selectedId} onClose={close}
          onDetail={(item, card) => {
            setPending({ item, back: () => {
              setDetailOpen(false);
              requestAnimationFrame(() => card.focus({ preventScroll: true }));
            } });
            setDetailOpen(true);
          }}
          onSelect={item => {
            setPending({ item });
            close();
          }} />
      ),
    });
  }
  return { selectedId, disabled, onSelect, showLibrary: openCreationSkills ? showLibrary : undefined };
}

export function HomePromptOptions({ skills }: { skills: HomeSkills }) {
  const { locale, t } = useI18n();
  return (
    <div className="om-home-options" data-composer-source>
      <div className="om-home-skills" role="group" aria-label={t('Recommended skills')}>
        {recommendations.map(([id, title, badge]) => {
          const item = { id, title, kind: 'design-skill' as const, previewUrl: designRoutes.catalogSkillCover(id) };
          return (
            <Button variant="plain" type="button" key={id} disabled={skills.disabled} aria-pressed={skills.selectedId === id}
              onClick={() => skills.onSelect(item)}>
              <span aria-hidden="true">/</span>{resourceDisplayTitle(skillDisplay(item, locale), t)}
              {badge && <span data-badge={badge}>{badge}</span>}
            </Button>
          );
        })}
        <Button variant="plain" type="button" disabled={skills.disabled} onClick={event => skills.showLibrary?.(event.currentTarget)}>
          {t('More skills')} <RemixIcon name="arrow-right-s-line" size={15} />
        </Button>
      </div>
    </div>
  );
}
