import { useRef } from 'react';
import { Button } from 'open-design-ui/button';
import type { HomeSkills } from './HomePromptOptions';
import { SkillIcon } from './SkillIcon';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { ComposerSubmenu } from './ComposerSubmenu';
import { resourceKey } from './ResourcePickerDialog';
import './homeSkillButton.css';

export function HomeSkillButton({ skills, selected, open, onOpenChange }: {
  skills: HomeSkills;
  selected: SuperAgentResourceAttachment[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { showLibrary } = skills;
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <ComposerSubmenu
      kind="skills"
      label={t('Skills & Workflows')}
      trigger={(
        <Button ref={trigger} type="button" variant="plain" className="om-sa-skill-btn" disabled={skills.disabled}>
          <SkillIcon />
          <span>{t('Skill')}</span>
        </Button>
      )}
      open={open}
      onOpenChange={onOpenChange}
      showScenes
      selectedKeys={new Set(selected.map(resourceKey))}
      onSelect={skills.onSelect}
      onShowAllSkills={showLibrary ? () => {
        if (trigger.current) showLibrary(trigger.current);
      } : undefined}
    />
  );
}
