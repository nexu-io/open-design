import { Button } from 'open-design-ui/button';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18n';
import { GuideVideo } from './GuideVideo';
import references from './scene-art/create-video-references.webp';
import poster from './scene-art/create-video-poster.webp';
import clip from './scene-art/video-vfx-bullet.mp4?url';
import styles from './CreateVideoGuide.module.css';
import { RiArrowRightLine, RiTimeLine } from 'open-design-ui/icons';

function GuideStep({ number, title, description, children }: {
  number: string; title: string; description: string; children: ReactNode;
}) {
  return <li className={styles.card}>
    <div className={styles.caption}>
      <h3><span className={styles.number} aria-hidden="true">{number}</span>{title}</h3>
      <p>{description}</p>
    </div>
    <div className={styles.visual}>{children}</div>
  </li>;
}

/** Measure the gallery container's content-box dimensions to match CSS @container sizing. */
function readContentBoxSize(host: HTMLElement, entry?: ResizeObserverEntry): { width: number; height: number } {
  const box = entry?.contentBoxSize ? (Array.isArray(entry.contentBoxSize) ? entry.contentBoxSize[0] : entry.contentBoxSize) : undefined;
  if (box && box.inlineSize > 0 && box.blockSize > 0) {
    return { width: box.inlineSize, height: box.blockSize };
  }
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(host) : null;
  const padX = style ? (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) : 0;
  const padY = style ? (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) : 0;
  return {
    width: Math.max(0, host.clientWidth - padX),
    height: Math.max(0, host.clientHeight - padY),
  };
}

/** Classify the video guide layout from the actual gallery panel content-box dimensions (no container-type:size CLS). */
export function resolveVideoGuideLayout(width: number, height: number): { layout: 'fit' | 'stack'; compact: boolean } {
  const stack = width <= 625 || height < 356 || (width < 850 && height < 425);
  return { layout: stack ? 'stack' : 'fit', compact: !stack && height < 500 };
}

export function CreateVideoGuide({ active, onPrompt }: {
  active: boolean; onPrompt: (prompt: string) => void;
}) {
  const { t } = useI18n();
  const headingId = useId();
  const guideRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const guide = guideRef.current;
    const host = guide?.parentElement;
    if (!guide || !host) return;

    const syncLayout = (entry?: ResizeObserverEntry) => {
      const { width, height } = readContentBoxSize(host, entry);
      if (width <= 0 || height <= 0) return;
      const { layout, compact } = resolveVideoGuideLayout(width, height);
      guide.dataset.guideLayout = layout;
      guide.dataset.guideCompact = compact ? 'true' : 'false';
      guide.style.setProperty('--guide-vh', `${Math.round(height)}px`);
    };

    syncLayout();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => syncLayout(entries[0]));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const mentions: Record<string, string> = {
    '{character}': `@${t('Character reference')}`,
    '{scene}': `@${t('Scene reference')}`,
  };
  const parts = t('The camera orbits {character} as raindrops hang over the nighttime city in {scene}.').split(/(\{character\}|\{scene\})/);
  const prompt = parts.map(part => mentions[part] ?? part).join('');

  return <section ref={guideRef} className={styles.guide} aria-labelledby={headingId}>
    <h2 id={headingId}>{t('Shoot an AI blockbuster in 3 steps')}</h2>
    <p className={styles.subtitle}>{t('Turn reference materials into moving images and bring your ideas to life.')}</p>
    <ol className={styles.steps}>
      <GuideStep number="01" title={t('Add references')} description={t('Add any reference images, including characters and scenes.')}>
        <div className={styles.references}>
          <img src={references} alt="" width="465" height="382" />
          <span className={styles.sceneLabel}>{t('Scene reference')}</span>
          <span className={styles.characterLabel}>{t('Character reference')}</span>
        </div>
      </GuideStep>
      <GuideStep number="02" title={t('Enter a prompt')} description={t('Describe the shot you want and choose your generation settings.')}>
        <div className={styles.demo}>
          <p className={styles.prompt}>{parts.map(part => mentions[part] ? <strong key={part}>{mentions[part]}</strong> : part)}</p>
          <div className={styles.settings}>
            <span><RiTimeLine /><b>5s</b></span>
            <span><i aria-hidden="true" /><b>16:9</b></span>
            <span className={styles.resolution}><i aria-hidden="true">HD</i><b>1080p</b>
              <svg className={styles.cursor} viewBox="0 0 26 30" aria-hidden="true" focusable="false">
                <path strokeWidth="1.6" strokeLinejoin="round" d="M9 16V4a2 2 0 0 1 4 0v8-2a2 2 0 0 1 4 0v3-1.5a2 2 0 0 1 4 0V15v-1.5a1.8 1.8 0 0 1 3.6 0V20c0 2.6-1.5 4.8-2.2 7.4H10c-.6-2-1.6-3.5-3.1-5.3l-4.6-5.5a2 2 0 0 1 2.9-2.8L9 17.5Z" />
              </svg>
            </span>
          </div>
        </div>
      </GuideStep>
      <GuideStep number="03" title={t('Generate in one click')} description={t('Download your video or keep refining it.')}>
        <GuideVideo className={styles.player} clip={clip} poster={poster} active={active} label={t('Video preview')} />
      </GuideStep>
    </ol>
    <Button variant="plain" className={styles.remix} onClick={() => onPrompt(prompt)}>
      {t('Recreate this shot')}<RiArrowRightLine />
    </Button>
  </section>;
}
