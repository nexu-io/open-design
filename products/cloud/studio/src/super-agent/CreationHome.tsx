import { PreviewCard } from '@base-ui/react/preview-card';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { POPUP_LAYER } from '../components/ui/floatingSurface';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { SwapIcon } from '../icons/SwapIcon';
import { HorizontalRail } from '../motion/HorizontalRail';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import productSetArt from '../motion/scene-art/splash-float-product.webp';
import dramaArt from '../motion/scene-art/image-curated-trench.webp';
import watchArt from '../scenario/ad-templates/trend-glass-smartwatch.webp';
import reskinArt from '../scenario/ad-templates/game-hero-pop-odyssey.webp';
import productVideo from './art/bo-h100.mp4?no-inline';
import productPoster from './art/bo-h100.jpg';
import dramaPoster from './art/changan.jpg';
import detailPoster from './art/example-detail.webp';
import motionArt from './art/home-motion.webp';
import prototypeArt from './art/home-prototype.webp';
import remakeArt from './art/home-recreate.webp';
import remakeVideo from './art/home-seedance-2-6.mp4?no-inline';
import type { ShortcutSend } from './ShortcutComposer';
import './creationHome.css';

const ShortcutComposer = lazy(() => import('./ShortcutComposer'));

const tasks = [
  {
    id: 'video_reproduction', icon: 'clapperboard-line', cover: remakeArt,
    title: 'Video remake', compact: 'Match shots and pace', detail: 'Match the original shots and pacing',
    preview: { title: 'Creative video remake', src: remakeVideo, poster: remakeArt,
      description: 'Upload a video or paste a link to recreate its shots, camera moves and pacing. You can replace people, products or scenes.' },
    panel: 'remake',
  },
  {
    id: 'product_kit', icon: 'image-line', cover: productSetArt,
    title: 'Product kit', compact: 'One photo, a full kit', detail: 'Build a kit from one product shot',
    preview: { title: 'Product kit', src: productVideo, poster: productPoster,
      description: 'Upload one product photo to create matching hero shots, feature highlights, detail views, lifestyle images and size guides.' },
    panel: 'kit',
  },
  {
    id: 'drama_adaptation', icon: 'book-open-line', cover: dramaArt,
    title: 'Adapt a story', compact: 'Novel to episodes', detail: 'Turn a novel into a series',
    prompt: 'Adapt my story into a vertical drama. Outline the characters and episodes, then write the scenes, dialogue and shots for episode one. Open with conflict and end on a cliffhanger.',
  },
  {
    id: 'product_film', icon: 'film-line', cover: watchArt,
    title: 'Product film', compact: 'Show key features', detail: 'Show selling points in a short film',
    prompt: 'Make a 30-second film from my product assets. Start with a customer problem, show how the product solves it, then close with the brand and a call to action. Start with a storyboard and narration.',
  },
  {
    id: 'game_reskin', icon: 'gamepad-line', cover: reskinArt,
    title: 'Game reskin', compact: 'New look, same play', detail: 'Redesign the art and keep the gameplay',
    prompt: 'Keep the gameplay, levels and controls of my game. Redesign the characters, environments, props and UI. Use my reference images to propose an art direction and list the assets to replace.',
  },
  {
    id: 'prototype', icon: 'layout-line', cover: prototypeArt,
    title: 'Interactive Prototype', compact: 'Clickable prototype', detail: 'Design a clickable prototype',
    prompt: 'Design a clickable app prototype. Confirm the audience and core task, then connect the home, detail and completion screens with working interactions.',
  },
  {
    id: 'product_page', icon: 'image-line', cover: detailPoster,
    title: 'Product page', compact: 'Tell a visual story', detail: 'Explain features with images and text',
    prompt: 'Design a mobile product page. Lead with a hero image and one key benefit, then show use cases, close-ups and a spec comparison. Keep a buy button fixed at the bottom.',
  },
  {
    id: 'brand_motion', icon: 'film-line', cover: motionArt,
    title: 'Logo motion', compact: 'Animate a logo', detail: 'Create an animated brand intro',
    prompt: 'Create a 5-second intro using my brand logo. Trace the outline, fill it with the brand colors, then hold on the brand name.',
  },
  {
    id: 'drama_remake', icon: 'clapperboard-line', cover: dramaPoster,
    title: 'Drama remake', compact: 'Match story beats', detail: 'Break down conflicts and twists',
    prompt: 'Recreate the pacing of a short drama. Analyze the opening, conflict and twist of my reference, or start with mistaken identity at a lantern festival in Chang’an. Write an original 60-second vertical episode with shots, dialogue and a cliffhanger.',
  },
] as const;

type Task = typeof tasks[number];
type Panel = Extract<Task, { panel: string }>['panel'];

function TaskPreview({ preview, onUpload }: {
  preview: Extract<Task, { preview: unknown }>['preview'];
  onUpload?: () => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="om-remake-preview">
      <video autoPlay muted loop playsInline poster={preview.poster} src={preview.src} />
      <div className="om-remake-info">
        <strong>{t(preview.title)}</strong>
        <p data-expanded={onUpload ? undefined : expanded}>{t(preview.description)}</p>
        {onUpload ? (
          <Button type="button" className="om-product-upload" onClick={onUpload}>{t('Upload product image')}</Button>
        ) : (
          <Button variant="plain" type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? t('Collapse') : t('About this shortcut')}<RemixIcon name={expanded ? 'arrow-up-s-line' : 'arrow-right-s-line'} size={15} />
          </Button>
        )}
      </div>
    </div>
  );
}

export function CreationHome({ active, composer, examples, templates, onHomePrompt, onShortcutSend }: {
  active: boolean;
  composer: ReactNode;
  examples?: ReactNode;
  templates: ReactNode;
  onHomePrompt: (prompt: string) => void;
  onShortcutSend: ShortcutSend;
}) {
  const { t } = useI18n();
  const [showCovers, setShowCovers] = useState(true);
  const [grid, setGrid] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const switchLabel = grid ? t('Show a single row') : t('Show all shortcuts');
  const coverLabel = showCovers ? t('Hide card images') : t('Show card images');
  useEffect(() => {
    if (!active) return;
    trackV2ElementViewed(
      { page: 'home', area: 'hero', element: 'start_entry' },
      { viewKey: 'creation_home_starters', studio: 'super_agent' },
    );
  }, [active]);

  function openTask(task: Task, position: number) {
    trackV2ElementClicked({
      page: 'home', area: 'hero', element: 'start_entry', option_value: task.id, position,
    }, { studio: 'super_agent' });
    if ('panel' in task) {
      setPanel(task.panel);
    } else {
      setPanel(undefined);
      onHomePrompt(t(task.prompt));
    }
  }

  const cards = tasks.map((task, index) => {
    const open = () => openTask(task, index + 1);
    const card = (
      <Button key={task.id} variant="plain" type="button" data-task={task.id} onClick={open}>
        {showCovers ? (
          <>
            <span className="om-home-task-copy">
              <strong>{t(task.title)}</strong>
              <small>{t(task.detail)}</small>
              <small className="om-home-task-compact">{t(task.compact)}</small>
            </span>
            <span className="om-home-task-cover">
              <img src={task.cover} alt="" draggable={false} decoding="async" />
            </span>
          </>
        ) : (
          <>
            <RemixIcon name={task.icon} size={21} />
            <RemixIcon className="om-home-task-arrow" name="arrow-right-up-line" size={16} />
            <strong>{t(task.title)}</strong>
            <span>{t(task.detail)}</span>
          </>
        )}
      </Button>
    );
    if (!('preview' in task) || !active || panel === task.panel) return card;
    return (
      <PreviewCard.Root key={task.id}>
        <PreviewCard.Trigger render={card} delay={150} closeDelay={100} />
        <PreviewCard.Portal>
          <PreviewCard.Positioner side="bottom" sideOffset={4} collisionPadding={8} className={POPUP_LAYER}>
            <PreviewCard.Popup aria-label={t(task.preview.title)}>
              <TaskPreview preview={task.preview} onUpload={task.panel === 'kit' ? open : undefined} />
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      </PreviewCard.Root>
    );
  });
  return (
    <div className="om-sa-home">
      <h1 className="om-sa-home-hero">{t('What would you like to create today?')}</h1>
      {panel && <Suspense fallback={null}>
        <ShortcutComposer key={panel} panel={panel} onClose={() => setPanel(undefined)} onSend={onShortcutSend} />
      </Suspense>}
      {composer}
      {!panel && examples}
      <div className="om-home-task-row" data-covers={showCovers || undefined} data-composer-source>
        <div className="om-home-task-toggles">
          <Tooltip label={switchLabel}>
            <IconButton variant="plain" type="button" aria-label={switchLabel} aria-pressed={grid}
              onClick={() => setGrid(value => !value)} icon={<SwapIcon />} />
          </Tooltip>
          <Tooltip label={coverLabel}>
            <IconButton variant="plain" type="button" aria-label={coverLabel} aria-pressed={showCovers}
              onClick={() => setShowCovers(value => !value)} icon={<RemixIcon name="image-line" size={15} />} />
          </Tooltip>
        </div>
        {grid ? (
          <div className="om-home-tasks om-home-task-grid" role="group" aria-label={t('Quick creation')}>{cards}</div>
        ) : (
          <HorizontalRail label="Quick creation" viewportClassName="om-home-tasks">{cards}</HorizontalRail>
        )}
      </div>
      {templates}
    </div>
  );
}
