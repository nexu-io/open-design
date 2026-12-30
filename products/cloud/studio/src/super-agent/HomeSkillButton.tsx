import { Button } from 'open-design-ui/button';
import { SkillIcon } from './SkillIcon';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { ComposerSubmenu } from './ComposerSubmenu';
import { resourceKey } from './ResourcePickerDialog';
import './homeSkillButton.css';

export function HomeSkillButton({ disabled, selected, open, onOpenChange, onSelect }: {
  disabled: boolean;
  selected: SuperAgentResourceAttachment[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (item: SuperAgentResourceAttachment) => void;
}) {
  const { t } = useI18n();
  return (
    <ComposerSubmenu
      kind="skills"
      label={t('Skills & Workflows')}
      trigger={(
        <Button type="button" variant="plain" className="om-sa-skill-btn" disabled={disabled}>
          <SkillIcon />
          <span>{t('Skill')}</span>
        </Button>
      )}
      open={open}
      onOpenChange={onOpenChange}
      showScenes
      selectedKeys={new Set(selected.map(resourceKey))}
      onSelect={onSelect}
    />
  );
}
