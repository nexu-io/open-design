// Default placement for the OpenSkydive compact orb.
// The orb docks at the bottom-right corner by default. When that corner holds an
// interactive control (e.g. the Agent composer on the canvas page), it shifts to
// the nearest spot that keeps a gap from every control. Leaving a side panel
// sideways is preferred over sliding up inside it, so the orb ends up next to the
// panel rather than on top of its content.

export interface OrbRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface OrbOffset {
  dx: number;
  dy: number;
}

export interface OrbPlacementInput {
  /** Orb rect at its CSS default dock (no offset applied). */
  base: OrbRect;
  /** Rects of interactive controls currently on screen. */
  obstacles: OrbRect[];
  /** Minimum gap kept between the orb and any control. */
  gap?: number;
  step?: number;
  /** Vertical moves cost this many times more than horizontal moves. */
  verticalWeight?: number;
}

export const ORB_OBSTACLE_SELECTOR = [
  'textarea',
  'input:not([type="hidden"])',
  'select',
  'button',
  'a[href]',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[role="button"]',
  '[role="textbox"]',
  '[role="combobox"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="slider"]',
  '[role="scrollbar"]',
  '[role="separator"]',
  '.otv-agent-composer-box',
].join(',');

const VIEWPORT_MARGIN = 8;

function hits(rect: OrbRect, obstacles: OrbRect[], gap: number): boolean {
  for (const o of obstacles) {
    if (
      rect.left < o.right + gap &&
      rect.right > o.left - gap &&
      rect.top < o.bottom + gap &&
      rect.bottom > o.top - gap
    ) {
      return true;
    }
  }
  return false;
}

/** Returns how far to move the orb left (dx) and up (dy) from its default dock. */
export function computeOrbOffset({
  base,
  obstacles,
  gap = 8,
  step = 4,
  verticalWeight = 10,
}: OrbPlacementInput): OrbOffset {
  const relevant = obstacles.filter((o) => o.right > o.left && o.bottom > o.top);
  const at = (dx: number, dy: number): OrbRect => ({
    left: base.left - dx,
    right: base.right - dx,
    top: base.top - dy,
    bottom: base.bottom - dy,
  });
  if (!hits(at(0, 0), relevant, gap)) return { dx: 0, dy: 0 };

  const maxDx = Math.max(0, base.left - VIEWPORT_MARGIN);
  const maxDy = Math.max(0, base.top - VIEWPORT_MARGIN);
  let best: OrbOffset | null = null;
  let bestCost = Infinity;
  for (let dy = 0; dy <= maxDy; dy += step) {
    const rowCost = dy * verticalWeight;
    if (rowCost >= bestCost) break;
    for (let dx = 0; dx <= maxDx; dx += step) {
      const cost = rowCost + dx;
      if (cost >= bestCost) break;
      if (!hits(at(dx, dy), relevant, gap)) {
        best = { dx, dy };
        bestCost = cost;
        break;
      }
    }
  }
  // Nothing clear on screen: keep the default dock instead of jumping to a corner.
  return best ?? { dx: 0, dy: 0 };
}

/**
 * Collects rects of fixed on-screen controls (composer, toolbars, sidebars). Skips the HUD
 * itself, pannable canvas content and anything inside a scrolling list or gallery: those
 * move under the orb anyway, and chasing them would make it jump around.
 */
export function collectOrbObstacles(hud: Element | null, doc: Document = document): OrbRect[] {
  const out: OrbRect[] = [];
  const view = doc.defaultView;
  const vw = view?.innerWidth ?? 0;
  const vh = view?.innerHeight ?? 0;
  const scrolls = new Map<Element, boolean>();
  const isScroller = (el: Element): boolean => {
    let cached = scrolls.get(el);
    if (cached === undefined) {
      const style = view?.getComputedStyle(el);
      const overflows = (v: string | undefined) => v === 'auto' || v === 'scroll' || v === 'overlay';
      cached =
        (overflows(style?.overflowY) && el.scrollHeight > el.clientHeight + 1) ||
        (overflows(style?.overflowX) && el.scrollWidth > el.clientWidth + 1);
      scrolls.set(el, cached);
    }
    return cached;
  };
  const inScroller = (el: Element): boolean => {
    for (let p = el.parentElement; p && p !== doc.body && p !== doc.documentElement; p = p.parentElement) {
      if (isScroller(p)) return true;
    }
    return false;
  };
  for (const el of doc.querySelectorAll(ORB_OBSTACLE_SELECTOR)) {
    if (hud && hud.contains(el)) continue;
    // Canvas nodes pan with the viewport; avoiding them would make the orb chase the canvas.
    if (el.closest('.react-flow__viewport')) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
    const style = view?.getComputedStyle(el);
    if (style && (style.visibility === 'hidden' || style.pointerEvents === 'none')) continue;
    if (inScroller(el)) continue;
    out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return out;
}
