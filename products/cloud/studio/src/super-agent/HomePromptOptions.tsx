import { useContext } from 'react';
import { CreationSkillsContext } from '../router/CreationSkillsContext';
import { Button } from 'open-design-ui/button';
import './homeSkills.css';
import { designRoutes } from '../../../shared/design-project';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { RemixIcon } from '../icons/RemixIcons';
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
  disabled: boolean;
};

export function HomePromptOptions({ skills }: { skills: HomeSkills }) {
  const openCreationSkills = useContext(CreationSkillsContext);
  const chrome = useOptionalWorkspaceChrome();
  const { locale, t } = useI18n();
  return (
    <div className="om-home-options" data-composer-source>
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
        <Button variant="plain" type="button" onClick={event => {
            if (openCreationSkills) openCreationSkills(event.currentTarget);
            else chrome?.openSkills(null, event.currentTarget);
          }}>
          {t('More skills')} <RemixIcon name="arrow-right-s-line" size={15} />
        </Button>
      </div>
    </div>
  );
}
