import { Suspense, startTransition, useEffect, useState, type ComponentProps } from 'react';
import { ensureActiveLocaleNamespaces } from '../i18n/I18n';
import { lazyWithChunkReload } from '../utils/chunkReload';

const LazyHomeTemplateGallery = lazyWithChunkReload(async () => {
  const [gallery] = await Promise.all([
    import('../super-agent/HomeTemplateGallery'),
    // Lower template shelves (Motion, Design, Social) load assets/design/skills namespaces
    // only once scrolled near or selected so cold non-English boot skips 3 extra chunks.
    ensureActiveLocaleNamespaces(['model-hub']),
  ]);
  return { default: gallery.HomeTemplateGallery };
});

const HOME_GALLERY_PLACEHOLDER = <section className="om-sa-home-templates" aria-hidden="true" />;

/**
 * Defer importing the below-the-fold template gallery chunk and its 4 extra locale namespaces
 * until after the Create hero and composer have painted, while reserving the gallery slot so
 * `.om-sa-home:has(.om-sa-home-templates)` keeps the hero top-aligned with zero CLS.
 */
export function DeferredHomeTemplateGallery(props: ComponentProps<typeof LazyHomeTemplateGallery>) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!props.active || ready) return;
    let cancelled = false;
    let idleId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const activate = () => {
      if (cancelled) return;
      startTransition(() => setReady(true));
    };
    const rafId = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame(() => {
          if (cancelled) return;
          const ric = (window as Window & {
            requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
          }).requestIdleCallback;
          if (typeof ric === 'function') {
            idleId = ric(activate, { timeout: 250 });
          } else {
            timerId = setTimeout(activate, 0);
          }
        })
      : null;
    if (rafId === null) timerId = setTimeout(activate, 0);
    return () => {
      cancelled = true;
      if (rafId !== null && typeof window !== 'undefined') window.cancelAnimationFrame?.(rafId);
      if (idleId !== null && typeof window !== 'undefined') {
        (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(idleId);
      }
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [props.active, ready]);

  if (!ready) return HOME_GALLERY_PLACEHOLDER;
  return (
    <Suspense fallback={HOME_GALLERY_PLACEHOLDER}>
      <LazyHomeTemplateGallery {...props} />
    </Suspense>
  );
}
