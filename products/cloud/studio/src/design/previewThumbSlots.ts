export const MAX_ACTIVE_THUMBS = 16;

// Keep a small buffer around the scroller so fractional edge movements do not churn live frames.
const EVICTION_MARGIN = 8;

export function offscreenDistance(element: HTMLElement, root: HTMLElement | null): number {
  const rect = element.getBoundingClientRect();
  const bounds = root?.getBoundingClientRect();
  return Math.max(
    0,
    Math.max(0, bounds?.top ?? 0) - rect.bottom,
    rect.top - Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight),
    Math.max(0, bounds?.left ?? 0) - rect.right,
    rect.left - Math.min(window.innerWidth, bounds?.right ?? window.innerWidth),
  );
}

type ThumbSlot = {
  // A scrolling container is temporarily ineligible for both grants and evictions.
  distance: () => number | null;
  hovered: boolean;
  onGrant: () => void;
  onEvict: () => void;
};

const active = new Map<string, ThumbSlot>();
const waiting = new Map<string, ThumbSlot>();

function farthestOutsideViewport() {
  let farthest = EVICTION_MARGIN;
  let victim: string | undefined;
  for (const [id, slot] of active) {
    const distance = slot.distance();
    if (distance !== null && distance > farthest) {
      farthest = distance;
      victim = id;
    }
  }
  return victim;
}

function grant(id: string, slot: ThumbSlot) {
  waiting.delete(id);
  active.set(id, slot);
  slot.onGrant();
}

// IntersectionObserver updates can trail scrollend. Recheck geometry even if a queued
// card has stayed intersecting and React has no new visibility state to commit.
export function retryThumbSlot(id: string) {
  const slot = waiting.get(id);
  if (!slot || slot.distance() !== 0) return;
  if (active.size >= MAX_ACTIVE_THUMBS) {
    const victimId = farthestOutsideViewport();
    if (victimId === undefined) return;
    const victim = active.get(victimId)!;
    active.delete(victimId);
    waiting.set(victimId, victim);
    victim.onEvict();
  }
  grant(id, slot);
}

export function requestThumbSlot(id: string, slot: ThumbSlot) {
  waiting.set(id, slot);
  retryThumbSlot(id);
}

export function releaseThumbSlot(id: string) {
  waiting.delete(id);
  if (!active.delete(id)) return;
  let next: string | undefined;
  for (const [key, slot] of waiting) {
    if (slot.distance() !== 0) continue;
    next ??= key;
    if (slot.hovered) {
      next = key;
      break;
    }
  }
  if (next !== undefined) grant(next, waiting.get(next)!);
}

export function updateThumbSlotHover(id: string, hovered: boolean) {
  const slot = waiting.get(id) ?? active.get(id);
  if (!slot) return;
  slot.hovered = hovered;
  if (hovered) retryThumbSlot(id);
}
