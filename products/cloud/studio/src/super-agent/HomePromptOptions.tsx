import { Button } from 'open-design-ui/button';
import './homeSkills.css';
import { useState, type ReactNode } from 'react';
import { designRoutes } from '../../../shared/design-project';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { SwapIcon } from './SwapIcon';
import { skillDisplay } from './skillDisplay';

const recommendations = [
  ['video-hyperframes', 'Video composition'],
  ['ui-animation', 'UI animation', 'New'],
  ['ecommerce-image-workflow', 'Product images', 'Hot'],
  ['card-xiaohongshu', 'Social posts'],
  ['brandkit', 'Brand kit'],
  ['frontend-design', 'Interface design'],
] as const;

export type HomeSkills = {
  selectedId?: string;
  onSelect: (item: SuperAgentResourceAttachment) => void;
  onMore: () => void;
  disabled: boolean;
};

export function HomePromptOptions({ children, skills }: { children: ReactNode; skills: HomeSkills }) {
  const { locale, t } = useI18n();
  const [illustrated, setIllustrated] = useState(false);
  const toggle = illustrated ? t('Show recommended skills') : t('Show example prompts');

  return (
    <div className="om-home-options" data-composer-source>
      <Button variant="plain" type="button" className="om-home-task-toggle" title={toggle} aria-label={toggle}
        onClick={() => setIllustrated(value => !value)}>
        <SwapIcon />
      </Button>
      {illustrated ? children : (
        <div className="om-home-skills" role="group" aria-label={t('Recommended skills')}>
          {recommendations.map(([id, title, badge]) => {
            const item = { id, title, kind: 'design-skill' as const, previewUrl: designRoutes.catalogSkillCover(id) };
            return (
              <Button variant="plain" type="button" key={id} disabled={skills.disabled} aria-pressed={skills.selectedId === id}
                onClick={() => skills.onSelect(item)}>
                <span aria-hidden="true">/</span>{skillDisplay(item, locale).title}
                {badge && <span data-badge={badge}>{badge}</span>}
              </Button>
            );
          })}
          <Button variant="plain" type="button" disabled={skills.disabled} onClick={skills.onMore} aria-haspopup="dialog">
            {t('More skills')} <RemixIcon name="arrow-right-s-line" size={15} />
          </Button>
        </div>
      )}
    </div>
  );
}
