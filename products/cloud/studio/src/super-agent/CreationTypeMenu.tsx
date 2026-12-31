import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Menu, MenuGroup, MenuItem } from '../components/ui/Menu';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { RiArrowDownSLine, RiCheckLine } from 'open-design-ui/icons';

const creationTypes = {
  agent: { icon: null, label: 'Agent mode' },
  image: { icon: 'image-line', label: 'Image generation' },
  video: { icon: 'film-line', label: 'Video generation' },
  music: { icon: 'voiceprint-line', label: 'Audio generation' },
};
export type CreationType = keyof typeof creationTypes;

function CreationTypeIcon({ type }: { type: CreationType }) {
  if (type !== 'agent') return <RemixIcon name={creationTypes[type].icon} size={16} />;
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M14.4 3.9A8.4 8.4 0 1 0 20.1 10" />
        <path d="M4.4 11.2C1.8 14 1 16.3 2 17.4c1.6 1.8 8.9-1.1 15.2-7.5" />
      </g>
      <path fill="currentColor" d="M19 1c.6 3.1 1.4 4 4.5 4.6C20.4 6.2 19.6 7 19 10c-.6-3-1.5-3.8-4.5-4.4C17.5 5 18.4 4.1 19 1Z" />
    </svg>
  );
}

export function CreationTypeMenu({ value, onChange }: {
  value: CreationType;
  onChange: (value: CreationType) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const current = creationTypes[value];
  return (
    <Menu modal={false} open={open} onOpenChange={setOpen} align="start" side="bottom" aria-label={t('Creation type')} className="om-creation-mode-menu"
      trigger={<Button variant="plain" type="button" className="om-creation-mode-trigger">
        <CreationTypeIcon type={value} />
        {t(current.label)}
        <RiArrowDownSLine size={14} />
      </Button>}>
      <MenuGroup>
        {(Object.keys(creationTypes) as CreationType[]).map(id => (
          <MenuItem key={id} data-creation-option={id} data-selected={id === value || undefined}
            icon={<CreationTypeIcon type={id} />}
            onClick={() => {
              setOpen(false);
              onChange(id);
            }}>
            <span className="om-creation-mode-choice">{t(creationTypes[id].label)}{id === value && <RiCheckLine size={17} />}</span>
          </MenuItem>
        ))}
      </MenuGroup>
    </Menu>
  );
}
