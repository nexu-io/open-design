import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import { RiCloseLine } from 'open-design-ui/icons';

export function ComposerAttachmentChip({
  className = '',
  icon,
  title,
  removeLabel,
  onRemove,
  onPreview,
}: {
  className?: string;
  icon: string;
  title: string;
  removeLabel: string;
  onRemove: () => void;
  onPreview?: () => void;
}) {
  const content = (
    <>
      <RemixIcon name={icon} size={13} />
      <span>{title}</span>
    </>
  );
  return (
    <span className={`om-sa-attachment-chip ${className}`.trim()}>
      {onPreview ? (
        <Button variant="plain" type="button" className="om-sa-chip-main" onClick={onPreview}>
          {content}
        </Button>
      ) : (
        <span className="om-sa-chip-main">{content}</span>
      )}
      <Button
        variant="plain"
        className="om-sa-chip-remove"
        aria-label={removeLabel}
        onClick={onRemove}
      >
        <RiCloseLine size={12} />
      </Button>
    </span>
  );
}
