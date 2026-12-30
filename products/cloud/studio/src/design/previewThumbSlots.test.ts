import { afterEach, expect, it, vi } from 'vitest';
import {
  MAX_ACTIVE_THUMBS, releaseThumbSlot, requestThumbSlot, retryThumbSlot, updateThumbSlotHover,
} from './previewThumbSlots';

const mounted = new Set<number>();
const cards = Array.from({ length: 40 }, (_, index) => ({
  id: String(index),
  distance: vi.fn<() => number | null>(() => 0),
  hovered: false,
  onEvict: vi.fn(() => mounted.delete(index)),
  onGrant: vi.fn(() => {
    mounted.add(index);
    expect(mounted.size).toBeLessThanOrEqual(16);
  }),
}));

function request(count: number) {
  for (const card of cards.slice(0, count)) requestThumbSlot(card.id, card);
}

afterEach(() => {
  for (const card of cards) {
    card.distance.mockReturnValue(null);
    card.hovered = false;
  }
  for (const card of cards) {
    releaseThumbSlot(card.id);
    card.distance.mockReturnValue(0);
  }
  mounted.clear();
  vi.clearAllMocks();
});

it('reuses the farthest fully offscreen slot first, including when the waiter was already queued', () => {
  request(18);
  cards[0].distance.mockReturnValue(40);
  cards[5].distance.mockReturnValue(400);
  retryThumbSlot('16');
  expect(cards[5].onEvict).toHaveBeenCalledOnce();
  expect(mounted.has(0)).toBe(true);
  expect(mounted.has(16)).toBe(true);
  retryThumbSlot('17');
  expect(cards[0].onEvict).toHaveBeenCalledOnce();
  expect(mounted.size).toBe(16);
});

it('never exceeds 16 mounts and keeps visible frames even when a queued card is hovered', () => {
  expect(MAX_ACTIVE_THUMBS).toBe(16);
  request(40);
  updateThumbSlotHover('31', true);
  expect([...mounted]).toEqual(Array.from({ length: 16 }, (_, i) => i));
  mounted.delete(0);
  releaseThumbSlot('0');
  expect(mounted.has(31)).toBe(true);
  for (let i = 1; i < 16; i++) {
    cards[i].distance.mockReturnValue(120);
    retryThumbSlot(String(i + 15));
    expect(mounted.size).toBe(16);
  }
});

it('does not oscillate across the edge buffer or during a scroll burst', () => {
  request(17);
  for (const distance of [null, 0, 4, 0, 2, null, 6]) {
    cards[0].distance.mockReturnValue(distance);
    retryThumbSlot('16');
  }
  expect(cards[0].onEvict).not.toHaveBeenCalled();
  cards[0].distance.mockReturnValue(100);
  retryThumbSlot('16');
  cards[0].distance.mockReturnValue(0);
  for (const distance of [0, 4, 0, 4, 0]) {
    cards[16].distance.mockReturnValue(distance);
    retryThumbSlot('0');
  }
  expect(cards[0].onEvict).toHaveBeenCalledOnce();
  expect(cards[16].onGrant).toHaveBeenCalledOnce();
  expect(cards[16].onEvict).not.toHaveBeenCalled();
});

it('skips stale offscreen waiters when a visible card can use a released slot', () => {
  request(18);
  cards[16].distance.mockReturnValue(30);
  mounted.delete(3);
  releaseThumbSlot('3');
  expect(mounted.has(17)).toBe(true);
  expect(mounted.has(16)).toBe(false);
});
