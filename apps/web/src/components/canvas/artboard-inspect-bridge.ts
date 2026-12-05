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

export interface CanvasPickedElement {
  artboardId: string;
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
    var cls = el.classList && el.classList.length ? '.' + el.classList[0] : '';
    var text = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 140);
    var htmlHint = (el.outerHTML || '').replace(/\\s+/g, ' ').trim().slice(0, 240);
    return {
      artboardId: ARTBOARD_ID,
      selector: buildSelector(el),
      label: el.id ? (tag + '#' + el.id) : (tag + cls),
      text: text,
      htmlHint: htmlHint,
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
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

  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head([^>]*)>/i, `<head$1>\n${bridge}`);
  }
  if (/<html[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<html([^>]*)>/i, `<html$1><head>${bridge}</head>`);
  }
  return `<!doctype html><html><head>${bridge}</head><body>${rawHtml}</body></html>`;
}
