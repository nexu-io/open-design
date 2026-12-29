import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readRemixSpec } from './gameSkins';

// Every built-in template that declares looks must ship them, and its game must read `?skin=`.
const games = path.resolve(__dirname, '../../../../templates/games');
const withLooks = readdirSync(games)
  .filter(id => existsSync(path.join(games, id, 'game.json')))
  .map(id => ({ id, card: JSON.parse(readFileSync(path.join(games, id, 'game.json'), 'utf8')) }))
  .filter(({ card }) => card.remix?.skins?.length > 1);

describe('built-in template looks', () => {
  it('finds the templates that declare looks', () => {
    expect(withLooks.length).toBeGreaterThan(1);
  });

  // Hosted templates (Gold Miner) keep their files in templates/game-edits and are checked there.
  for (const { id, card } of withLooks.filter(({ id }) => existsSync(path.join(games, id, 'index.html')))) {
    it(`${id}: every declared look is well formed and shipped`, () => {
      const template = readRemixSpec({ id, orientation: card.orientation, remix: card.remix })!;
      expect(template.skins.map(skin => skin.id)).toEqual(card.remix.skins.map((skin: { id: string }) => skin.id));
      expect(template.skins[0].id).toBe('original');
      for (const skin of template.skins) expect(existsSync(path.join(games, id, skin.thumb)), skin.thumb).toBe(true);

      const shipped = existsSync(path.join(games, id, 'skins')) ? readdirSync(path.join(games, id, 'skins')).sort() : [];
      expect(shipped).toEqual(template.skins.slice(1).map(skin => skin.id).sort());
      for (const look of shipped) {
        // A look only replaces pictures the original has, under the same name.
        for (const file of readdirSync(path.join(games, id, 'skins', look, 'assets'))) {
          expect(existsSync(path.join(games, id, 'assets', file)), `${look}/${file}`).toBe(true);
        }
      }
    });

    if (card.remix.heroAsset) {
      it(`${id}: the swappable hero and its ready-made heroes are shipped`, () => {
        const template = readRemixSpec({ id, orientation: card.orientation, remix: card.remix })!;
        expect(template.heroAsset).toBe(card.remix.heroAsset);
        for (const skin of template.skins) {
          expect(skin.hero && existsSync(path.join(games, id, skin.hero)), `${skin.id} hero`).toBe(true);
          expect(path.basename(skin.hero!).startsWith(`${card.remix.heroAsset}.`)).toBe(true);
          expect(skin.heroes?.length).toBe(2);
          for (const hero of skin.heroes ?? []) expect(existsSync(path.join(games, id, hero.src)), hero.src).toBe(true);
        }
        // The game swaps the hero when the panel sends og-asset with this name.
        expect(readFileSync(path.join(games, id, 'index.html'), 'utf8')).toContain(`"hero":{"file":"${path.basename(template.skins[0].hero!)}","name":"${card.remix.heroAsset}"`);
      });
    }

    if (card.remix.params?.length) {
      it(`${id}: every number the panel offers is read by the game`, () => {
        const template = readRemixSpec({ id, orientation: card.orientation, remix: card.remix })!;
        expect(template.params.map(param => param.id)).toEqual(card.remix.params.map((param: { id: string }) => param.id));
        const html = readFileSync(path.join(games, id, 'index.html'), 'utf8');
        for (const param of template.params) {
          expect(param.default, param.id).toBeGreaterThanOrEqual(param.min);
          expect(param.default, param.id).toBeLessThanOrEqual(param.max);
          // The adapter keeps OG_TUNE in step with og-tune; the game multiplies by it where the number is used.
          expect(html, param.id).toContain(`["${param.id}",${param.min},${param.max},${param.default}]`);
          expect(html, param.id).toContain(`OG_TUNE.${param.id}`);
        }
      });
    }

    if (card.remix.themeAi?.parts?.length) {
      it(`${id}: every picture an AI theme draws is read by the Studio and replaces a shipped file`, () => {
        const template = readRemixSpec({ id, orientation: card.orientation, remix: card.remix })!;
        expect(template.themeAi?.parts.map(part => part.asset)).toEqual(card.remix.themeAi.parts.map((part: { asset: string }) => part.asset));
        const html = readFileSync(path.join(games, id, 'index.html'), 'utf8');
        for (const part of template.themeAi!.parts) {
          const file = path.join(games, id, part.file!);
          expect(existsSync(file), part.file).toBe(true);
          // The adapter swaps a theme picture by its file name, so the file must be one it lists (or the hero).
          expect(html, part.asset).toContain(`"${path.basename(part.file!)}"`);
        }
      });
    }

    it(`${id}: the game reads the look from the address`, () => {
      expect(readFileSync(path.join(games, id, 'index.html'), 'utf8')).toMatch(/<script data-og-skin>[\s\S]*?get\("skin"\)[\s\S]*?<\/script>/);
    });
  }
});
