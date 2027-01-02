import { preserveViewport } from '../../runtime/preview-viewport';
import type { CloudCommentBox } from '../../comments/cloud-comment-handoff';

// The capture uses frame-local pixels. The floating copy starts at the same
// intersection in the Studio window, including stage zoom and panning.
export function previewScreenshotGeometry(frame: HTMLIFrameElement, surface: HTMLElement) {
  const bounds = frame.getBoundingClientRect();
  const panel = surface.getBoundingClientRect();
  const width = frame.clientWidth;
  const height = frame.clientHeight;
  if (!width || !height) return null;
  if (!bounds.width || !bounds.height || !panel.width || !panel.height) {
    return { clip: { x: 0, y: 0, width, height }, origin: undefined };
  }
  const left = panel.left + surface.clientLeft;
  const top = panel.top + surface.clientTop;
  const x = Math.max(0, Math.round((left - bounds.left) * width / bounds.width));
  const y = Math.max(0, Math.round((top - bounds.top) * height / bounds.height));
  const right = Math.min(width, Math.round((left + surface.clientWidth - bounds.left) * width / bounds.width));
  const bottom = Math.min(height, Math.round((top + surface.clientHeight - bounds.top) * height / bounds.height));
  if (right <= x || bottom <= y) return null;
  const clip = { x, y, width: right - x, height: bottom - y };
  const origin = {
    x: bounds.left + x * bounds.width / width,
    y: bounds.top + y * bounds.height / height,
    width: clip.width * bounds.width / width,
    height: clip.height * bounds.height / height,
  };
  return { clip, origin };
}

export function visiblePreviewRect(frame: HTMLIFrameElement, surface: HTMLElement): CloudCommentBox | null {
  return previewScreenshotGeometry(frame, surface)?.clip ?? null;
}

const CAPTURE = 'od:preview-capture';
const MAX_PNG_CHARS = 6 * 1024 * 1024;

// An opaque sandbox cannot be read by Studio. Only accept a bounded PNG on this
// request's private port, never markup or a URL from a global message listener.
export function requestPreviewScreenshot(frame: HTMLIFrameElement, clip: CloudCommentBox): Promise<string | undefined> {
  const target = frame.contentWindow;
  if (!target || typeof MessageChannel === 'undefined') return Promise.resolve(undefined);
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    const timeout = window.setTimeout(() => finish(), 4000);
    function finish(data?: unknown) {
      window.clearTimeout(timeout);
      port1.close();
      resolve(typeof data === 'string' && data.length <= MAX_PNG_CHARS &&
        /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(data) ? data : undefined);
    }
    port1.onmessage = event => finish(event.data);
    port1.onmessageerror = () => finish();
    try {
      target.postMessage({ type: CAPTURE, clip }, '*', [port2]);
    } catch {
      port2.close();
      finish();
    }
  });
}

// Runs in the same opaque sandbox as the project, for both srcdoc and the
// isolated preview runner. Snapshot before awaiting anything; never replay scripts.
export const PREVIEW_SCREENSHOT_SCRIPT = String.raw`<script data-od-preview-capture>
(() => {
  async function capture(clip) {
    const width = innerWidth, height = innerHeight;
    const root = document.implementation.createHTMLDocument().importNode(document.documentElement, true);
    const live = document.querySelectorAll('input,textarea,option,img,canvas');
    const copies = root.querySelectorAll('input,textarea,option,img,canvas');
    (${preserveViewport.toString()})(document, root);
    root.querySelectorAll('script,iframe,object,embed,base,meta,template,noscript').forEach(el => el.remove());
    for (const el of root.querySelectorAll('*')) {
      for (const attr of Array.from(el.attributes)) {
        if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      }
    }
    for (let i = 0; i < live.length; i++) {
      const el = live[i], copy = copies[i];
      if (el instanceof HTMLInputElement) {
        if (el.type === 'password' || el.type === 'file' || el.type === 'hidden') copy.removeAttribute('value');
        else copy.setAttribute('value', el.value);
        copy.toggleAttribute('checked', el.checked);
      } else if (el instanceof HTMLTextAreaElement) copy.textContent = el.value;
      else if (el instanceof HTMLOptionElement) copy.toggleAttribute('selected', el.selected);
      else if (el instanceof HTMLImageElement && el.currentSrc) {
        copy.removeAttribute('srcset');
        copy.removeAttribute('loading');
        copy.src = el.currentSrc;
      }
      if (el instanceof HTMLCanvasElement && el.width && el.height) {
        const image = copy.ownerDocument.createElement('img');
        for (const attr of copy.attributes) image.setAttribute(attr.name, attr.value);
        image.src = el.toDataURL();
        copy.replaceWith(image);
      }
    }
    const markup = new XMLSerializer().serializeToString(root);
    if (markup.length > 32000000) return;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '">' +
      '<foreignObject overflow="visible" x="' + (-scrollX) + '" y="' + (-scrollY) + '" width="' + width + '" height="' + height + '">' +
      markup + '</foreignObject></svg>';
    const image = new Image();
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await image.decode();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    for (const limit of [2048, 1280, 880]) {
      const scale = Math.min(1, limit / Math.max(clip.width, clip.height));
      canvas.width = Math.max(1, Math.round(clip.width * scale));
      canvas.height = Math.max(1, Math.round(clip.height * scale));
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, clip.x, clip.y, clip.width, clip.height, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      if (png.length <= ${MAX_PNG_CHARS}) return png;
    }
  }

  addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== '${CAPTURE}' || event.ports.length !== 1) return;
    const port = event.ports[0];
    capture(event.data.clip).then(png => port.postMessage(png), () => port.postMessage(null)).finally(() => port.close());
  });
})();
</script>`;
