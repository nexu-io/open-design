import { Button } from 'open-design-ui/button';
import type { ReactNode } from 'react';
import { RemixIcon } from '../icons/RemixIcons';

export function ComposerAttachmentChip({
  className = '',
  icon,
  thumbnail,
  title,
  removeLabel,
  onRemove,
  onPreview,
}: {
  className?: string;
  icon: string;
  thumbnail?: ReactNode;
  title: string;
  removeLabel: string;
  onRemove: () => void;
  onPreview?: () => void;
}) {
  const content = (
    <>
      {thumbnail ?? <RemixIcon name={icon} size={13} />}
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
        <RemixIcon name="close-line" size={12} />
      </Button>
    </span>
  );
}
