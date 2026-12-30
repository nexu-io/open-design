import { Suspense, useEffect, useRef, useState, type ComponentProps } from 'react';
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

// Keep the same full-height slot while waiting and loading so the hero stays top-aligned.
export function DeferredHomeTemplateGallery(props: ComponentProps<typeof LazyHomeTemplateGallery>) {
  const [ready, setReady] = useState(false);
  const slot = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = slot.current;
    if (!props.active || ready || !element) return;
    const root = element.closest('.om-sa-messages');
    const bounds = element.getBoundingClientRect();
    const viewport = root?.getBoundingClientRect();
    if (typeof IntersectionObserver === 'undefined'
      || new URLSearchParams(window.location.search).get('preview') === 'social'
      || (bounds.top < (viewport?.bottom ?? window.innerHeight) && bounds.bottom > (viewport?.top ?? 0))) {
      setReady(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setReady(true);
    }, { root, rootMargin: '400px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [props.active, ready]);

  const placeholder = (
    <section
      ref={slot}
      className="om-sa-home-templates"
      aria-hidden="true"
      onPointerEnter={() => { if (props.active) setReady(true); }}
    />
  );
  if (!ready) return placeholder;
  return (
    <Suspense fallback={placeholder}>
      <LazyHomeTemplateGallery {...props} />
    </Suspense>
  );
}
