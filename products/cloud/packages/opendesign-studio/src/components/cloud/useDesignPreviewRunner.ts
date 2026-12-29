import { useEffectEvent, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { DESIGN_RUNNER_PATH } from '../../../../../shared/design-preview-runner';

export function useDesignPreviewRunner(
  frame: RefObject<HTMLIFrameElement | null>,
  html: string | undefined,
  reloadSeq: number,
  onLoaded: () => void,
) {
  const origin = html !== undefined && typeof document !== 'undefined'
    ? document.querySelector<HTMLMetaElement>('meta[name="openmotion-preview-origin"]')?.content
    : undefined;
  // A new browsing context per effective document. A fragment-only navigation in
  // an existing frame would leave the previous project's scripts running.
  const runner = useMemo(() => {
    if (!origin || html === undefined) return;
    const id = crypto.randomUUID();
    return { id, src: origin + DESIGN_RUNNER_PATH + '#' + id };
  }, [origin, html, reloadSeq]);
  const [failed, setFailed] = useState<string>();
  const loaded = useEffectEvent(onLoaded);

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
    element.addEventListener('load', connect, { once: true });
    return () => {
      element.removeEventListener('load', connect);
      window.clearTimeout(timeout);
      port1.close();
    };
  }, [frame, runner, html]);

  return { runner, failed: runner && failed === runner.id };
}
