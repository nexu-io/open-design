import { describe, expect, it } from 'vitest';
import {
  GAME_PIXEL_AVATAR_IDS,
  PIXEL_AVATAR_LABELS,
  PIXEL_SPRITES,
  PLAYFUL_CHARACTER_AVATAR_IDS,
  pixelSpriteRects,
  pixelSpriteViewBox,
} from '../../../../shared/game-pixel-sprites';
import { assignUniquePixelAvatars, pixelAvatarForSeed } from './htmlCommunityVisuals';

describe('htmlCommunityVisuals playful pixel avatars', () => {
  it('defines valid 16x16 pixel sprites and square viewBoxes for all 24 avatars and 22 playful characters', () => {
    expect(GAME_PIXEL_AVATAR_IDS).toHaveLength(24);
    expect(PLAYFUL_CHARACTER_AVATAR_IDS).toHaveLength(22);
    expect(PLAYFUL_CHARACTER_AVATAR_IDS).not.toContain('arcade');
    expect(PLAYFUL_CHARACTER_AVATAR_IDS).not.toContain('mimic');

    for (const id of GAME_PIXEL_AVATAR_IDS) {
      expect(PIXEL_AVATAR_LABELS[id]?.trim().length).toBeGreaterThan(0);

      const spec = PIXEL_SPRITES[id];
      expect(spec.rows).toHaveLength(16);
      for (const row of spec.rows) {
        expect([...row]).toHaveLength(16);
        for (const ch of row) {
          if (ch !== '.') {
            expect(spec.palette[ch]).toMatch(/^#[0-9a-f]{6}$/i);
          }
        }
      }

      const rects = pixelSpriteRects(id);
      expect(rects.length).toBeGreaterThan(0);

      const parts = pixelSpriteViewBox(id).split(/\s+/).map(Number);
      expect(parts).toHaveLength(4);
      expect(parts.every(Number.isFinite)).toBe(true);
      expect(parts[2]).toBeGreaterThan(0);
      expect(parts[2]).toBe(parts[3]);
    }
  });

  it('assigns 22 collision-free playful character sprites without repeating or picking inanimate objects', () => {
    const authors = Array.from({ length: 22 }, (_, index) => `creator-${index + 1}`);
    const firstPass = assignUniquePixelAvatars(authors);
    const secondPass = assignUniquePixelAvatars(authors);

    expect(firstPass.size).toBe(22);
    const assignedIds = Array.from(firstPass.values()).map(spec => spec.avatarId);
    expect(new Set(assignedIds).size).toBe(22);
    for (const avatarId of assignedIds) {
      expect(PLAYFUL_CHARACTER_AVATAR_IDS).toContain(avatarId);
      expect(avatarId).not.toBe('arcade');
      expect(avatarId).not.toBe('mimic');
    }

    // Deterministic output for identical input order
    for (const author of authors) {
      expect(firstPass.get(author)).toEqual(secondPass.get(author));
      expect(PLAYFUL_CHARACTER_AVATAR_IDS).toContain(pixelAvatarForSeed(author).avatarId);
    }
  });
});
