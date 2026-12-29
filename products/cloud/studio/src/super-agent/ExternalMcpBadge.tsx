import { describeExternalMcpOrigin, type ExternalMcpOrigin } from '../../../shared/external-mcp-origin';
import { ProviderAvatar } from '../motion/settingsPrimitives';
import { RiPlugLine } from 'open-design-ui/icons';

export function ExternalMcpBadge({
  origin,
  size = 'sm',
  title,
}: {
  origin?: ExternalMcpOrigin | null;
  size?: 'xs' | 'sm' | 'md';
  title?: string;
}) {
  const { brandId, label } = describeExternalMcpOrigin(origin);
  const iconSize = size === 'md' ? 16 : size === 'xs' ? 11 : 13;

  return (
    <span
      className="om-sa-external-origin-mark"
      data-size={size}
      data-brand={brandId ?? 'mcp'}
      title={title}
      aria-hidden="true"
    >
      {brandId ? (
        <ProviderAvatar name={label} provider={{ id: brandId, custom: false }} preferMark />
      ) : (
        <RiPlugLine size={iconSize} />
      )}
    </span>
  );
}
