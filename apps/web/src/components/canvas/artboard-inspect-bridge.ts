/**
 * Lightweight iframe inspection & tweaks bridge injected into canvas artboards.
 *
 * Allows Figma-style select-first interaction on the infinite canvas without
 * fighting iframe pointer capture: the parent canvas captures clicks/hovers in
 * artboard-local coordinates and sends `od-canvas:pick-at` / `od-canvas:hover-at`
 * messages; the bridge responds with exact DOM bounding rects, CSS selectors,
 * readable labels, and HTML hints so the parent renders crisp blue selection
 * frames with 4 corner anchors and attaches precise context to "Ask AI".
 */

import {
  findRealTagEnd,
  HTML_TAG_PATTERNS,
} from '@open-design/contracts/runtime/html-injection-points';
import { clampChildRectToArtboard } from './canvas-viewport';

export type CanvasPickedNodeKind = 'page' | 'image' | 'element';

export interface CanvasPickedElement {
  artboardId: string;
  /** Explicit parent container id so picked children never detach to world sibling space. */
  parentArtboardId: string;
  /** Coordinates in `rect` are strictly relative to the parent artboard's (0, 0). */
  coordinateSpace: 'artboard-local';
  nodeKind: CanvasPickedNodeKind;
  file: string;
  selector: string;
  label: string;
  text: string;
  htmlHint: string;
  rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

/**
 * Normalize a bridge-reported element payload into the parent artboard's local
 * coordinate frame and clamp its bounds inside `[0..width, 0..height]`.
 */
export function normalizePickedElementToArtboard(
  raw: Omit<CanvasPickedElement, 'file' | 'parentArtboardId' | 'coordinateSpace' | 'nodeKind'> & {
    parentArtboardId?: string;
    coordinateSpace?: 'artboard-local';
    nodeKind?: CanvasPickedNodeKind;
  },
  artboard: { id: string; file: string; width: number; height: number },
): CanvasPickedElement {
  const clamped = clampChildRectToArtboard(raw.rect, artboard);
  return {
    artboardId: artboard.id,
    parentArtboardId: artboard.id,
    coordinateSpace: 'artboard-local',
    nodeKind: raw.nodeKind ?? 'element',
    file: artboard.file,
    selector: raw.selector,
    label: raw.label,
    text: raw.text,
    htmlHint: raw.htmlHint,
    rect: clamped,
  };
}

export function buildCanvasArtboardSrcdoc(
  rawHtml: string,
  options: {
    artboardId: string;
    baseHref: string;
  },
): string {
  const escapedBase = options.baseHref.replace(/"/g, '&quot;');
  const escapedId = JSON.stringify(options.artboardId);
  const bridge = `<base href="${escapedBase}" />
<script data-od-canvas-bridge="1">
(function(){
  if (window.__odCanvasBridgeInstalled) return;
  window.__odCanvasBridgeInstalled = true;
  var ARTBOARD_ID = ${escapedId};
  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return 'body';
    if (el.id) return '#' + CSS.escape(el.id);
    var parts = [];
    var cur = el;
    var depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement && depth < 5) {
      var seg = cur.tagName.toLowerCase();
      if (cur.classList && cur.classList.length > 0) {
        var cls = Array.prototype.slice.call(cur.classList, 0, 2)
          .filter(function(c){ return c && c.indexOf('tw-') !== 0; })
          .map(function(c){ return '.' + CSS.escape(c); }).join('');
        if (cls) seg += cls;
      }
      var parent = cur.parentElement;
      if (parent) {
        var siblings = Array.prototype.filter.call(parent.children, function(n){ return n.tagName === cur.tagName; });
        if (siblings.length > 1) {
          var idx = siblings.indexOf(cur) + 1;
          seg += ':nth-of-type(' + idx + ')';
        }
      }
      parts.unshift(seg);
      if (cur.id) break;
      cur = parent;
      depth += 1;
    }
    return parts.join(' > ') || 'body';
  }
  function describeElement(el) {
    if (!el || el.nodeType !== 1) return null;
    var rect = el.getBoundingClientRect();
    if (!rect || (rect.width < 1 && rect.height < 1)) return null;
    var tag = el.tagName.toLowerCase();
    var nodeKind = (tag === 'img' || tag === 'picture' || tag === 'svg' || tag === 'canvas')
      ? 'image'
      : (tag === 'iframe' || tag === 'body' ? 'page' : 'element');
    var cls = el.classList && el.classList.length ? '.' + el.classList[0] : '';
    var text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 140);
    var htmlHint = (el.outerHTML || '').replace(/\\s+/g, ' ').trim().slice(0, 240);
    var maxW = Math.max(1, window.innerWidth || Math.round(rect.right));
    var maxH = Math.max(1, window.innerHeight || Math.round(rect.bottom));
    var localX = Math.max(0, Math.min(maxW, Math.round(rect.left)));
    var localY = Math.max(0, Math.min(maxH, Math.round(rect.top)));
    var localW = Math.max(0, Math.min(maxW - localX, Math.round(rect.width)));
    var localH = Math.max(0, Math.min(maxH - localY, Math.round(rect.height)));
    return {
      artboardId: ARTBOARD_ID,
      parentArtboardId: ARTBOARD_ID,
      coordinateSpace: 'artboard-local',
      nodeKind: nodeKind,
      selector: buildSelector(el),
      label: el.id ? (tag + '#' + el.id) : (tag + cls),
      text: text,
      htmlHint: htmlHint,
      rect: {
        x: localX,
        y: localY,
        width: localW,
        height: localH
      }
    };
  }
  function checkTweaks() {
    var hasPanel = !!document.querySelector('.tw-panel, [data-od-tweaks]');
    window.parent.postMessage({ type: 'od-canvas:tweaks-status', artboardId: ARTBOARD_ID, available: hasPanel }, '*');
  }
  window.addEventListener('load', checkTweaks);
  setTimeout(checkTweaks, 250);
  window.addEventListener('message', function(ev) {
    var data = ev && ev.data;
    if (!data || typeof data !== 'object') return;
    if (data.artboardId !== ARTBOARD_ID) return;
    if (data.type === 'od-canvas:pick-at' || data.type === 'od-canvas:hover-at') {
      var el = document.elementFromPoint(data.x, data.y);
      if (!el || el === document.documentElement || el === document.body) {
        window.parent.postMessage({
          type: data.type === 'od-canvas:pick-at' ? 'od-canvas:element-picked' : 'od-canvas:element-hovered',
          artboardId: ARTBOARD_ID,
          element: null
        }, '*');
        return;
      }
      var info = describeElement(el);
      window.parent.postMessage({
        type: data.type === 'od-canvas:pick-at' ? 'od-canvas:element-picked' : 'od-canvas:element-hovered',
        artboardId: ARTBOARD_ID,
        element: info
      }, '*');
    } else if (data.type === 'od-canvas:toggle-tweaks') {
      var panel = document.querySelector('.tw-panel');
      if (panel) panel.classList.toggle('tw-hidden');
    }
  });
})();
</script>`;

  const headEnd = findRealTagEnd(rawHtml, HTML_TAG_PATTERNS.headOpen);
  if (headEnd >= 0) {
    return `${rawHtml.slice(0, headEnd)}\n${bridge}${rawHtml.slice(headEnd)}`;
  }
  const htmlEnd = findRealTagEnd(rawHtml, HTML_TAG_PATTERNS.htmlOpen);
  if (htmlEnd >= 0) {
    return `${rawHtml.slice(0, htmlEnd)}<head>${bridge}</head>${rawHtml.slice(htmlEnd)}`;
  }
  return `<!doctype html><html><head>${bridge}</head><body>${rawHtml}</body></html>`;
}
