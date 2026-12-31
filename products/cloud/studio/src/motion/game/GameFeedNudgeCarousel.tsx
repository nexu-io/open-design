import { useEffect, useState, type MouseEvent } from 'react';
import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { GitHubMark } from '../../../../packages/design-system/react/GitHubMark';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { RiArrowRightUpLine, RiCloseLine } from 'open-design-ui/icons';

export type FeedNudgeTone = 'like' | 'github' | 'accent' | 'campaign' | 'neutral';

export interface FeedNudgeItem {
  id: string;
  icon: 'github' | string;
  label: string;
  badge?: string;
  tone: FeedNudgeTone;
  href?: string;
  onAction?: () => void;
  onLinkClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  ariaLabel?: string;
}

export interface GameFeedNudgeCarouselProps {
  items: readonly FeedNudgeItem[];
  visible: boolean;
  autoRotateMs?: number;
  onActiveChange?: (item: FeedNudgeItem | null) => void;
  onDismiss: () => void;
}

/**
 * Reusable bottom-right engagement & announcement carousel supporting rotated
 * slides (e.g. Like prompt, GitHub star CTA), interactive indicator dots, hover
 * pause, and session dismissal.
 */
export function GameFeedNudgeCarousel({
  items,
  visible,
  autoRotateMs = 5000,
  onActiveChange,
  onDismiss,
}: GameFeedNudgeCarouselProps) {
  const { t } = useI18n();
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const count = items.length;
  const safeIndex = count > 0 ? activeIndex % count : 0;
  const activeItem = count > 0 ? items[safeIndex] ?? null : null;

  useEffect(() => {
    if (safeIndex !== activeIndex) {
      setActiveIndex(safeIndex);
    }
  }, [activeIndex, safeIndex]);

  useEffect(() => {
    onActiveChange?.(visible ? activeItem : null);
    return () => onActiveChange?.(null);
  }, [activeItem, onActiveChange, visible]);

  useEffect(() => {
    if (!visible || count <= 1 || paused || autoRotateMs <= 0) return;
    const timer = window.setInterval(() => {
      setActiveIndex(prev => (prev + 1) % count);
    }, autoRotateMs);
    return () => window.clearInterval(timer);
  }, [autoRotateMs, count, paused, visible]);

  if (!visible || !activeItem) {
    return null;
  }

  const iconNode =
    activeItem.icon === 'github' ? (
      <GitHubMark width={14} height={14} className="om-gf-nudge-icon" />
    ) : (
      <RemixIcon name={activeItem.icon} size={14} className="om-gf-nudge-icon" />
    );

  const slideContent = (
    <>
      {iconNode}
      <span className="om-gf-nudge-label">{activeItem.label}</span>
      {activeItem.badge && <span className="om-gf-nudge-badge">{activeItem.badge}</span>}
      {activeItem.href && <RiArrowRightUpLine size={12} />}
    </>
  );

  return (
    <div
      className="om-gf-nudge-carousel"
      data-tone={activeItem.tone}
      data-nudge-id={activeItem.id}
      role="region"
      aria-label={t('Recommendations')}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      {activeItem.href ? (
        <a
          key={activeItem.id}
          className="om-gf-nudge-slide"
          href={activeItem.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={activeItem.ariaLabel ?? activeItem.label}
          onClick={activeItem.onLinkClick}
          onAuxClick={event => {
            if (event.button === 1) activeItem.onLinkClick?.(event);
          }}
        >
          {slideContent}
        </a>
      ) : (
        <Button
          key={activeItem.id}
          variant="plain"
          type="button"
          className="om-gf-nudge-slide"
          aria-label={activeItem.ariaLabel ?? activeItem.label}
          onClick={() => activeItem.onAction?.()}
        >
          {slideContent}
        </Button>
      )}

      {count > 1 && (
        <Tabs
          variant="text"
          size="mini"
          value={String(safeIndex)}
          onValueChange={next => setActiveIndex(Number(next))}
          className="contents"
        >
          <TabsList className="om-gf-nudge-dots" aria-label={t('Recommendations')} activateOnFocus={false}>
            {items.map((item, idx) => (
              <TabsTrigger
                key={item.id}
                value={String(idx)}
                aria-label={item.label}
                data-active={idx === safeIndex ? 'true' : undefined}
                className="om-gf-nudge-dot"
              />
            ))}
          </TabsList>
        </Tabs>
      )}

      <Button
        variant="plain"
        className="om-gf-nudge-close"
        aria-label={t('Dismiss')}
        onClick={onDismiss}
      >
        <RiCloseLine size={12} />
      </Button>
    </div>
  );
}
