import { Button } from 'open-design-ui/button';
import { Menu, MenuItem } from '../components/ui/Menu';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { RiAddLine, RiFolderOpenLine, RiLoader4Line, RiUpload2Line } from 'open-design-ui/icons';
import { useState } from 'react';
import './motionMediaPicker.css';

// Keep the click point attached to the button when the composer scrolls.
function pointerAnchor(event: Event, trigger?: Element) {
  if (!trigger || !(event instanceof MouseEvent) || !event.detail) return undefined;
  const rect = trigger.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  return {
    contextElement: trigger,
    getBoundingClientRect() {
      const { left, top } = trigger.getBoundingClientRect();
      return new DOMRect(left + x, top + y, 0, 0);
    },
  };
}

export function MotionMediaUpload({ upload, hasItems, disabled, uploading, onUpload, onLibrary, onOpen }: {
  upload?: { label: string; icon: string } | null;
  hasItems?: boolean;
  disabled: boolean;
  uploading: boolean;
  onUpload: () => void;
  onLibrary: () => void;
  onOpen?: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const [menuAnchor, setMenuAnchor] = useState<ReturnType<typeof pointerAnchor>>();
  return (
    <Menu
      modal={false}
      aria-label={t('Upload media')}
      className="om-menu-panel min-w-48"
      anchor={menuAnchor}
      sideOffset={menuAnchor ? 0 : undefined}
      onOpenChange={(next, { event, trigger }) => {
        onOpen?.(next);
        if (next) setMenuAnchor(pointerAnchor(event, trigger));
      }}
      trigger={upload && !hasItems ? (
        <Button type="button" variant="plain" className="om-sa-motion-media-add om-sa-motion-media-labeled"
          disabled={disabled} aria-busy={uploading || undefined}>
          <RemixIcon className={uploading ? "animate-spin motion-reduce:animate-none" : undefined} name={uploading ? 'loader-4-line' : upload.icon} size={21} />
          <span>{upload.label}</span>
        </Button>
      ) : (
        <Button type="button" variant="plain" className="om-sa-motion-media-add"
          aria-label={t('Upload media')} disabled={disabled} aria-busy={uploading || undefined}
          icon={uploading ? <RiLoader4Line className={uploading ? "animate-spin motion-reduce:animate-none" : undefined} size={hasItems ? 19 : 22} /> : <RiAddLine className={uploading ? "animate-spin motion-reduce:animate-none" : undefined} size={hasItems ? 19 : 22} />} />
      )}
    >
      <MenuItem icon={<RiUpload2Line size={16} />} onClick={onUpload}>
        {t('Upload files')}
      </MenuItem>
      <MenuItem icon={<RiFolderOpenLine size={16} />} onClick={onLibrary}>
        {t('Add from asset library')}
      </MenuItem>
    </Menu>
  );
}
