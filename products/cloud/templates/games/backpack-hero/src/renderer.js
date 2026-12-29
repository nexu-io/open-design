import { PALETTE, VIEW } from './config.js';
import { loadArt } from './art.js';
import { createArena } from './arena.js';
import { createInventory } from './inventory.js';
import { createPaint } from './paint.js';

const lifetimes = {
  slash: .25, arrow: .22, frost: .28, guard: .48, heal: .38,
  enemyAttack: .42, enemyHit: .72, heroHit: .72, healed: .82, enemyDown: .57,
  place: .32, merge: .84, unlock: .62,
};

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const paint = createPaint(ctx);
  const art = loadArt();
  const drawArena = createArena(paint, art);
  const drawInventory = createInventory(paint, art);
  const effects = [];
  let clock = 0;
  let sequence = 0;

  return {
    draw(game, input, dt, frozen = false) {
      if (game.state !== 'paused' && !frozen) {
        clock = (clock + dt) % 3600;
        for (const effect of effects) effect.age += dt;
        for (let i = effects.length - 1; i >= 0; i--) {
          if (effects[i].age >= effects[i].life) effects.splice(i, 1);
        }
      }
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.setTransform(width / VIEW.width, 0, 0, height / VIEW.height, 0, 0);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const { box, text, coin, gradient } = paint;
      box(0, 0, VIEW.width, VIEW.height, 0, gradient(0, VIEW.height, '#30231a', '#1d1511'));
      text('Backpack Hero', 16, 23, 19, PALETTE.cream, 700, 'left', true);
      coin(22, 43, 5);
      text(game.coins, 33, 43, 11, PALETTE.gold, 850);
      text(`SCORE ${game.score}`, 67, 43, 9, PALETTE.dim, 800);
      drawArena(game, effects, clock);
      drawInventory(game, input, effects);
    },
    clear() { effects.length = 0; },
    event(event) {
      const life = event.boss ? .9 : lifetimes[event.kind];
      if (life) effects.push({ ...event, age: 0, life, sequence: sequence++ });
    },
  };
}
