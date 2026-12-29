import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Skeleton } from '../../../../../studio/src/components/ui/Skeleton.tsx';
import type { GameAssetPreviewProps } from '../../../../../studio/src/motion/gameAssetPreview/formats.ts';
import '../../../../../studio/src/motion/modelAssetPreview.css';
import { useI18n } from '../i18n/provider.tsx';
import { getGameHost } from '../binding.ts';
import { onGameApiDispose } from '../api/boundary.ts';
import { files, ticket } from './files.ts';

const labels = [
  'Animation', 'Animation position', 'Drag to orbit. Scroll or pinch to zoom.', 'Fit model', 'Pause', 'Play',
  'Playback speed', 'Preview unavailable', 'Retry', '{value}s', 'OBJ geometry only. Export glTF to preview materials.',
  'Enable WebGL 2 in your browser to preview 3D assets.', 'Use FBX with embedded PNG or JPEG textures.',
  'Use uncompressed glTF with its local buffers and textures.', 'Preview requires a GLB with embedded buffers and textures.',
];

type Props = GameAssetPreviewProps & { animation?: string };

export function ModelAssetPreview({ src, ...props }: { src: string; title: string; animation?: string; active?: boolean }) {
  return <Preview {...props} path="model.glb" url={src} />;
}

export default function Preview({ active = true, path, url, resolveFileUrl, title, animation }: Props) {
  const { t, locale } = useI18n();
  const stage = useRef<HTMLDivElement>(null);
  const [attempt, retry] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'disabled' | 'error'>('loading');

  useEffect(() => {
    if (!active) return;
    const element = stage.current!;
    const host = getGameHost();
    const doc = element.ownerDocument;
    const view = doc.defaultView!;
    let stop: (() => void) | undefined;
    let visible = !view.IntersectionObserver;
    function start() {
      setStatus('loading');
      const controller = new AbortController();
      const { signal } = controller;
      const frame = doc.createElement('iframe');
      const { port1, port2 } = new MessageChannel();
      const theme = () => port1.postMessage({ theme: host.root.dataset.theme });
      const observer = new MutationObserver(theme);
      const timeout = view.setTimeout(() => fail(), 60000);
      const dispose = () => {
        controller.abort();
        view.clearTimeout(timeout);
        observer.disconnect();
        port1.close();
        port2.close();
        frame.remove();
      };
      function fail(disabled = false) {
        if (signal.aborted) return;
        dispose();
        setStatus(disabled ? 'disabled' : 'error');
      }
      async function open() {
        const link = await ticket(host, url, signal);
        if (!link) return fail(true);
        signal.throwIfAborted();
        frame.title = title || path;
        frame.className = 'absolute inset-0 w-full h-full border-0';
        frame.referrerPolicy = 'no-referrer';
        frame.sandbox.add('allow-scripts', 'allow-same-origin');
        frame.src = link.frame.href;
        frame.onerror = () => fail();
        let connected = false;
        frame.onload = () => {
          if (signal.aborted) return;
          if (connected) return fail();
          connected = true;
          frame.contentWindow?.postMessage('game-model-v1', link.frame.origin, [port2]);
        };
        let requested = false;
        port1.onmessage = ({ data }) => {
          if (signal.aborted) return;
          if (data === 'ready' && !requested) {
            requested = true;
            void files(host, { path, url, resolveFileUrl }, link.download, signal).then(payload => {
              signal.throwIfAborted();
              observer.observe(host.root, { attributes: true, attributeFilter: ['data-theme'] });
              port1.postMessage({ ...payload, path, title, animation, locale, theme: host.root.dataset.theme,
                labels: Object.fromEntries(labels.map(key => [key, t(key, { value: '{value}' })])) });
            }).catch(() => fail());
          } else if (data === 'displayed') {
            view.clearTimeout(timeout);
            setStatus('ready');
          } else if (data === 'error') fail();
        };
        element.append(frame);
      }
      void open().catch(() => fail());
      return dispose;
    }
    const update = () => {
      if (visible && !doc.hidden) stop ??= start();
      else { stop?.(); stop = undefined; }
    };
    const visibility = visible ? undefined : new view.IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    visibility?.observe(element);
    doc.addEventListener('visibilitychange', update);
    update();
    const cleanup = () => {
      visibility?.disconnect();
      doc.removeEventListener('visibilitychange', update);
      stop?.();
    };
    const off = onGameApiDispose(() => { cleanup(); setStatus('disabled'); });
    return () => { off(); cleanup(); };
  }, [active, path, url, resolveFileUrl, title, animation, attempt, locale, t]);

  return <div className="om-game-preview-inspector">
    <div ref={stage} className="om-inspector-stage motion-asset-stage" aria-busy={active && status === 'loading'}>
      {active && status === 'loading' && <Skeleton className="absolute inset-0" />}
      {active && (status === 'disabled' || status === 'error') && <div className="om-empty" role="status">
        <span>{t('Preview unavailable')}</span>
        {status === 'error' && <Button size="sm" type="button" variant="ghost" onClick={() => retry(n => n + 1)}>{t('Retry')}</Button>}
      </div>}
    </div>
  </div>;
}
