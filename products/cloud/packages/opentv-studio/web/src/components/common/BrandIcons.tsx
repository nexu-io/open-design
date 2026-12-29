import { useState } from 'react';
import RiCloudLine from 'open-design-ui/icons/cloud-line';
import RiCodeSSlashLine from 'open-design-ui/icons/code-s-slash-line';
import RiPlugLine from 'open-design-ui/icons/plug-line';
import RiServerLine from 'open-design-ui/icons/server-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiTerminalBoxLine from 'open-design-ui/icons/terminal-box-line';
import { cn } from 'open-design-ui/cn';
import {
  BRAND_ICON_SPECS,
  resolveAgentBrandId,
  resolveMcpClientBrandId,
  resolveModelBrandId,
  resolveProviderBrandId,
  type BrandFallbackSymbol,
} from '@shared/brand-icons';
import { isLocalCodingAgentModel } from '@shared/local-agent-models';
import type { LocalAgentInfo, ProviderConfig } from '@shared/types';
import { OpenTvMark } from './OpenTvMark';

const BRAND_ARTWORK = import.meta.glob<string>('../../assets/brands/**/*.svg', {
  eager: true,
  import: 'default',
  query: '?url&no-inline',
});

export type BrandAvatarSize = 'xs' | 'sm' | 'md' | 'lg';
export type BrandFallbackKind = 'provider' | 'agent' | 'mcp' | 'model';

const FALLBACK_ICON_SIZE: Record<BrandAvatarSize, number> = {
  xs: 11,
  sm: 13,
  md: 15,
  lg: 20,
};

const OPENTV_MARK_SIZE: Record<BrandAvatarSize, number> = {
  xs: 11,
  sm: 14,
  md: 16,
  lg: 22,
};

function renderFallbackIcon(
  symbol: BrandFallbackSymbol | undefined,
  fallbackKind: BrandFallbackKind,
  size: BrandAvatarSize,
) {
  if (symbol === 'opentv') {
    return <OpenTvMark size={OPENTV_MARK_SIZE[size]} />;
  }
  const px = FALLBACK_ICON_SIZE[size];
  switch (symbol) {
    case 'terminal':
      return <RiTerminalBoxLine size={px} aria-hidden="true" />;
    case 'code':
      return <RiCodeSSlashLine size={px} aria-hidden="true" />;
    case 'plug':
      return <RiPlugLine size={px} aria-hidden="true" />;
    case 'sparkles':
      return <RiSparkling2Line size={px} aria-hidden="true" />;
    case 'cloud':
      return <RiCloudLine size={px} aria-hidden="true" />;
    case 'server':
      return <RiServerLine size={px} aria-hidden="true" />;
    default:
      if (fallbackKind === 'agent') return <RiTerminalBoxLine size={px} aria-hidden="true" />;
      if (fallbackKind === 'mcp') return <RiPlugLine size={px} aria-hidden="true" />;
      if (fallbackKind === 'model') return <RiSparkling2Line size={px} aria-hidden="true" />;
      return <RiServerLine size={px} aria-hidden="true" />;
  }
}

export interface BrandAvatarProps {
  brandId?: string;
  size?: BrandAvatarSize;
  fallbackKind?: BrandFallbackKind;
  preferMark?: boolean;
  className?: string;
}

export function BrandAvatar({
  brandId,
  size = 'sm',
  fallbackKind = 'provider',
  preferMark = false,
  className,
}: BrandAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const spec = brandId ? BRAND_ICON_SPECS[brandId] : undefined;
  const markFile = preferMark ? spec?.markFile : undefined;
  const relFile = markFile ?? spec?.file;
  const src = relFile ? BRAND_ARTWORK[`../../assets/brands/${relFile}`] : undefined;
  const hasImage = Boolean(src && failedSrc !== src);
  const isOpenTv = brandId === 'opentv';
  const hasBrandTile = hasImage || isOpenTv;

  return (
    <span
      className={cn('otv-brand-avatar', className)}
      data-size={size}
      data-brand={hasBrandTile ? (isOpenTv ? 'opentv' : 'true') : undefined}
      data-mark={preferMark ? 'true' : undefined}
      data-monochrome={(preferMark && spec?.monochrome) ? 'true' : undefined}
      aria-hidden="true"
    >
      {hasImage && src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          data-padded={Boolean(markFile || spec?.padded) ? 'true' : undefined}
          onError={() => setFailedSrc(src)}
        />
      ) : (
        renderFallbackIcon(spec?.symbol, fallbackKind, size)
      )}
    </span>
  );
}

export function ProviderAvatar({
  provider,
  providerId,
  size = 'sm',
  preferMark,
  className,
}: {
  provider?: Pick<ProviderConfig, 'id' | 'kind'> | null;
  providerId?: string;
  size?: BrandAvatarSize;
  preferMark?: boolean;
  className?: string;
}) {
  const brandId = resolveProviderBrandId(provider ?? providerId);
  return (
    <BrandAvatar
      brandId={brandId}
      size={size}
      fallbackKind="provider"
      preferMark={preferMark}
      className={className}
    />
  );
}

export function AgentAvatar({
  agent,
  agentId,
  size = 'sm',
  preferMark,
  className,
}: {
  agent?: Pick<LocalAgentInfo, 'id' | 'icon' | 'isCustom'> | null;
  agentId?: string;
  size?: BrandAvatarSize;
  preferMark?: boolean;
  className?: string;
}) {
  const brandId = resolveAgentBrandId(agent ?? agentId);
  return (
    <BrandAvatar
      brandId={brandId}
      size={size}
      fallbackKind="agent"
      preferMark={preferMark}
      className={className}
    />
  );
}

export function McpClientAvatar({
  clientId,
  hostId,
  size = 'sm',
  preferMark,
  className,
}: {
  clientId?: string | null;
  hostId?: string | null;
  size?: BrandAvatarSize;
  preferMark?: boolean;
  className?: string;
}) {
  const brandId = resolveMcpClientBrandId(clientId, hostId);
  return (
    <BrandAvatar
      brandId={brandId}
      size={size}
      fallbackKind="mcp"
      preferMark={preferMark}
      className={className}
    />
  );
}

export function ModelAvatar({
  modelId,
  providerId,
  fallbackBrand,
  size = 'sm',
  preferMark,
  className,
}: {
  modelId: string;
  providerId?: string;
  fallbackBrand?: string;
  size?: BrandAvatarSize;
  preferMark?: boolean;
  className?: string;
}) {
  const isLocalAgent = isLocalCodingAgentModel(modelId, providerId);
  const resolvedFallback = fallbackBrand ?? resolveProviderBrandId(providerId);
  const brandId = resolveModelBrandId(modelId, resolvedFallback);
  return (
    <BrandAvatar
      brandId={brandId}
      size={size}
      fallbackKind={isLocalAgent ? 'agent' : 'model'}
      preferMark={preferMark}
      className={className}
    />
  );
}
