import { isResolutionLockedForComposer, normalizeBareModelId } from '../../../shared/image-resolution-cap';
import './studioProjects.css';
import { RiLockLine } from 'open-design-ui/icons';

export { isResolutionLockedForComposer, normalizeBareModelId };

export function defaultProfileResolution(allowed: string[], preferred: unknown) {
  return typeof preferred === 'string' && allowed.includes(preferred) ? preferred : allowed[0];
}

function lockedTierLabel(fieldKey: string, val: unknown): string | null {
  if (fieldKey !== 'resolution' || typeof val !== 'string') return null;
  if (/^(4k|2160p)$/i.test(val.trim())) return 'Max';
  if (/^(2k|1440p)$/i.test(val.trim())) return 'Pro';
  return null;
}

export function LockedTierBadge({
  fieldKey,
  value,
  iconSize = 12,
}: {
  fieldKey: string;
  value: unknown;
  iconSize?: number;
}) {
  return (
    <span className="om-locked-tier-badge">
      {lockedTierLabel(fieldKey, value)}
      <RiLockLine size={iconSize} />
    </span>
  );
}
