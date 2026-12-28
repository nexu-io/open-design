import { Modal } from "open-design-ui/modal";
import { Button } from "open-design-ui/button";
import { Tooltip } from "../components/ui/Tooltip";
import { useEffect, useState, type ReactNode } from 'react';
import { designSystemAsset, providerIcons, modelBrandId } from '../../../packages/design-system/index.js';
import type { ProviderConnection } from '../../../shared/provider-directory';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import { Skeleton } from '../components/ui/Skeleton';
import { RiErrorWarningLine } from "open-design-ui/icons";

// Version media-model artwork with the Studio bundle, including on already-running editor servers.
const modelArtwork = import.meta.glob<string>([
  '../../../packages/design-system/providers/models/*.svg',
  '../../../packages/design-system/providers/*-mark.svg',
], {
  eager: true, import: 'default', query: '?url&no-inline',
});

export function SettingsLoading() {
  const { t } = useI18n();
  return <div className="om-settings-loading" role="status" aria-label={t('Loading settings…')}><Skeleton style={{ width: '40%', height: 28 }} /><Skeleton style={{ width: '100%', height: 120 }} /><Skeleton style={{ width: '100%', height: 180 }} /></div>;
}
export function SettingsError({ retry }: { retry: () => void }) {
  const { t } = useI18n();
  return <div className="om-empty" role="alert"><RiErrorWarningLine size={28} /><h2 className="om-subtitle">{t('Could not load settings')}</h2><p className="om-muted">{t('Check your connection and try again.')}</p><Button size="sm" variant="ghost" className="om-button h-auto" onClick={retry}>{t('Retry')}</Button></div>;
}
export function SettingsDialog({ title, headerContent, onClose, children, returnFocus, className = '' }: { title: string; headerContent?: ReactNode; onClose: () => void; children: ReactNode; returnFocus?: HTMLElement | null; className?: string }) {
  const { t } = useI18n();
  useEffect(() => () => {
    if (!returnFocus) return;
    window.requestAnimationFrame(() => {
      if (returnFocus.isConnected) returnFocus.focus();
    });
  }, [returnFocus]);
  return (
    <Modal
      open
      size="lg"
      className={`translate-none om-dialog om-settings-dialog ${className}`.trim()}
      title={headerContent ? <span className="sr-only">{title}</span> : title}
      labels={{ close: t('Close') }}
      footer={null}
      onOpenChange={open => { if (!open) onClose(); }}
    >
      <div className="contents" onKeyDown={event => { if (event.key !== 'Escape') event.stopPropagation(); }}>
        {headerContent && <header className="om-settings-row om-settings-dialog-header">{headerContent}</header>}
        {children}
      </div>
    </Modal>
  );
}
export function Toggle({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return <Tooltip label={label} wrap><button type="button" className="om-switch" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} /></Tooltip>;
}
type ProviderAvatarProps = {
  name: string;
  provider?: Pick<ProviderConnection, 'id' | 'custom'>;
  preferMark?: boolean;
};

type ProviderArtwork = {
  file?: string;
  markFile?: string;
  monochrome?: boolean;
  padded?: boolean;
  symbol?: string;
};

export function ProviderAvatar({ name, provider, preferMark }: ProviderAvatarProps) {
  const [failed, setFailed] = useState<string>();
  const icon = provider && !provider.custom ? (providerIcons as Record<string, ProviderArtwork>)[provider.id] : undefined;
  const markFile = preferMark ? icon?.markFile : undefined;
  const file = markFile ?? icon?.file;
  const src = file ? modelArtwork[`../../../packages/design-system/${file}`] ?? designSystemAsset(file) : undefined;
  const hasArtwork = Boolean(src && failed !== src);
  return <span
    className="om-avatar om-provider-avatar"
    data-provider={provider?.custom ? undefined : provider?.id}
    data-brand={hasArtwork}
    data-mark={preferMark || undefined}
    data-monochrome={(preferMark && icon?.monochrome) || undefined}
    aria-hidden="true"
  >
    {src && failed !== src ? <img src={src} alt="" draggable={false} data-padded={Boolean(markFile || icon?.padded) || undefined} onError={() => setFailed(src)} />
      : icon?.symbol ? <RemixIcon name={icon.symbol} size={preferMark ? 14 : 22} /> : name.slice(0, 2).toUpperCase()}
  </span>;
}

export function ModelAvatar({ name, modelId, provider, preferMark }: ProviderAvatarProps & { modelId: string }) {
  const brandId = modelBrandId(modelId);
  return <ProviderAvatar name={name} provider={typeof brandId === 'string' ? { id: brandId, custom: false } : provider} preferMark={preferMark} />;
}
