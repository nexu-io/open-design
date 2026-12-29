import { describe, expect, it } from 'vitest';
import { heroPrompt } from './heroDrawing';
import { readRemixSpec } from './gameSkins';

describe('hero drawing prompt', () => {
  it('keeps the side-view character prompt when a game says nothing', () => {
    expect(heroPrompt(' my orange cat ', 'Classic mine')).toBe(
      'A single game character for a 2D side-view arcade game: my orange cat. Side view facing right, full body, centered, '
      + 'flat cartoon style with bold dark outlines and bright colors, matching a "Classic mine" theme. '
      + 'One character only, no text, no ground, no shadow, on a transparent background.',
    );
  });

  it('follows the view and subject a game declares', () => {
    const ship = heroPrompt('a red rocket', 'Space', { view: 'top-down', subject: 'vehicle' });
    expect(ship).toContain('A single game vehicle for a 2D top-down arcade game');
    expect(ship).toContain('Top-down view from directly above, facing up, full body');
    expect(ship).toContain('One vehicle only');
    const car = heroPrompt('a neon car', 'Night', { view: 'rear', subject: 'vehicle' });
    expect(car).toContain('Seen from behind, facing away into the screen');
    const block = heroPrompt('a chocolate cookie', 'Moon', { subject: 'object' });
    expect(block).toContain('A single game object for a 2D side-view arcade game');
    expect(block).toContain('the whole object');
    expect(block).not.toContain('full body');
    expect(block).toContain('One object only');
    expect(heroPrompt('a guard', 'Fort', { view: 'front' })).toContain('Front view facing the viewer');
  });

  it('keeps a well-formed heroNoun only for a game with a replaceable picture', () => {
    const card = (remix: unknown) => ({ id: 'demo', remix: { skins: [], params: [], ...(remix as object) } }) as never;
    expect(readRemixSpec(card({ heroAsset: 'hero', heroNoun: 'flower' }))!.heroNoun).toBe('flower');
    expect(readRemixSpec(card({ heroAsset: 'hero', heroNoun: '<b>x</b>' }))!.heroNoun).toBeUndefined();
    expect(readRemixSpec(card({ heroAsset: 'hero' }))!.heroNoun).toBeUndefined();
  });

  it('reads view and subject from a card and drops unknown values', () => {
    const card = (heroAi: unknown) => ({ id: 'demo', remix: { skins: [], params: [], heroAsset: 'hero', heroAi } }) as never;
    expect(readRemixSpec(card({ enabled: true, view: 'top-down', subject: 'object' }))!.heroAi).toEqual({ enabled: true, view: 'top-down', subject: 'object' });
    expect(readRemixSpec(card({ enabled: true, view: 'isometric', subject: 'robot' }))!.heroAi).toEqual({ enabled: true });
  });
});
