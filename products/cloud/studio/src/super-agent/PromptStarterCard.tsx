import { Tooltip } from '@base-ui/react/tooltip';
import { Button } from 'open-design-ui/button';
import { useId, useState, type ReactNode } from 'react';
import { POPUP_LAYER } from '../components/ui/floatingSurface';
import { Popover } from '../components/ui/Popover';
import { RemixIcon } from '../icons/RemixIcons';
import { useNearViewport } from '../hooks/useNearViewport';
import { useI18n } from '../i18n/I18n';
import { AssetHoverVideo } from '../motion/AssetHoverVideo';
import { motionHoverClip, MotionPreviewPlayer } from './MotionTemplatePreview';
import type { StudioPromptStarter } from './studioPromptStarters';

function FilmThumbnail({ covers, video }: { covers: string[]; video?: string }) {
  const [element, setElement] = useState<HTMLSpanElement | null>(null);
  const visible = useNearViewport(element);
  const play = visible && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return (
    <span ref={setElement} className="om-sa-starter-film" aria-hidden="true">
      {covers.slice(0, -1).map(src => <img key={src} src={src} alt="" decoding="async" />)}
      <span>
        <img src={covers.at(-1)} alt="" fetchPriority="high" />
        {play && video && <AssetHoverVideo key={video} src={motionHoverClip(video) ?? video} />}
      </span>
    </span>
  );
}

export function PromptStarterCard({
  coverUrl, title, preview, film, children, ...props
}: {
  coverUrl: string;
  film?: { label: string; covers: string[] };
  title: string;
  preview?: StudioPromptStarter['preview'];
  'data-active'?: 'true';
  onClick: () => void;
  children: ReactNode;
}) {
  const previewId = useId();
  const [open, setOpen] = useState(false);
  const card = (
    <Button type="button" variant="plain" className="om-sa-prompt-starter-card" title={preview ? undefined : title} {...props}>
      {film ? (
        <FilmThumbnail covers={film.covers} video={preview?.video} />
      ) : (
        <img className="om-sa-prompt-starter-thumb" src={coverUrl} alt="" width={28} height={28} decoding="async" />
      )}
      {children}
    </Button>
  );
  if (!preview) return card;
  if (film) {
    const portrait = preview.aspect === 'portrait' || preview.aspect === '4:5';
    return (
      <Popover trigger={card} openOnHover arrow side="top" aria-label={film.label}
        className={portrait ? 'om-sa-film-preview om-sa-film-portrait' : 'om-sa-film-preview'} initialFocus={false} finalFocus={false}
        open={open} onOpenChange={(next, details) => setOpen(next && details.reason !== 'trigger-press')}>
        <div className="om-sa-film-preview-media" data-aspect={preview.aspect}>
          <PromptPreviewMedia preview={{ ...preview, poster: coverUrl }} coverUrl={coverUrl} />
        </div>
        <div className="om-sa-film-preview-copy">
          <strong>{film.label}</strong>
          <p>{title}</p>
          <UseFilmPrompt onClick={() => { setOpen(false); props.onClick(); }} />
        </div>
      </Popover>
    );
  }
  return (
    <Tooltip.Root disableHoverablePopup open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger render={card} delay={160} aria-describedby={open ? previewId : undefined} />
      <Tooltip.Portal>
        <Tooltip.Positioner side="bottom" sideOffset={6} collisionPadding={8} className={`${POPUP_LAYER} pointer-events-none`}>
          <Tooltip.Popup id={previewId} role="tooltip" className="om-sa-prompt-preview" data-aspect={preview.aspect} aria-label={title}>
            <PromptPreviewMedia preview={preview} coverUrl={coverUrl} />
            <div aria-hidden="true">{children}</div>
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function UseFilmPrompt({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return <Button type="button" variant="primary" onClick={onClick}>
    {t('Use prompt')}<RemixIcon name="arrow-right-s-line" size={16} />
  </Button>;
}

function PromptPreviewMedia({ preview, coverUrl }: {
  preview: NonNullable<StudioPromptStarter['preview']>;
  coverUrl: string;
}) {
  const { poster, video } = preview;
  const still = <img src={poster ?? coverUrl} alt="" />;
  if (!video || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return still;
  const clip = motionHoverClip(video);
  if (clip) return <>{still}<MotionPreviewPlayer src={video} clip={clip} requested active /></>;
  return (
    <>
      {poster && still}
      <AssetHoverVideo src={video} fallback={poster ? undefined : still} />
    </>
  );
}
