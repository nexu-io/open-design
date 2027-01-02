import type { CompanionScreenshotPayload } from '../../../packages/opendesign-studio/src/platform/design-companion';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';

// Keep the capture and its geometry out of serialized attachments and chat history.
// Only a newly accepted composer chip consumes its own flight, even on concurrent uploads.
const pending = new WeakMap<SuperAgentResourceAttachment, CompanionScreenshotPayload>();

export function queueDesignScreenshotFlight(item: SuperAgentResourceAttachment, shot: CompanionScreenshotPayload) {
  if (shot.origin?.width && shot.origin.height) pending.set(item, shot);
}

export function playDesignScreenshotFlight(item: SuperAgentResourceAttachment, chip: HTMLElement) {
  const shot = pending.get(item);
  if (!shot?.origin) return;
  pending.delete(item);

  const doc = chip.ownerDocument;
  const win = doc.defaultView;
  if (!win || doc.hidden || !chip.animate || win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const thumb = chip.querySelector<HTMLElement>('.om-sa-attachment-thumb');
  if (!thumb) return;
  const { origin } = shot;
  const layer = doc.createElement('div');
  layer.className = 'om-sa-screenshot-flight';
  layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, {
    left: origin.x + 'px', top: origin.y + 'px',
    width: origin.width + 'px', height: origin.height + 'px',
  });
  const image = doc.createElement('img');
  image.alt = '';
  image.src = shot.dataUrl;
  layer.append(image);
  (doc.fullscreenElement ?? doc.body).append(layer);

  const duration = 570;
  // Make room above the draft while the first screenshot lifts off.
  const tray = chip.parentElement;
  if (tray?.classList.contains('om-sa-composer-chips') && tray.childElementCount === 1) {
    tray.animate([
      { marginBlockStart: `calc(-${tray.offsetHeight}px - var(--motion-space-10))` },
      { marginBlockStart: '0px' },
    ], { duration: 300, delay: 90, fill: 'backwards', easing: 'ease-in-out' });
  }
  const reveal = chip.animate([
    { opacity: 0, transform: 'translateY(5px)' },
    { opacity: 1, transform: 'translateY(0)', backgroundColor: 'color-mix(in srgb, var(--motion-accent) 14%, var(--motion-hover))', offset: 0.45 },
    { opacity: 1, transform: 'translateY(0)' },
  ], { delay: duration - 165, duration: 360, fill: 'backwards', easing: 'ease-out' });

  // Follow the actual DOM node through tray reflow and React effect replays.
  // Removing the attachment or switching chats stops the flight on the next frame.
  const start = win.performance.now();
  const tick = (now: number) => {
    const elapsed = Math.max(0, now - start);
    if (elapsed >= duration) {
      layer.remove();
      return;
    }
    const target = thumb.getBoundingClientRect();
    if (!target.width || !target.height || !thumb.isConnected || doc.hidden ||
        target.right <= 0 || target.left >= win.innerWidth || target.bottom <= 0 || target.top >= win.innerHeight) {
      layer.remove();
      reveal.cancel();
      return;
    }
    const t = Math.max(0, (elapsed - 60) / (duration - 60));
    const progress = t * t * (3 - 2 * t);
    const dx = target.left + target.width / 2 - (origin.x + origin.width / 2);
    const dy = target.top + target.height / 2 - (origin.y + origin.height / 2);
    const arc = Math.min(52, origin.height * 0.1) * Math.sin(Math.PI * progress);
    const endScale = Math.min(target.width / origin.width, target.height / origin.height);
    const scale = (1 - 0.036 * Math.min(1, elapsed / 100)) * (1 - progress) + endScale * progress;
    layer.style.transform = `translate3d(${dx * progress}px, ${dy * progress - arc}px, 0) scale(${scale})`;
    layer.style.opacity = String(Math.min(1, (duration - elapsed) / 45));
    win.requestAnimationFrame(tick);
  };
  tick(start);
}
