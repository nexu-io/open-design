import { Button } from 'open-design-ui/button';
import { useState } from 'react';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { ComposerSubmenu } from './ComposerSubmenu';
import { resourceKey } from './ResourcePickerDialog';
import './homeSkillButton.css';

function SkillIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M16.8 3 10 11.4M7.2 15 3 20.2" />
      <path d="m6.7 15.6-3.6 4.6" strokeWidth="3.2" />
      <path d="M9.5 4.7C6 3.2 3.5 3.1 2.9 4.4c-1 2 2.3 6 7.3 9.1s9.4 4.2 10.4 2.2c.4-.8 0-2-.9-3.3" />
      <path d="M19.5 6v4M17.5 8h4" />
    </svg>
  );
}

export function HomeSkillButton({ disabled, selected, onOpen, onSelect }: {
  disabled: boolean;
  selected: SuperAgentResourceAttachment[];
  onOpen: () => void;
  onSelect: (item: SuperAgentResourceAttachment) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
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
      onOpenChange={next => {
        if (next) onOpen();
        setOpen(next);
      }}
      selectedKeys={new Set(selected.map(resourceKey))}
      onSelect={onSelect}
    />
  );
}
