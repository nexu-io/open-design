import { GOODS, PALETTE, RULES } from './config.js';

const TAU = Math.PI * 2;
const WIDTH = RULES.width;
const systemFont = 'system-ui, sans-serif';

function rounded(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function ellipse(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, x2, y2, colors) {
  const g = ctx.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}

function lettering(ctx, value, x, y, size, color, weight = 800, spacing = 0) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${systemFont}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.letterSpacing = `${spacing}px`;
  ctx.fillText(value, x, y);
  ctx.restore();
}

function sparkle(ctx, x, y, size, color) {
  polygon(ctx, [[x, y - size], [x + size * .22, y - size * .24], [x + size, y],
    [x + size * .22, y + size * .24], [x, y + size], [x - size * .22, y + size * .24],
    [x - size, y], [x - size * .22, y - size * .24]], color);
}

function plush(ctx, bunny, colors, ink) {
  const [light, mid, dark] = colors;
  const fur = gradient(ctx, -18, -25, 18, 27, [light, mid, dark]);
  if (bunny) {
    ellipse(ctx, -9, -22, 6.8, 17, fur, -.22);
    ellipse(ctx, 9, -22, 6.8, 17, fur, .22);
    ellipse(ctx, -9, -24, 2.8, 10, '#fac4be', -.22);
    ellipse(ctx, 9, -24, 2.8, 10, '#fac4be', .22);
  } else {
    ellipse(ctx, -13, -17, 8, 8, fur);
    ellipse(ctx, 13, -17, 8, 8, fur);
    ellipse(ctx, -13, -17, 4, 4, dark);
    ellipse(ctx, 13, -17, 4, 4, dark);
  }
  ellipse(ctx, 0, 11, 15, 18, fur);
  ellipse(ctx, -12, 21, 7, 7, fur);
  ellipse(ctx, 12, 21, 7, 7, fur);
  ellipse(ctx, 0, -7, 19, 15, fur);
  ellipse(ctx, -7, -9, 1.8, 2.3, ink);
  ellipse(ctx, 7, -9, 1.8, 2.3, ink);
  ellipse(ctx, 0, -2, 7, 4.5, light);
  ellipse(ctx, 0, -3.2, 2.5, 1.8, ink);
  ellipse(ctx, -11, -3, 2.8, 1.5, '#f99c9d');
  ellipse(ctx, 11, -3, 2.8, 1.5, '#f99c9d');
  polygon(ctx, [[-8, 6], [0, 9], [8, 6], [7, 15], [0, 12], [-7, 15]], bunny ? '#fa919b' : '#ad4358');
  ellipse(ctx, 0, 10.5, 2.5, 2.8, '#fff0cc');
}

function emblem(ctx, shape, ink) {
  if (shape === 'bag') {
    ellipse(ctx, -3, 5, 8, 5, '#f0a32c', -.48);
    ellipse(ctx, 3, 7, 7, 4, '#ffd36b', .35);
  } else if (shape === 'jar') {
    ellipse(ctx, -3, 5, 4, 4, '#ee5866');
    ellipse(ctx, 4, 7, 4, 4, '#b93756');
    ellipse(ctx, 0, 1, 4, 1.6, '#488e64', -.45);
  } else if (shape === 'box') {
    ellipse(ctx, 0, 6, 7, 6, '#c28a65', -.3);
    for (const [x, y] of [[-3, 4], [2, 3], [0, 8], [4, 7]]) ellipse(ctx, x, y, 1.2, 1.2, '#654156');
  } else if (shape === 'bottle') {
    ellipse(ctx, 0, 6, 7, 3, ink, -.55);
  } else if (shape === 'carton') {
    ellipse(ctx, 0, 6, 3.8, 4.6, '#75abe8');
    polygon(ctx, [[-3, 5], [0, -.4], [3, 5]], '#75abe8');
  } else {
    for (const [x, y, r] of [[-4, 8, 2.1], [2, 4, 2.7], [6, 8, 1.2]]) ellipse(ctx, x, y, r, r, ink);
  }
}

function drawProduct(ctx, item) {
  const { shape, colors, ink, label } = GOODS[item];
  const [light, mid, dark] = colors;
  if (shape === 'bear' || shape === 'bunny') {
    plush(ctx, shape === 'bunny', colors, ink);
    return;
  }

  const wrapper = gradient(ctx, -23, -22, 24, 7, [dark, light, mid, dark]);
  const foil = gradient(ctx, 0, -31, 0, -17, ['#fff4eb', mid, dark]);
  const paper = gradient(ctx, -18, -14, 20, 15, ['#fff9e8', light]);
  const isBag = shape === 'bag';
  const bottle = shape === 'bottle';
  if (isBag) {
    rounded(ctx, -18, -30, 36, 58, 8, wrapper);
    rounded(ctx, -19, -31, 38, 6, 2, foil);
    rounded(ctx, -19, 23, 38, 6, 2, mid);
    for (let x = -15; x <= 15; x += 5) {
      rounded(ctx, x, -30, 1, 4, .5, '#ffffff57');
      rounded(ctx, x, 24, 1, 4, .5, '#8b433c42');
    }
  } else if (shape === 'can') {
    rounded(ctx, -15, -25, 30, 53, 6, wrapper);
    ellipse(ctx, 0, -24, 14.6, 5, '#f7dce8');
    ellipse(ctx, 0, -24.5, 10, 2.8, '#a581a2');
    rounded(ctx, -4, -26, 8, 2, 1, '#fff4ef');
    rounded(ctx, -14, 24, 28, 3, 1.4, '#f7c3de');
  } else if (shape === 'carton') {
    polygon(ctx, [[-16, -15], [-11, -27], [12, -27], [17, -14]], light);
    polygon(ctx, [[-13, -27], [12, -27], [12, -31], [-13, -31]], mid);
    rounded(ctx, -16, -16, 33, 44, 2, wrapper);
    polygon(ctx, [[10, -15], [17, -15], [17, 26], [10, 28]], '#5776bf88');
    ellipse(ctx, -2, -21, 4, 2.3, '#fffdf1');
  } else if (shape === 'box') {
    rounded(ctx, -16, -24, 32, 52, 2.5, wrapper);
    polygon(ctx, [[-16, -22], [-11, -27], [16, -27], [16, -22]], light);
    polygon(ctx, [[10, -23], [16, -27], [16, 26], [10, 28]], '#67449799');
  } else {
    rounded(ctx, bottle ? -12 : -17, bottle ? -22 : -18, bottle ? 24 : 34, bottle ? 50 : 46, 8, wrapper);
    rounded(ctx, bottle ? -7 : -16, bottle ? -33 : -26, bottle ? 14 : 32, 11, 2, foil);
    if (!bottle) {
      for (let x = -12; x < 15; x += 4) rounded(ctx, x, -25, 1.3, 7, .5, '#ffffff55');
    }
  }
  const labelWidth = bottle ? 21 : 28;
  rounded(ctx, -labelWidth / 2, -12, labelWidth, 29, shape === 'carton' ? 3 : 6, paper);
  lettering(ctx, label, 0, -5, bottle ? 7 : 7.6, ink, 950, .18);
  emblem(ctx, shape, ink);
  rounded(ctx, bottle ? -9 : -12, -16, 2.5, 29, 1.2, '#fff9e744');
}

function productCache() {
  return Object.fromEntries(Object.keys(GOODS).map(item => {
    const sprite = document.createElement('canvas');
    sprite.width = 120;
    sprite.height = 156;
    const ctx = sprite.getContext('2d');
    ctx.translate(60, 80);
    ctx.scale(2, 2);
    drawProduct(ctx, item);
    return [item, sprite];
  }));
}

function product(ctx, sprite, x, y, scale = 1, angle = 0, shadow = true) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (shadow) ellipse(ctx, 0, 27, 21, 4.5, '#1d13289e');
  ctx.rotate(angle);
  ctx.drawImage(sprite, -30, -40, 60, 78);
  ctx.restore();
}

function dust(ctx, time, height) {
  for (let i = 0; i < 25; i++) {
    const x = (i * 79 + 13) % WIDTH + Math.sin(time + i) * 8;
    const y = (i * 51.7 + height - (time * (5 + i % 4)) % height) % height;
    ctx.globalAlpha = .12 + (i % 4) * .065;
    if (i % 4 === 0) sparkle(ctx, x, y, 1.3 + i % 3, PALETTE.ivory);
    else ellipse(ctx, x, y, 1.1, 1.1, PALETTE.gold);
  }
  ctx.globalAlpha = 1;
}

export function rackLayout(board) {
  const rows = Math.ceil(board.length / 2);
  const pitch = rows === 4 ? 97 : 120;
  const h = rows === 4 ? 82 : 97;
  const top = rows === 4 ? 172 : 181;
  return board.map((_, i) => ({
    x: 26 + i % 2 * 174, y: top + Math.floor(i / 2) * pitch, w: 164, h,
  }));
}

export function slotCenter(rack, slot) {
  return { x: rack.x + 31 + slot * 51, y: rack.y + rack.h - 38 };
}

export function hitSlot(board, x, y) {
  const layout = rackLayout(board);
  for (const [shelf, rack] of layout.entries()) {
    if (x < rack.x + 5 || x >= rack.x + rack.w - 5 || y < rack.y + 4 || y > rack.y + rack.h + 4) continue;
    return { shelf, slot: Math.floor((x - rack.x - 5) / 51.5) };
  }
  return null;
}

function drawCabinet(ctx, racks, time) {
  const top = racks[0].y - 34;
  const last = racks.at(-1);
  const bottom = last.y + last.h + 13;
  ellipse(ctx, 195, bottom + 11, 169, 19, '#22162859');
  rounded(ctx, 27, bottom - 4, 19, 15, 4, '#563a46');
  rounded(ctx, WIDTH - 46, bottom - 4, 19, 15, 4, '#563a46');
  ctx.save();
  ctx.shadowColor = '#21172485';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 9;
  rounded(ctx, 15, top, 360, bottom - top, 19, gradient(ctx, 16, top, 370, bottom, ['#dfab8b', '#a56967', '#61415a']));
  ctx.restore();
  rounded(ctx, 20, top + 5, 350, bottom - top - 10, 15, gradient(ctx, 0, top, 0, bottom, ['#69465b', '#513b53', '#392938']));
  rounded(ctx, 23, top + 25, 344, 2, 1, '#f6c09e62');
  rounded(ctx, 158, top + 7, 74, 15, 7, '#432f44', '#aa7278');
  lettering(ctx, 'THE MARKET', 195, top + 14.5, 7.2, '#ffe2b3', 850, 1.1);
  for (const x of [35, 355]) {
    const glow = .45 + Math.sin(time * 2 + x) * .12;
    ellipse(ctx, x, top + 15, 3.5, 3.5, `rgba(255, 192, 133, ${glow})`);
    ellipse(ctx, x, top + 14.6, 1.2, 1.2, '#fff0c6');
  }
}

function drawShelf(ctx, rack, number) {
  const { x, y, w, h } = rack;
  rounded(ctx, x, y, w, h + 6, 9, '#2b2030');
  rounded(ctx, x + 2, y + 2, w - 4, h, 7, gradient(ctx, x, y, x, y + h, PALETTE.backing));
  rounded(ctx, x + 7, y + 4, w - 14, 2, 1, '#ffdda55c');
  polygon(ctx, [[x + 3, y + h - 15], [x + w - 3, y + h - 15], [x + w - 1, y + h - 4],
    [x + 1, y + h - 4]], '#b97a70');
  for (let slot = 0; slot < RULES.slots; slot++) {
    const point = slotCenter(rack, slot);
    rounded(ctx, point.x - 22, y + 10, 44, h - 21, 9, '#23152522');
    ellipse(ctx, point.x, y + h - 11, 18, 3, '#ffcf9b23');
  }
  rounded(ctx, x, y + h - 6, w, 12, 4, gradient(ctx, x, y + h - 6, x, y + h + 6, PALETTE.wood));
  rounded(ctx, x + 4, y + h - 5, w - 8, 1.1, .5, '#ffd6ab9e');
  rounded(ctx, x + w / 2 - 10, y + h - 4, 20, 8, 2, '#f0c59b');
  lettering(ctx, String(number).padStart(2, '0'), x + w / 2, y + h - .2, 5.8, '#674051', 750, .7);
}

export class ShelfRenderer {
  effects = [];
  shake = 0;
  time = 0;
  offset = 0;
  height = RULES.height;
  reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(canvas, hero) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.hero = hero.getContext('2d');
    this.sprites = productCache();
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(rect.width * ratio);
    this.canvas.height = Math.round(rect.height * ratio);
    this.scale = this.canvas.width / WIDTH;
    this.height = this.canvas.height / this.scale;
    this.offset = (this.height - RULES.height) / 2;
  }

  point(event, rect) {
    const scale = WIDTH / rect.width;
    return { x: (event.clientX - rect.left) * scale, y: (event.clientY - rect.top) * scale - this.offset };
  }

  reset() {
    this.effects.length = 0;
    this.shake = 0;
  }

  event(event, board) {
    if (event.type !== 'match') return;
    const rack = rackLayout(board)[event.shelf];
    const x = rack.x + rack.w / 2;
    const y = rack.y + rack.h * .5;
    const colors = GOODS[event.item].colors;
    this.effects.push({ type: 'text', x, y, life: 1, duration: 1, points: event.points, combo: event.combo });
    if (this.reduced) return;
    this.shake = Math.min(5.5, 1.4 + event.combo);
    this.effects.push({ type: 'flash', x, y, life: .34, duration: .34 });
    for (let i = 0; i < 20; i++) {
      const angle = i * 2.4 + Math.random() * .3;
      const speed = 44 + Math.random() * 115;
      const duration = .35 + Math.random() * .45;
      this.effects.push({
        type: 'particle', x: x + (i % 3 - 1) * 38, y,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40,
        size: 1.4 + Math.random() * 3, life: duration, duration, color: colors[i % 2], star: i % 4 === 0,
      });
    }
  }

  backdrop() {
    const ctx = this.ctx;
    const h = this.height;
    ctx.fillStyle = gradient(ctx, 0, 0, WIDTH, h, ['#e2a495', '#895e80', '#392943']);
    ctx.fillRect(0, 0, WIDTH, h);
    const img = this.background;
    if (img.naturalWidth) {
      const scale = Math.max(WIDTH / img.naturalWidth, h / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const imageHeight = img.naturalHeight * scale;
      ctx.drawImage(img, (WIDTH - w) / 2, (h - imageHeight) / 2, w, imageHeight);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, ['#36213aed', '#70475981', '#3c294b9e', '#241728f2']);
    ctx.fillRect(0, 0, WIDTH, h);
    const light = ctx.createRadialGradient(195, h * .34, 0, 195, h * .34, 273);
    light.addColorStop(0, '#ffcc9170');
    light.addColorStop(1, '#ffcc9100');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, WIDTH, h);
    dust(ctx, this.time, h);
  }

  draw(game, input, dt) {
    if (!this.scale) return;
    const ctx = this.ctx;
    if (!this.reduced) this.time += dt;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.backdrop();
    ctx.save();
    this.shake = Math.max(0, this.shake - dt * 27);
    ctx.translate(Math.sin(this.time * 108) * this.shake, this.offset + Math.cos(this.time * 91) * this.shake * .6);
    const racks = rackLayout(game.board);
    drawCabinet(ctx, racks, this.time);
    racks.forEach((rack, shelf) => {
      drawShelf(ctx, rack, shelf + 1);
      for (const [slot, item] of game.board[shelf].entries()) {
        const point = slotCenter(rack, slot);
        const isCell = cell => cell?.shelf === shelf && cell.slot === slot;
        const source = isCell(input.drag?.from) || isCell(input.selected);
        const target = isCell(input.hover) && !item;
        const hint = isCell(input.hint?.from) || isCell(input.hint?.to);
        if (source || target || hint || isCell(input.cursor)) {
          const pulse = .65 + .28 * Math.sin(this.time * 7);
          ctx.save();
          ctx.globalAlpha = hint ? pulse : 1;
          ctx.lineWidth = 1.7;
          rounded(ctx, point.x - 22, rack.y + 7, 44, rack.h - 14, 8,
            target || hint ? '#ffe0a850' : '#fff5df18', target ? '#a7ffe0' : PALETTE.gold);
          ctx.restore();
        }
        if (item && !isCell(input.drag?.from)) {
          const bob = game.phase === 'title' ? Math.sin(this.time * 2.2 + shelf + slot) * 2.5 : 0;
          product(ctx, this.sprites[item], point.x, point.y + bob);
        }
      }
    });
    this.drawEffects(dt);
    if (input.drag) {
      const { item, x, y } = input.drag;
      product(ctx, this.sprites[item], x, y - 16, 1.16, .10);
    }
    if (game.restock > 0) {
      rounded(ctx, 91, 324, 208, 49, 17, '#3b263a', '#e5ac7c');
      lettering(ctx, 'FRESH DELIVERY', 195, 349, 15, PALETTE.ivory, 900, 2.1);
    }
    ctx.restore();
    if (game.phase === 'title') this.drawHero();
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    this.effects = this.effects.filter(effect => {
      effect.life -= dt;
      if (effect.life <= 0) return false;
      const alpha = effect.life / effect.duration;
      ctx.save();
      if (effect.type === 'particle') {
        effect.x += effect.vx * dt;
        effect.y += effect.vy * dt;
        effect.vy += dt * 240;
        ctx.globalAlpha = alpha;
        if (effect.star) sparkle(ctx, effect.x, effect.y, effect.size * 1.6, effect.color);
        else ellipse(ctx, effect.x, effect.y, effect.size, effect.size, effect.color);
      } else if (effect.type === 'flash') {
        const light = ctx.createRadialGradient(effect.x, effect.y, 5, effect.x, effect.y, 85);
        light.addColorStop(0, '#fff3c694');
        light.addColorStop(1, '#fff3c600');
        ctx.globalAlpha = alpha;
        ctx.fillStyle = light;
        ctx.fillRect(effect.x - 85, effect.y - 65, 170, 130);
      } else {
        const y = effect.y - (1 - alpha) * (this.reduced ? 0 : 41);
        ctx.globalAlpha = Math.min(1, alpha * 2.7);
        ctx.shadowColor = '#261526';
        ctx.shadowBlur = 5;
        lettering(ctx, `+${effect.points}`, effect.x, y, 26, '#fff0b9', 950);
        if (effect.combo > 1) lettering(ctx, `×${effect.combo} COMBO`, effect.x, y + 21, 13, '#ffadd3', 950, .8);
      }
      ctx.restore();
      return true;
    });
  }

  drawHero() {
    const ctx = this.hero;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 268, 113);
    const aura = ctx.createRadialGradient(134, 58, 8, 134, 58, 78);
    aura.addColorStop(0, '#f0ad805c');
    aura.addColorStop(1, '#f0ad8000');
    ctx.fillStyle = aura;
    ctx.fillRect(39, 0, 190, 113);
    ellipse(ctx, 134, 96, 84, 12, '#26182b9c');
    rounded(ctx, 57, 86, 154, 13, 6, gradient(ctx, 0, 85, 0, 99, ['#ffe1ae', '#c48170', '#8b5361']));
    rounded(ctx, 63, 87, 142, 1.4, .7, '#ffedc0b0');
    for (const [item, x, y, size, angle] of [['B', 95, 59, 1.05, -.19], ['A', 173, 57, 1.12, .21], ['F', 133, 56, 1.23, -.035]]) {
      product(ctx, this.sprites[item], x, y + Math.sin(this.time * 2.5 + x) * 2, size, angle);
    }
    for (const [x, y, size] of [[55, 43, 6], [67, 20, 3], [193, 16, 4], [216, 47, 7], [206, 65, 2.5]]) {
      ctx.globalAlpha = .65 + Math.sin(this.time * 3 + x) * .28;
      sparkle(ctx, x, y, size, PALETTE.gold);
    }
    ctx.globalAlpha = 1;
  }
}
