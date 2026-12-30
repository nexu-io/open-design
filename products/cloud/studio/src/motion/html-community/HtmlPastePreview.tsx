import { useEffect, useMemo, useRef, useState } from 'react';
import { HTML_PASTE_PREVIEW_BYTES, HTML_PASTE_PREVIEW_PATH, pastePreviewOrigin } from '../../../../shared/html-paste-preview';
import type { HtmlCommunityCategory } from '../../../../shared/html-community';
import { isolatedPreviewOrigin } from '../../player/lib/previewLease';
import { LiveCoverFrame } from './HtmlUploadMetadataForm';

export function HtmlPastePreview({ html, title, category }: {
  html: string;
  title: string;
  category: HtmlCommunityCategory;
}) {
  const origin = typeof window === 'undefined' ? null : pastePreviewOrigin(isolatedPreviewOrigin(), window.location.origin);
  const frame = useRef<HTMLIFrameElement>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const oversized = useMemo(() => html.length > HTML_PASTE_PREVIEW_BYTES
    || new TextEncoder().encode(html).length > HTML_PASTE_PREVIEW_BYTES, [html]);

  useEffect(() => {
    const element = frame.current;
    if (!element || !origin) return;
    setReady(false);
    // A fresh relay per edit gives each document a single-use challenge. Never
    // accept a ready message from the opaque user frame or another preview.
    const receive = (event: MessageEvent) => {
      if (!element.contentWindow || event.source !== element.contentWindow || event.origin !== origin) return;
      const { type, challenge } = event.data ?? {};
      if (type !== 'html-paste:ready' || typeof challenge !== 'string' || challenge.length !== 36) return;
      cleanup();
      element.contentWindow.postMessage({ type: 'html-paste:render', challenge, html }, origin);
      setReady(true);
    };
    const init = () => element.contentWindow?.postMessage({ type: 'html-paste:init' }, origin);
    const timeout = window.setTimeout(() => setFailed(true), 10000);
    const cleanup = () => {
      window.clearTimeout(timeout);
      window.removeEventListener('message', receive);
      element.removeEventListener('load', init);
    };
    window.addEventListener('message', receive);
    element.addEventListener('load', init);
    element.setAttribute('credentialless', '');
    element.src = origin + HTML_PASTE_PREVIEW_PATH;
    return cleanup;
  }, [html, origin, failed]);

  if (!origin || failed || oversized) {
    return <LiveCoverFrame srcDoc={oversized ? null : html} title={title} category={category} variant="desktop" staticOnly />;
  }

  return (
    <div className="om-html-cover-frame-root" data-loaded={ready || undefined}>
      {/* The fixed cross-origin relay enforces its sandbox via HTTP CSP. Only its opaque child renders HTML. */}
      <iframe key={html} ref={frame} className="om-html-cover-iframe" data-variant="paste" title={title} referrerPolicy="no-referrer" />
    </div>
  );
}
