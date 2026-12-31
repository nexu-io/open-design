import { useEffectEvent, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { DESIGN_RUNNER_PATH } from '../../../../../shared/design-preview-runner';

export function useDesignPreviewRunner(
  frame: RefObject<HTMLIFrameElement | null>,
  html: string | undefined,
  reloadSeq: number,
  onLoaded: () => void,
  onRestart: () => void,
) {
  let origin = html !== undefined && typeof document !== 'undefined'
    ? document.querySelector<HTMLMetaElement>('meta[name="openmotion-preview-origin"]')?.content
    : undefined;
  // Remote preview hosts restrict `frame-ancestors` and postMessage origins to production
  // Studio hosts, excluding local Vite remote-proxy dev (`http://127.0.0.1:*` / `localhost`).
  // Fall back to the opaque-sandbox `srcDoc` renderer during live HTTP dev only.
  if (
    import.meta.env.DEV
    && import.meta.env.MODE !== 'test'
    && origin
    && typeof window !== 'undefined'
    && window.location.protocol === 'http:'
    && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost' || window.location.hostname === '[::1]')
    && origin.startsWith('https://')
  ) {
    origin = undefined;
  }
  // A new browsing context per effective document. A fragment-only navigation in
  // an existing frame would leave the previous project's scripts running.
  const [restarts, setRestarts] = useState(0);
  const runner = useMemo(() => {
    if (!origin || html === undefined) return;
    const id = crypto.randomUUID();
    return { id, src: origin + DESIGN_RUNNER_PATH + '#' + id };
  }, [origin, html, reloadSeq, restarts]);
  const [failed, setFailed] = useState<string>();
  const loaded = useEffectEvent(onLoaded);
  const restarting = useEffectEvent(onRestart);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!runner || html === undefined || !element) return;
    const { port1, port2 } = new MessageChannel();
    const timeout = window.setTimeout(() => {
      port1.close();
      setFailed(runner.id);
    }, 15000);
    const connect = () => {
      // The sandbox has an opaque origin. Transfer only a blank port via '*'.
      // A navigation cannot transfer the runner's end to the next document.
      element.contentWindow?.postMessage('od:preview-connect', '*', [port2]);
    };
    port1.onmessage = event => {
      if (event.data !== runner.id) return;
      port1.onmessage = result => {
        if (result.data !== 'loaded') return;
        window.clearTimeout(timeout);
        port1.close();
        loaded();
      };
      port1.postMessage(html);
    };
    // When the project reloads itself, the frame returns to an empty runner that
    // no longer has this identifier. Mount a new frame, as a reload would.
    const restart = (event: MessageEvent) => {
      if (event.source !== element.contentWindow || event.origin !== 'null') return;
      if (event.data?.type !== 'od:preview-runner' || event.data.id === runner.id) return;
      window.removeEventListener('message', restart);
      restarting();
      setRestarts(n => n + 1);
    };
    window.addEventListener('message', restart);
    element.addEventListener('load', connect, { once: true });
    return () => {
      window.removeEventListener('message', restart);
      element.removeEventListener('load', connect);
      window.clearTimeout(timeout);
      port1.close();
    };
  }, [frame, runner, html]);

  return { runner, failed: runner && failed === runner.id };
}
