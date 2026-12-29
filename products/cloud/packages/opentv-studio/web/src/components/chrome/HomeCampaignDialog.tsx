import './home-campaign.css';
import { useEffect, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiArrowRightLine from 'open-design-ui/icons/arrow-right-line';
import { useI18n } from '../../store/useI18n';
import { useElementViewed } from '../../tracking/useElementViewed';
import { trackUiClick } from '../../tracking/tracert';
import { visibleInterval } from '../../utils/visibleInterval';
import { remainingMs, type Placement } from '../../api/homePlacements';
import { productMediaUrl } from '../../api/transport';
import type { Locale } from '../../i18n/locale';

interface Props {
  item: Placement;
  locale: Locale;
  onClose: () => void;
  onPricing: () => void;
}

function digits(value: number) {
  return String(Math.floor(value)).padStart(2, '0');
}

function CampaignClock({ item }: { item: Placement }) {
  const [now, setNow] = useState(Date.now);
  const { countdown } = item;
  useEffect(() => {
    if (countdown) return visibleInterval(() => setNow(Date.now()), countdown.centiseconds ? 32 : 1000);
  }, [countdown]);
  if (!countdown) return null;
  const left = remainingMs(item, now);
  const seconds = countdown.centiseconds ? Math.floor(left / 1000) : Math.ceil(left / 1000);
  return (
    <span className="otv-campaign-clock" role="timer" aria-live="off">
      {countdown.label}
      <span className="otv-campaign-digits">
        <span>{digits(seconds / 3600)}</span>:<span>{digits(seconds % 3600 / 60)}</span>:<span>{digits(seconds % 60)}</span>
        {countdown.centiseconds && <span>.{digits(left % 1000 / 10)}</span>}
      </span>
    </span>
  );
}

export function HomeCampaignBanner({ item, locale, onClose, onPricing }: Props) {
  const t = useI18n();
  return (
    <div className="otv-campaign-banner" lang={locale}>
      <CampaignClock item={item} />
      <span className="otv-campaign-offer">
        {item.offer ? <><b>{item.offer.lead}</b>{item.offer.rest}</> : item.label}
      </span>
      <Button variant="plain" className="otv-campaign-link" onClick={onPricing}>{item.cta}</Button>
      <Button variant="ghost" size="xs" className="otv-campaign-close" data-testid="dismiss-banner"
        aria-label={item.closeLabel || t.home.dismissBanner} icon={<RiCloseLine size={14} aria-hidden="true" />}
        onClick={() => { trackUiClick('home_banner', 'dismiss', item.tracking); onClose(); }} />
    </div>
  );
}

export function HomeCampaignDialog({ item, locale, onClose, onPricing }: Props) {
  const t = useI18n();
  const { card } = item;
  const showVideo = card && item.id === 'seedance-26-launch-modal-tv';
  const accessibleTitle = card ? `${card.title} ${card.heading}` : item.label;
  useElementViewed(true, item.id, 'home_campaign', 'modal', { hook_id: 'home_campaign_pricing', ...item.tracking });
  return (
    <Modal
      open
      title={accessibleTitle}
      footer={null}
      labels={{ close: item.closeLabel || t.app.close }}
      className={showVideo ? 'otv-campaign-modal otv-campaign-modal--media' : 'otv-campaign-modal'}
      onOpenChange={(open) => {
        if (open) return;
        trackUiClick('home_campaign', 'dismiss', item.tracking);
        onClose();
      }}
    >
      <div
        lang={locale}
        className="otv-campaign-dialog"
        data-testid="home-campaign"
        data-media={showVideo || undefined}
      >
        {showVideo && (
          <div className="otv-campaign-media">
            <video muted autoPlay loop playsInline poster={productMediaUrl('/campaigns/yearend-hero.webp')} aria-hidden="true">
              <source src={productMediaUrl('/campaigns/yearend-hero-6s.mp4')} media="(prefers-reduced-motion: no-preference)" type="video/mp4" />
            </video>
          </div>
        )}
        <div className="otv-campaign-copy">
          <h2 className="otv-campaign-title">
            {card ? <><span>{card.title}</span>{card.heading}</> : item.label}
          </h2>
          <div className="otv-campaign-details">
            {card ? card.details.map(({ value, strong }, index) => strong
              ? <strong key={index}>{value}</strong> : value)
              : item.lines.map((line, index) => <p key={index}>{line}</p>)}
          </div>
          <Button variant="plain" className="otv-campaign-cta" onClick={() => { onClose(); onPricing(); }}>
            {item.cta}<RiArrowRightLine size={16} aria-hidden="true" />
          </Button>
          <CampaignClock item={item} />
        </div>
      </div>
    </Modal>
  );
}
