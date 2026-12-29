import RiPlayFill from 'open-design-ui/icons/play-fill';
import { Button, buttonClasses, buttonSizes } from 'open-design-ui/button';
import { SkeletonBlock } from 'open-design-ui/skeleton';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { TemplateCoverImage } from './TemplateCoverImage';
import type { ResolvedTemplateMode } from './templateHelpers';

interface FeaturedTemplateCardProps {
  mode: ResolvedTemplateMode;
  title: string;
  subtitle: string;
  metaLine: string;
  coverImage?: string;
  coverPosition?: string;
  coverLoading?: 'lazy' | 'eager';
  posterGradient?: string;
  hasSample: boolean;
  preview?: { label: string; testId: string; showPlay: boolean; onOpen: () => void };
  actionTestId?: string;
  actionLabel: string;
  disabled: boolean;
  loading?: boolean;
  onUse: () => void;
}

export function FeaturedTemplateCard({
  mode, title, subtitle, metaLine, coverImage, coverPosition, coverLoading = 'lazy', posterGradient, hasSample,
  preview, actionTestId, actionLabel, disabled, loading, onUse,
}: FeaturedTemplateCardProps) {
  const t = useI18n();
  const fallback = <span className="otv-featured-fallback" aria-hidden="true">{title}</span>;
  const actionText = mode === 'canvas' ? t.home.useTemplate : t.featuredWall.remix;
  const action = (
    <span className={buttonClasses('primary', buttonSizes.lg)}>
      {actionText}
    </span>
  );

  return (
    <article className="otv-featured-card" data-has-sample={hasSample} data-mode={mode}>
      <div className="otv-featured-cover" style={{ background: posterGradient }}>
        {coverImage ? (
          <TemplateCoverImage
            src={coverImage}
            objectPosition={coverPosition}
            loading={coverLoading}
            placeholder={<SkeletonBlock className="otv-featured-cover-skeleton" animation={coverLoading === 'eager'} />}
            fallback={fallback}
          />
        ) : fallback}
        <Button
          type="button"
          variant="plain"
          className="otv-featured-poster"
          data-testid={preview?.testId ?? actionTestId}
          aria-label={preview?.label ?? actionLabel}
          disabled={!preview && disabled}
          onClick={preview?.onOpen ?? onUse}
        >
          {preview?.showPlay && (
            <span className="otv-featured-play" aria-hidden="true">
              <RiPlayFill size={18} />
            </span>
          )}
          {!preview && <span className="otv-featured-use" aria-hidden="true">{action}</span>}
        </Button>
        {preview && (
          <Button
            type="button"
            variant="primary"
            size="lg"
            className="otv-featured-use"
            data-testid={actionTestId}
            aria-label={actionLabel}
            disabled={disabled}
            loading={loading}
            onClick={onUse}
          >
            {actionText}
          </Button>
        )}
      </div>
      <div className="otv-featured-copy">
        <h3 title={title}>
          <Button
            type="button"
            variant="plain"
            className="otv-featured-title-btn"
            disabled={!preview && disabled}
            onClick={preview?.onOpen ?? onUse}
          >
            {title}
          </Button>
        </h3>
        <p className="otv-featured-meta" title={subtitle || metaLine}>
          <span className="otv-featured-dot" data-mode={mode} aria-hidden="true" />
          <span className="otv-featured-meta-text">{metaLine}</span>
        </p>
      </div>
    </article>
  );
}
