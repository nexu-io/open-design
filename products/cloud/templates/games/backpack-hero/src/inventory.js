import { ITEMS, PALETTE, RULES, TIERS, UI } from './config.js';
import { getSource, isUnlocked, planDrop, priceOf } from './game.js';
import { clamp, TAU } from './paint.js';

const { grid, shop } = UI;
const { cream, gold, dim, faint, green, red } = PALETTE;
const cellSize = grid.step - 4;
const tierFor = item => TIERS[item.tier - 1];
const cellOrigin = (x, y) => [grid.x + x * grid.step + 2, grid.y + y * grid.step + 2];

function cardSize(item) {
  const shape = ITEMS[item.type].footprint;
  return [
    Math.max(...shape.map(([dx]) => dx)) * grid.step + cellSize,
    Math.max(...shape.map(([, dy]) => dy)) * grid.step + cellSize,
  ];
}

export function createInventory(paint, art) {
  const { ctx, box, path, oval, gradient, glow, text, coin, star } = paint;

  function icon(type, x, y, size, rotation = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    if (type === 'tile') {
      const radius = size * .36;
      box(-radius, -radius, 2 * radius, 2 * radius, 4, '#516950', '#c0d095');
      ctx.setLineDash([2, 2]);
      box(-radius + 3, -radius + 3, 2 * radius - 6, 2 * radius - 6, 2, null, '#a7b780');
      ctx.setLineDash([]);
      path([[-radius * .44, 0], [radius * .44, 0]], cream, 1.7);
      path([[0, -radius * .44], [0, radius * .44]], cream, 1.7);
    } else {
      ctx.shadowColor = '#100906c0';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 2;
      art.sprite(ctx, type, 0, 0, size);
    }
    ctx.restore();
  }

  function lock(x, y) {
    ctx.beginPath();
    ctx.arc(x, y - 2, 4, Math.PI, 0);
    ctx.strokeStyle = '#866449'; ctx.lineWidth = 1.5; ctx.stroke();
    box(x - 5, y - 2, 10, 7, 2, '#77543b');
    oval(x, y + 1, 1, 1.2, '#2a1b13');
  }

  function satchel(game) {
    text('Backpack', 18, 338, 25, cream, 700, 'left', true);
    text(`${game.unlocked.length} / ${RULES.columns * RULES.rows} SLOTS`, 371, 339, 10, dim, 850, 'right');
    box(13, 354, 364, 200, 15, gradient(354, 200, '#82533a', '#462b21'), '#bd8a54', 1.4);
    ctx.save();
    box(15, 356, 360, 196, 13);
    ctx.clip();
    for (let i = 0; i < 430; i++) {
      const x = 16 + (i * 113.87) % 359;
      const y = 357 + (i * 71.39) % 194;
      oval(x, y, .4 + i % 3 * .3, .35, i % 2 ? '#e8ab7029' : '#2b170e50');
    }
    ctx.restore();
    ctx.setLineDash([3, 3.5]);
    box(20, 360, 350, 187, 11, null, '#e0ae788b', 1.15);
    ctx.setLineDash([]);
    box(74, 360, 242, 192, 9, '#271910', '#c28a514f');
    for (const x of [46, 344]) {
      box(x - 10, 355, 20, 198, 6, gradient(355, 198, '#604031', '#38231b'), '#b57c5559');
      box(x - 12, 428, 24, 34, 5, gradient(428, 34, '#f0bd72', '#8c582d'), '#51321c');
      box(x - 7, 433, 14, 24, 3, '#422a1c', '#cb8e49');
      path([[x, 438], [x, 449]], '#eab978', 2);
      for (const y of [373, 389, 511, 531]) {
        oval(x, y + 1, 2.4, 2.4, '#27170f');
        oval(x, y, 2, 2, '#bc8a56');
      }
    }
  }

  function slots(game) {
    for (let y = 0; y < RULES.rows; y++) {
      for (let x = 0; x < RULES.columns; x++) {
        const open = isUnlocked(game, x, y);
        const [px, py] = cellOrigin(x, y);
        box(px, py, cellSize, cellSize, 5, open ? gradient(py, cellSize, '#734b31', '#4c2e1d') : '#322219',
          open ? '#bd8b53' : '#563c29');
        if (!open) { lock(px + cellSize / 2, py + cellSize / 2); continue; }
        for (let i = 0; i < 4; i++) {
          const offset = (x + y * 2 + i * 9) % 29 + 7;
          path([[px + 4, py + offset], [px + 18, py + offset + i / 2], [px + 37, py + offset - 1]], '#e4b47b25');
        }
        for (const ox of [4, 38]) for (const oy of [4, 38]) oval(px + ox, py + oy, 1, 1, '#edba6f8d');
      }
    }
  }

  function cooldown(item, x, y, width, height, tint) {
    const pending = clamp(item.cooldown / ITEMS[item.type].cooldown);
    if (!pending) return;
    const cx = x + width / 2;
    const cy = y + height / 2;
    const end = -Math.PI / 2 + pending * TAU;
    ctx.save();
    box(x + 1, y + 1, width - 2, height - 2, 6);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.scale(width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, Math.SQRT2 + .04, -Math.PI / 2, end);
    ctx.closePath();
    ctx.fillStyle = '#170e0bb0';
    ctx.fill();
    ctx.restore();
    path([[cx, cy], [cx + Math.cos(end) * width * .46, cy + Math.sin(end) * height * .46]], tint + '9c', 1.1);
  }

  function itemCard(item, x, y, effects, { held = false, floating = false, battling = false } = {}) {
    const [width, height] = cardSize(item);
    const { color } = tierFor(item);
    const snap = effects.findLast(fx => fx.id === item.id && (fx.kind === 'place' || fx.kind === 'merge'));
    const use = effects.findLast(fx => fx.id === item.id && fx.kind !== 'place' && fx.kind !== 'merge');
    const t = snap ? clamp(snap.age / .29) : 1;
    const scale = 1 + (floating ? .09 : Math.sin(t * Math.PI * 2) * (1 - t) * .15);
    ctx.save();
    ctx.globalAlpha = held ? .22 : 1;
    ctx.translate(x + width / 2, y + height / 2 - (floating ? 5 : 0));
    ctx.scale(scale, scale);
    ctx.translate(-width / 2, -height / 2);
    if (floating) {
      ctx.shadowColor = '#110805d9'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 11;
    } else if (item.tier > 1) {
      ctx.shadowColor = color; ctx.shadowBlur = item.tier * 2.2;
    }
    box(0, 0, width, height, 6, gradient(0, height, '#573e2f', '#2c211a'), color, 1.2);
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    if (use) box(1, 1, width - 2, height - 2, 5, color + '34');
    glow(width / 2, height / 2, Math.min(width, height) * .65, color, .21);
    const rotation = width > height ? .72 : height > width ? -.55 : 0;
    icon(item.type, width / 2, height / 2, width === height ? width * .85 : Math.max(width, height) * .83, rotation);
    if (battling) cooldown(item, 0, 0, width, height, color);
    box(4, 4, 12, 12, 3, '#251912', color, .7);
    text(['I', 'II', 'III', 'IV'][item.tier - 1], 10, 10, 7, color, 900, 'center');
    if (item.tier === RULES.maxTier) star(width - 7, 7, 4, cream);
    ctx.restore();
  }

  function dropTarget(game, input) {
    const pointer = input.drag?.moved ? input.drag : null;
    const source = pointer?.source ?? input.selection;
    const cursor = pointer ? pointer.cell : input.cursor;
    if (!cursor || (!source && !input.keyboard)) return;
    const ax = cursor.x - (pointer?.offsetX ?? 0);
    const ay = cursor.y - (pointer?.offsetY ?? 0);
    const plan = source && planDrop(game, source, ax, ay, cursor.x, cursor.y);
    let positions = [[cursor.x, cursor.y]];
    if (plan?.kind === 'place') {
      positions = ITEMS[getSource(game, source).type].footprint.map(([dx, dy]) => [ax + dx, ay + dy]);
    } else if (plan?.kind === 'merge') {
      const item = plan.target;
      positions = ITEMS[item.type].footprint.map(([dx, dy]) => [item.x + dx, item.y + dy]);
    }
    const tint = plan?.kind === 'merge' || !source ? gold : plan ? green : red;
    ctx.save();
    ctx.shadowColor = tint;
    ctx.shadowBlur = 8;
    for (const [x, y] of positions) {
      const [px, py] = cellOrigin(x, y);
      box(px, py, cellSize, cellSize, 5, tint + '42', tint, 1.8);
    }
    ctx.restore();
  }

  function sparks(effect) {
    const { kind, age, life } = effect;
    if (kind !== 'merge' && kind !== 'unlock' && kind !== 'place') return;
    const merge = kind === 'merge';
    const [px, py] = cellOrigin(effect.x, effect.y);
    const [w, h] = merge ? cardSize(effect) : [cellSize, cellSize];
    const x = px + w / 2;
    const y = py + h / 2;
    const t = clamp(age / life);
    ctx.save();
    ctx.globalAlpha = 1 - t;
    if (merge) {
      const radius = 9 + 59 * (1 - (1 - t) ** 3);
      glow(x, y, radius + 10, '#ffc258', .7 * (1 - t));
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.strokeStyle = '#ffe392'; ctx.lineWidth = 4 * (1 - t) + .5; ctx.stroke();
      star(x, y, 31 * (1 - t), '#fff3bb', t);
    }
    const count = merge ? 19 : 7;
    for (let i = 0; i < count; i++) {
      const angle = i * 2.4;
      const radius = 12 + (16 + i % 5 * (merge ? 16 : 4)) * t;
      star(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius,
        (merge ? 5 : 3) * (1 - t), merge ? (i % 2 ? gold : cream) : green, angle + t);
    }
    ctx.restore();
  }

  function market(game, input) {
    text('TRAIL SHOP', 18, 562, 9, gold, 850);
    const hint = game.phase === 'battle' ? 'Gear fires automatically' : input.message || 'Drag gear into the pack';
    text(hint, 372, 562, 9, dim, 700, 'right');
    game.offers.forEach((item, index) => {
      const x = shop.x + index * shop.step;
      const y = shop.y;
      const selected = input.selection?.kind === 'shop' && input.selection.index === index;
      const held = input.drag?.moved && input.drag.source?.kind === 'shop' && input.drag.source.index === index;
      box(x, y, shop.width, shop.height, 7, gradient(y, shop.height, '#563a29', '#35251e'), selected ? gold : '#906038');
      if (!item) {
        text('SOLD', x + shop.width / 2, y + 27, 10, faint, 800, 'center');
        return;
      }
      const { name, color } = tierFor(item);
      const price = priceOf(item);
      ctx.save();
      if (held) ctx.globalAlpha = .28;
      box(x + 5, y + 6, 34, 42, 5, '#2a2018', item.type === 'tile' ? '#89a675' : color + '88');
      icon(item.type, x + 22, y + 27, 33);
      ctx.restore();
      text(ITEMS[item.type].name, x + 44, y + 16, 9.5, cream, 800);
      if (item.type !== 'tile') text(name.toUpperCase(), x + 44, y + 29, 7, color, 850);
      coin(x + 48, y + 42, 3.7);
      text(price, x + 55, y + 42, 9, game.coins >= price ? gold : red, 850);
    });
  }

  return function drawInventory(game, input, effects) {
    satchel(game);
    slots(game);
    for (const item of game.inventory) {
      const [x, y] = cellOrigin(item.x, item.y);
      const held = input.drag?.moved && input.drag.source?.id === item.id;
      itemCard(item, x, y, effects, { held, battling: game.phase === 'battle' });
    }
    dropTarget(game, input);
    market(game, input);
    for (const effect of effects) sparks(effect);
    if (!input.drag?.moved) return;
    const drag = input.drag;
    const item = getSource(game, drag.source);
    if (!item) return;
    if (item.type === 'tile') {
      glow(drag.x, drag.y, 27, '#130a06', .8);
      icon('tile', drag.x, drag.y - 5, 43);
      return;
    }
    itemCard(item, drag.x - drag.offsetX * grid.step - cellSize / 2,
      drag.y - drag.offsetY * grid.step - cellSize / 2, [], { floating: true });
  };
}
