import { CAPACITY, COINS, HEIGHT, WIDTH, wellPoint } from './config.js';
import { transferCount } from './game.js';

const TAU = Math.PI * 2;
const STEP = 12;
const DEPOSIT_SECONDS = .43;
const COLORS = Object.keys(COINS);
const ease = t => 1 - (1 - t) ** 3;
const clamp = t => Math.max(0, Math.min(1, t));
const vaultColors = game => COLORS.filter(color => game.level.wells.some(well => well.includes(color)));
const vaultX = (color, colors) => 195 + (colors.indexOf(color) - (colors.length - 1) / 2) * 49;

function ellipse(ctx, x, y, rx, ry, fill, stroke, thickness = 1) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = thickness; ctx.stroke(); }
}

function rect(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
}

function label(ctx, value, x, y, color = '#f5dfb3', font = '700 11px system-ui', align = 'center') {
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function star(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .15, y - size * .15, x + size * .72, y);
  ctx.quadraticCurveTo(x + size * .15, y + size * .15, x, y + size);
  ctx.quadraticCurveTo(x - size * .15, y + size * .15, x - size * .72, y);
  ctx.quadraticCurveTo(x - size * .15, y - size * .15, x, y - size);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawCoin(ctx, color, tier) {
  const metal = COINS[color];
  const ry = 20;
  ellipse(ctx, 0, 8, 36, 21, '#020a08a8');
  ellipse(ctx, 0, 7, 35, ry, gradient(ctx, -35, 0, 37, 0, [
    [0, metal.shade], [.27, metal.edge], [.47, metal.face], [.73, metal.edge], [1, metal.shade],
  ]), metal.shade, 1.2);
  for (let i = 1; i < 18; i++) {
    const angle = i / 18 * Math.PI;
    const x = Math.cos(angle) * 34;
    const y = Math.sin(angle) * ry;
    ctx.fillStyle = i % 2 ? '#291e254f' : '#fff1c85c';
    ctx.fillRect(x, y + 1, 1, 5);
  }
  ellipse(ctx, 0, 0, 35, ry, gradient(ctx, -20, -17, 23, 22, [
    [0, metal.light], [.32, metal.face], [.56, metal.light], [.69, metal.face], [1, metal.edge],
  ]), metal.light, .8);
  ellipse(ctx, 0, 0, 28, 15, gradient(ctx, -5, -13, 8, 16, [
    [0, metal.edge], [.41, metal.face], [1, metal.light],
  ]), metal.edge);
  ellipse(ctx, 0, 0, 25, 13, null, '#fff9db68', .8);
  for (const side of [-1, 1]) {
    ellipse(ctx, 19 * side, 0, 1.65, 1, metal.light);
    if (tier > 1) {
      ellipse(ctx, 16 * side, -5, 1.3, .8, metal.light);
      ellipse(ctx, 16 * side, 5, 1.3, .8, metal.light);
      if (tier > 2) star(ctx, 21 * side, 0, 4.6, '#fff4c4');
    }
  }
  ctx.save();
  ctx.translate(0, 1);
  ctx.scale(1, .68);
  if (metal.mark === 0) star(ctx, 0, 0, 13, metal.shade);
  if (metal.mark === 1) {
    ctx.rotate(-.55);
    ellipse(ctx, 0, 0, 12, 6, metal.shade);
    ellipse(ctx, 1, 0, 8, .85, metal.light);
  }
  if (metal.mark === 2) {
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ellipse(ctx, 0, -6, 3.5, 6, metal.shade);
    }
    ellipse(ctx, 0, 0, 2, 2, metal.light);
  }
  if (metal.mark === 3) {
    ellipse(ctx, 0, 0, 10, 10, metal.shade);
    ellipse(ctx, 2.5, -2.5, 7, 7, metal.light);
  }
  if (metal.mark === 4) {
    ctx.beginPath();
    ctx.moveTo(-12, 6); ctx.lineTo(-6, -7); ctx.lineTo(0, 1);
    ctx.lineTo(6, -9); ctx.lineTo(12, 6); ctx.closePath();
    ctx.fillStyle = metal.shade;
    ctx.fill();
  }
  if (metal.mark === 5) {
    ellipse(ctx, 0, 0, 10, 9, null, metal.shade, 3);
    ellipse(ctx, 0, 0, 3, 3, metal.shade);
  }
  ctx.restore();
}

export class MintRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.art = new Map();
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.clear();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const pixelRatio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * pixelRatio);
    this.canvas.height = Math.round(height * pixelRatio);
    this.width = width;
    this.height = height;
    this.pixelRatio = pixelRatio;
    this.scale = Math.min(width / WIDTH, height / HEIGHT);
    this.left = (width - WIDTH * this.scale) / 2;
    this.top = (height - HEIGHT * this.scale) / 2;
    document.documentElement.style.setProperty('--scene-scale', this.scale);
  }

  clear() {
    this.flights = [];
    this.bursts = [];
    this.clock = 0;
    this.block = null;
  }

  hit(x, y, count) {
    if (!this.scale) return -1;
    const { left, top, width } = this.canvas.getBoundingClientRect();
    if (x > left + width - 104 && y < top + 48) return -1;
    const localX = (x - left - this.left) / this.scale;
    const localY = (y - top - this.top) / this.scale;
    return Array.from({ length: count }, (_, i) => i).find(i => {
      const point = wellPoint(i, count);
      return Math.abs(point.x - localX) < 49 && localY > point.y - 50 && localY < point.y + 47;
    }) ?? -1;
  }

  coin(color, x, y, scale = 1, tier = 1) {
    const key = color + Math.min(3, tier);
    if (!this.art.has(key)) {
      const art = document.createElement('canvas');
      art.width = 304;
      art.height = 216;
      const ctx = art.getContext('2d');
      ctx.setTransform(4, 0, 0, 4, 152, 96);
      drawCoin(ctx, color, tier);
      this.art.set(key, art);
    }
    this.ctx.drawImage(this.art.get(key), x - 38 * scale, y - 24 * scale, 76 * scale, 54 * scale);
  }

  event(event, game) {
    if (event.type === 'undo') this.clear();
    if (event.type === 'blocked') this.block = { index: event.index, until: this.clock + .27 };
    if (event.type !== 'move') return 0;
    // Settle an earlier flight if its well takes part in another transfer.
    this.flights = this.flights.filter(flight => {
      const reused = [event.from, event.to].some(index => index === flight.from || index === flight.to);
      if (reused && flight.merged) {
        const burst = this.bursts.find(candidate => candidate.at === flight.at + flight.duration && candidate.to === flight.to);
        if (burst) burst.at = this.clock;
      }
      return !reused;
    });
    const point = wellPoint(event.to, game.wells.length);
    const duration = this.reduced ? .12 : .31 + event.count * .03;
    this.flights.push({ ...event, origin: wellPoint(event.from, game.wells.length), point, at: this.clock, duration });
    if (!event.merged) return duration;
    const particles = Array.from({ length: this.reduced ? 8 : 27 }, (_, i) => {
      const angle = i * 2.39996;
      const speed = 30 + Math.random() * 95;
      return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 35, size: 1.5 + Math.random() * 3 };
    });
    this.bursts.push({
      ...event, x: point.x, y: point.y - 15, at: this.clock + duration, particles,
      tier: game.vault[event.color] + 1, vaultX: vaultX(event.color, vaultColors(game)),
    });
    return duration;
  }

  backdrop() {
    const { ctx, width, height, background } = this;
    ctx.fillStyle = gradient(ctx, 0, 0, width, height, [[0, '#37594a'], [.55, '#19362c'], [1, '#091b16']]);
    ctx.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const cover = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * cover;
      const h = background.naturalHeight * cover;
      ctx.globalAlpha = .36;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const vignette = ctx.createRadialGradient(width / 2, height * .36, 0, width / 2, height * .45, Math.max(width, height) * .59);
    vignette.addColorStop(0, '#143c2c08');
    vignette.addColorStop(.52, '#14352962');
    vignette.addColorStop(1, '#061913e9');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  frame() {
    const { ctx } = this;
    // A pair of fine inlaid lines and corner rivets define the portrait cabinet.
    rect(ctx, 13, 54, 364, 768, 33, '#0b281e3b', '#dfc88e4a');
    rect(ctx, 18, 59, 354, 758, 29, null, '#d9c69a1f');
    for (const x of [28, 362]) for (const y of [72, 805]) {
      ellipse(ctx, x, y, 2, 2, '#a58d61');
      ellipse(ctx, x - .3, y - .5, .8, .8, '#eddeaa');
    }
  }

  title() {
    const { ctx, clock } = this;
    const t = this.reduced ? 0 : clock;
    star(ctx, 195, 101, 12, '#edd29a');
    for (const side of [-1, 1]) {
      rect(ctx, side < 0 ? 145 : 212, 100.5, 33, 1, .5, '#d9c08a70');
    }
    ctx.save();
    ctx.translate(195, 266);
    const halo = ctx.createRadialGradient(0, -28, 4, 0, -28, 147);
    halo.addColorStop(0, '#d9cb787d');
    halo.addColorStop(.55, '#a0ad6751');
    halo.addColorStop(1, '#6a946500');
    ellipse(ctx, 0, -29, 152, 145, halo);
    for (const radius of [95, 116, 132]) ellipse(ctx, 0, -26, radius, radius, null, '#f5d59636');
    ctx.rotate(-.18);
    this.coin('J', -65, 44 + Math.sin(t * 2 + 1) * 7, 1.51);
    ctx.rotate(.38);
    this.coin('R', 68, 61 + Math.sin(t * 1.7 + 2) * 7, 1.4);
    ctx.rotate(-.32);
    for (let i = 2; i >= 0; i--) {
      this.coin('G', 2, 6 + i * 16 + Math.sin(t * 1.85) * 9, 2.32, 2);
    }
    ctx.restore();
    for (let i = 0; i < 13; i++) {
      const a = i * 2.39996 + t * .12;
      const r = 78 + i % 4 * 18;
      ctx.globalAlpha = .35 + .32 * Math.sin(t * 1.55 + i);
      star(ctx, 195 + Math.cos(a) * r, 241 + Math.sin(a) * r, i % 3 ? 4 : 8, '#fff0ba');
    }
    ctx.globalAlpha = 1;
    label(ctx, '4 MATCHING COINS MAKE 1 MINT', 195, 782, '#ead5a9', '700 10px system-ui');
  }

  board(game, focus, hover) {
    const { ctx, clock } = this;
    rect(ctx, 27, 207, 336, 383, 28, gradient(ctx, 27, 207, 363, 590, [
      [0, '#2c5143'], [.46, '#17372c'], [1, '#102b22'],
    ]), '#e3d1a049');
    rect(ctx, 32, 212, 326, 373, 23, null, '#edd6a222');
    label(ctx, 'S O R T I N G   T R A Y', 195, 228, '#dbc69b', '700 9px system-ui');
    game.wells.forEach((pile, index) => {
      const { x, y } = wellPoint(index, game.wells.length);
      const selected = index === game.selected;
      const target = game.selected >= 0 && transferCount(game.wells, game.selected, index) > 0;
      const blocked = this.block?.index === index && this.block.until > clock;
      const rim = blocked ? '#eaa196' : selected ? '#ffdf87' : target ? '#98e2b2' : '#92af9180';
      if (focus === index || hover === index || selected || target) {
        rect(ctx, x - 43, y - 44, 86, 87, 17, selected ? '#e8c77c1e' : '#a9e6ba12', focus === index ? '#f9e9b6' : null);
      }
      ellipse(ctx, x, y + 13, 40, 29, '#071f19', rim, selected || target ? 1.6 : 1);
      ellipse(ctx, x, y + 13, 34, 23, '#0b211b', '#a6a18248');
      if (!pile.length) {
        for (let dot = 0; dot < CAPACITY; dot++) ellipse(ctx, x - 12 + dot * 8, y + 13, 1.65, 1.65, '#a1bd9e82');
      }
      const arrivals = this.flights.filter(flight => flight.to === index && clock < flight.at + flight.duration);
      const arriving = arrivals.at(-1);
      const visible = arriving ? pile.slice(0, arriving.end) : pile;
      visible.forEach((color, height) => this.coin(color, x, y + 11 - height * STEP - (selected && height === pile.length - 1 ? 5 : 0), .94));
      if (arriving?.merged && !pile.length) {
        for (let i = 0; i < arriving.end; i++) this.coin(arriving.color, x, y + 11 - i * STEP, .94);
      }
    });
    if (game.wells.length === 6) {
      label(ctx, 'MATCH FOUR TO MINT', 195, 538, '#b1c6af', '650 10px system-ui');
      star(ctx, 195, 562, 8, '#d7b977');
    }
  }

  vault(game) {
    const { ctx } = this;
    rect(ctx, 27, 608, 336, 91, 21, '#102a22', '#e1ca914a');
    label(ctx, 'M I N T   V A U L T', 195, 626, '#e4c38a', '700 9px system-ui');
    const colors = vaultColors(game);
    const depositDelay = this.reduced ? 0 : DEPOSIT_SECONDS;
    colors.forEach(color => {
      const x = vaultX(color, colors);
      const pending = this.bursts.filter(burst => burst.color === color && burst.at + depositDelay > this.clock).length;
      const count = (game.vault[color] ?? 0) - pending;
      ellipse(ctx, x, 657, 20, 14, '#091d16', count ? '#d3b274' : '#64847787');
      if (count > 0) {
        this.coin(color, x, 655, count > 1 ? .55 : .49, count + 1);
        label(ctx, count > 1 ? 'III' : 'II', x, 683, '#f6d693', '750 9px system-ui');
      } else {
        ellipse(ctx, x, 657, 4, 3, COINS[color].edge);
        label(ctx, '·', x, 682, '#9caa94');
      }
    });
  }

  effects() {
    const { ctx, clock } = this;
    for (const flight of this.flights) {
      for (let i = 0; i < flight.count; i++) {
        const delay = this.reduced ? 0 : i * .028;
        const t = clamp((clock - flight.at - delay) / (flight.duration - delay));
        const x = flight.origin.x + (flight.point.x - flight.origin.x) * ease(t);
        const y = flight.origin.y + 11 - (flight.start + i) * STEP;
        const destination = flight.point.y + 11 - (flight.end + i) * STEP;
        this.coin(flight.color, x, y + (destination - y) * ease(t) - Math.sin(Math.PI * t) * (this.reduced ? 0 : 34), .94);
      }
    }
    for (const burst of this.bursts) {
      const age = clock - burst.at;
      if (age < 0) continue;
      const metal = COINS[burst.color];
      if (age < .48) {
        const t = age / .48;
        ctx.globalAlpha = 1 - t;
        ellipse(ctx, burst.x, burst.y + 18, 15 + ease(t) * 45, 8 + ease(t) * 24, null, metal.light, 2 - t);

      }
      if (!this.reduced && age < DEPOSIT_SECONDS) {
        const t = age / DEPOSIT_SECONDS;
        ctx.globalAlpha = 1;
        const x = burst.x + (burst.vaultX - burst.x) * t ** 2;
        const y = burst.y + (655 - burst.y) * t ** 3 - Math.sin(Math.PI * t) * 28;
        this.coin(burst.color, x, y, 1.12 - t * .61, burst.tier);
      }
      for (const particle of burst.particles) {
        const t = age / .65;
        if (t >= 1) break;
        ctx.globalAlpha = 1 - t;
        star(ctx, burst.x + particle.vx * age, burst.y + particle.vy * age + 67 * age ** 2, particle.size, metal.light);
      }
      ctx.globalAlpha = clamp(1.65 - age * 1.65);
      label(ctx, burst.combo > 1 ? `+${burst.points}  ×${burst.combo}` : `+${burst.points}`,
        burst.x, burst.y - 22 - age * 37, '#ffedb8', '800 18px system-ui');
      ctx.globalAlpha = 1;
    }
  }

  render(game, dt, focus, hover) {
    if (!this.scale) return;
    if (game.phase !== 'paused') this.clock += dt;
    this.flights = this.flights.filter(flight => this.clock < flight.at + flight.duration);
    this.bursts = this.bursts.filter(burst => this.clock < burst.at + 1);
    const { ctx, pixelRatio } = this;
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    this.backdrop();
    ctx.translate(this.left, this.top);
    ctx.scale(this.scale, this.scale);
    this.frame();
    if (game.phase === 'ready') {
      this.title();
      return;
    }
    const impact = this.bursts.findLast(burst => this.clock >= burst.at && this.clock < burst.at + .22);
    ctx.save();
    if (impact && !this.reduced) {
      const age = this.clock - impact.at;
      ctx.translate(Math.sin(age * 95) * (1 - age / .22) * 3.5, Math.cos(age * 86) * (1 - age / .22) * 2);
    }
    this.board(game, focus, hover);
    this.vault(game);
    this.effects();
    ctx.restore();
  }
}
