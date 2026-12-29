import { LEVELS, PALETTES, TOPICS, VIEW } from './config.js';
import { drawArt } from './illustrations.js';

const ink = '#322842';
const muted = '#5f546a';
const purple = '#674bb0';
const FACE = ['#fffef5', '#f6ead4', ink];
const BACK = ['#9475d7', '#5a429d', '#fff0d1'];
const rx = (x, y, w, h) => ({ x, y, w, h });
export const deckRect = rx(25, 403, 72, 109);

export function zones(count) {
  const w = (340 - (count - 1) * 9) / count;
  return {
    group: Array.from({ length: count }, (_, i) => rx(25 + i * (w + 9), 211, w, 112)),
    hand: Array.from({ length: VIEW.hand }, (_, i) => rx(108 + i * 89, 403, 79, 109)),
    tray: Array.from({ length: VIEW.trays }, (_, i) => rx(25 + i * 174, 579, 165, 91)),
  };
}

export function contains(r, x, y) {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

function box(ctx, r, radius) {
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, radius);
}

function gradient(ctx, y, h, top, bottom) {
  const color = ctx.createLinearGradient(0, y, 0, y + h);
  color.addColorStop(0, top);
  color.addColorStop(1, bottom);
  return color;
}

function surface(ctx, r, options) {
  const { top, bottom = top, radius = 14, edge, shadow } = options;
  ctx.save();
  if (shadow) {
    ctx.shadowColor = shadow;
    ctx.shadowBlur = 13;
    ctx.shadowOffsetY = 5;
  }
  box(ctx, r, radius);
  ctx.fillStyle = gradient(ctx, r.y, r.h, top, bottom);
  ctx.fill();
  ctx.restore();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function label(ctx, text, x, y, size, color = ink, options = {}) {
  ctx.fillStyle = color;
  ctx.font = `${options.weight ?? 750} ${size}px ${options.serif ? 'Georgia, serif' : 'system-ui, sans-serif'}`;
  ctx.textAlign = options.align ?? 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y, options.width ?? 360);
}

function circle(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.arc(x, y, size, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function sparkle(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .16, y - size * .16, x + size, y);
  ctx.quadraticCurveTo(x + size * .16, y + size * .16, x, y + size);
  ctx.quadraticCurveTo(x - size * .16, y + size * .16, x - size, y);
  ctx.quadraticCurveTo(x - size * .16, y - size * .16, x, y - size);
  ctx.fillStyle = color;
  ctx.fill();
}

function empty(ctx, r, active = false) {
  surface(ctx, r, { top: active ? '#e7d6f8' : '#6458750a' });
  box(ctx, r, 14);
  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = active ? purple : '#61537262';
  ctx.lineWidth = active ? 2 : 1;
  ctx.stroke();
  ctx.restore();
}

function face(ctx, r, card, { palette = FACE, lifted = false, back = false } = {}) {
  const [top, bottom, detail] = palette;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  surface(ctx, rx(r.x, r.y + 4, r.w, r.h), { top: back ? '#49377f' : '#d7c3a8', radius: 13 });
  surface(ctx, r, { top, bottom, radius: 13, edge: '#ffffffc0', shadow: lifted ? '#25183970' : '#30214529' });
  const inset = 5;
  box(ctx, rx(r.x + inset, r.y + inset, r.w - inset * 2, r.h - inset * 2), 9);
  ctx.lineWidth = 1;
  ctx.strokeStyle = back ? '#ffffff55' : '#87625025';
  ctx.stroke();
  ctx.save();
  box(ctx, r, 13);
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(r.x, r.y);
  ctx.lineTo(r.x + r.w, r.y);
  ctx.quadraticCurveTo(r.x + r.w * .8, r.y + r.h * .23, r.x, r.y + r.h * .38);
  ctx.fillStyle = '#ffffff30';
  ctx.fill();
  if (back) {
    for (let row = 1; row <= 5; row++) {
      for (let col = 0; col < 4; col++) sparkle(ctx, r.x + 13 + col * (r.w - 26) / 3, r.y + row * r.h / 6, 3, '#fef1ff39');
    }
    circle(ctx, cx, cy, 16, '#4e368da8');
    sparkle(ctx, cx, cy, 12, '#fff2cf');
    sparkle(ctx, cx + 11, cy - 10, 4, '#ffe4ab');
  } else if (card.art) {
    const size = Math.min(r.w * .75, r.h * .61);
    circle(ctx, cx, cy, size * .52, '#b8907c1b');
    drawArt(ctx, card.art, cx - size / 2, cy - size / 2, size);
  } else {
    const words = card.name.split(' ');
    const lines = card.name.length > 9 && words.length > 1 ? words : [card.name];
    const size = Math.min(r.w * .24, r.h * .23);
    lines.forEach((word, i) => label(ctx, word, cx, cy + (i - (lines.length - 1) / 2) * (size + 2), size, detail, { serif: true, width: r.w - 14 }));
    ctx.fillStyle = '#b0886080';
    ctx.fillRect(cx - 8, cy + lines.length * (size + 2) / 2 + 6, 16, 1);
  }
  if (!back) {
    sparkle(ctx, r.x + 13, r.y + 13, 3, '#ae8c69');
    sparkle(ctx, r.x + r.w - 13, r.y + r.h - 13, 3, '#ae8c69');
  }
  ctx.restore();
}

function topic(ctx, r, group, active, flash) {
  const item = TOPICS[group.topic];
  const [top, bottom, accent] = PALETTES[item.palette];
  const cx = r.x + r.w / 2;
  const done = group.sorted === group.total;
  const y = r.y + Math.sin(flash * Math.PI) * -3;
  surface(ctx, rx(r.x, y + 4, r.w, r.h), { top: bottom, radius: 16 });
  surface(ctx, rx(r.x, y, r.w, r.h), { top, bottom, edge: active ? accent : '#ffffffdf', radius: 16, shadow: '#3f35462a' });
  if (active) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = accent;
    ctx.stroke();
  }
  circle(ctx, cx, y + 31, 21, '#ffffff8a');
  if (done) {
    ctx.beginPath();
    ctx.moveTo(cx - 8, y + 31);
    ctx.lineTo(cx - 2, y + 37);
    ctx.lineTo(cx + 9, y + 25);
    ctx.lineCap = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = accent;
    ctx.stroke();
  } else {
    drawArt(ctx, item.cards[0][1], cx - 15, y + 16, 30);
  }
  label(ctx, item.label, cx, y + 64, 16, accent, { serif: true, width: r.w - 12 });
  surface(ctx, rx(cx - 23, y + 80, 46, 20), { top: '#fffdf68a', radius: 10 });
  label(ctx, `${group.sorted} / ${group.total}`, cx, y + 90, 10, accent);
}

function heart(ctx, x, y, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.moveTo(0, 7);
  ctx.bezierCurveTo(-13, -1, -6, -9, 0, -4);
  ctx.bezierCurveTo(6, -9, 13, -1, 0, 7);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function cover(ctx, img, width, height) {
  if (!img.complete || !img.naturalWidth) {
    ctx.fillStyle = gradient(ctx, 0, height, '#b7d4d6', '#f9ecc8');
    ctx.fillRect(0, 0, width, height);
    return;
  }
  const scale = Math.max(width / img.width, height / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  const anchor = width / height > 1 ? .94 : .5;
  ctx.drawImage(img, (width - w) / 2, (height - h) * anchor, w, h);
}

export class Renderer {
  constructor(ctx, reducedMotion) {
    this.ctx = ctx;
    this.reducedMotion = reducedMotion;
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.reset();
  }

  reset() {
    this.time = 0;
    this.shake = 0;
    this.flipped = null;
    this.flash = null;
    this.particles = [];
    this.popup = null;
  }

  react(event, r) {
    if (event.type === 'flip') {
      this.flipped = { index: event.index, time: .27 };
      return;
    }
    if (event.type === 'park') return;
    const x = r.x + r.w / 2;
    const y = r.y + 13;
    const miss = event.type === 'miss';
    if (miss) this.shake = .25;
    else this.flash = { target: r.x, time: .4 };
    const message = miss ? 'Different topic' : event.complete ? `Set cleared · +${event.points}` : event.streak > 1 ? `${event.streak} in a row · +${event.points}` : `+${event.points}`;
    this.popup = { x, y, time: 1.05, message, miss };
    if (this.reducedMotion || miss) return;
    const palette = ['#fffbea', '#f4bb67', '#c482c3', '#8f76c9', '#96c78a'];
    for (let i = 0; i < (event.complete ? 25 : 12); i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 105;
      this.particles.push({ x, y: y + 17, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 55, color: palette[i % palette.length], life: .45 + Math.random() * .35, size: 2 + Math.random() * 4 });
    }
  }

  draw(game, viewport, input, dt, notice) {
    const { ctx } = this;
    const { dpr, width, height, x, y, scale } = viewport;
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt);
    if (this.flipped) this.flipped.time -= dt;
    if (this.flash) this.flash.time -= dt;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cover(ctx, this.image, width, height);
    if (x > 40) {
      ctx.fillStyle = '#53446520';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    if (game.phase === 'ready') {
      this.title();
      return;
    }
    ctx.save();
    if (!this.reducedMotion && this.shake) ctx.translate(Math.sin(this.shake * 120) * this.shake * 22, 0);
    this.board(game, input, notice);
    this.effects(dt);
    ctx.restore();
    if (game.phase !== 'playing') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#372b4663';
      ctx.fillRect(0, 0, width, height);
    }
  }

  title() {
    const { ctx } = this;
    const drift = this.reducedMotion ? 0 : Math.sin(this.time * 1.5);
    const halo = ctx.createRadialGradient(195, 200, 30, 195, 200, 150);
    halo.addColorStop(0, '#fffdf5bb');
    halo.addColorStop(1, '#fffdf500');
    ctx.fillStyle = halo;
    ctx.fillRect(32, 48, 326, 306);
    ctx.save();
    ctx.strokeStyle = '#fffef5e0';
    ctx.setLineDash([3, 6]);
    ctx.beginPath();
    ctx.ellipse(195, 200, 140, 72, -.29, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    const fan = [
      [112, 210, -.34, { art: 'tulip' }, PALETTES.mint],
      [276, 211, .35, { art: 'moon' }, PALETTES.blue],
      [195, 193, -.015, null, BACK],
    ];
    fan.forEach(([x, y, angle, card, palette], i) => {
      ctx.save();
      ctx.translate(x, y + drift * (4 - i));
      ctx.rotate(angle);
      face(ctx, rx(-50, -68, 100, 136), card, { palette, back: !card });
      ctx.restore();
    });
    const stars = [[67, 125, 9], [312, 153, 12], [59, 272, 9], [330, 264, 7], [128, 100, 5], [251, 98, 8], [272, 292, 7], [131, 290, 4]];
    stars.forEach(([x, y, size], i) => {
      sparkle(ctx, x, y + drift * 4, size, i % 3 ? '#fffbed' : '#c38255');
    });
  }

  board(game, input, notice) {
    const { ctx } = this;
    const layout = zones(game.groups.length);
    surface(ctx, rx(12, 17, 366, 725), { top: '#fffbedea', bottom: '#f6eddaef', radius: 28, edge: '#fffdf4', shadow: '#5a4e592d' });
    const text = LEVELS[game.level].name;
    label(ctx, `STAGE ${String(game.level + 1).padStart(2, '0')}`, 80, 41, 10, purple, { align: 'left', weight: 850 });
    label(ctx, text, 80, 63, 25, ink, { serif: true, align: 'left', width: 272 });
    this.hud(game);
    label(ctx, 'TOPICS', 26, 190, 11, purple, { align: 'left', weight: 850 });
    label(ctx, `${game.sorted} / ${game.total} sorted`, 363, 190, 12, muted, { align: 'right' });
    const over = (zone, index) => input.hover?.zone === zone && input.hover.index === index;
    game.groups.forEach((group, i) => {
      const r = layout.group[i];
      const flash = !this.reducedMotion && this.flash?.target === r.x ? Math.max(0, this.flash.time) / .4 : 0;
      topic(ctx, r, group, over('group', i), flash);
    });
    label(ctx, 'DRAW PILE', 25, 381, 10, purple, { align: 'left', weight: 850 });
    label(ctx, 'CARDS IN PLAY', 108, 381, 10, purple, { align: 'left', weight: 850 });
    this.deck(game);
    label(ctx, 'HOLDING SLOTS', 25, 554, 10, purple, { align: 'left', weight: 850 });
    label(ctx, 'For later', 365, 554, 11, muted, { align: 'right' });
    layout.hand.forEach((r, i) => this.slot(game, input, 'hand', i, r, false));
    layout.tray.forEach((r, i) => this.slot(game, input, 'tray', i, r, over('tray', i)));
    surface(ctx, rx(25, 690, 340, 31), { top: '#72579811', radius: 12 });
    label(ctx, notice || 'Drag cards to topics. Tap the deck for more.', 195, 706, 12, muted, { width: 309 });
    if (input.drag?.moved) {
      const { drag } = input;
      const card = game.card(drag.source);
      if (card) face(ctx, rx(drag.x - 40, drag.y - 66, 80, 109), card, { lifted: true });
    }
  }

  hud(game) {
    const { ctx } = this;
    surface(ctx, rx(25, 93, 340, 66), { top: '#f3e9fa', bottom: '#e8ddf4', edge: '#ffffffac', radius: 17 });
    label(ctx, 'SCORE', 42, 112, 10, purple, { align: 'left' });
    label(ctx, String(game.score), 42, 137, 24, ink, { serif: true, align: 'left' });
    label(ctx, 'GUESSES LEFT', 346, 112, 10, purple, { align: 'right' });
    const hearts = LEVELS[game.level].hearts;
    for (let i = 0; i < hearts; i++) heart(ctx, 337 - i * 20, 137, i < hearts - game.hearts ? '#d9c8dc' : '#bf5d79');
  }

  deck(game) {
    const { ctx } = this;
    const r = deckRect;
    if (!game.stock.length || !game.flips) {
      empty(ctx, r);
    } else {
      face(ctx, rx(r.x + 2, r.y + 3, r.w - 2, r.h), null, { back: true, palette: BACK });
      face(ctx, rx(r.x, r.y - 2, r.w - 2, r.h - 3), null, { back: true, palette: BACK });
    }
    surface(ctx, rx(r.x + 4, r.y + 89, r.w - 10, 16), { top: '#fff9e8', radius: 8 });
    label(ctx, game.stock.length ? `${game.flips} flips` : 'Empty', r.x + r.w / 2 - 1, r.y + 97, 10, purple);
  }

  slot(game, input, zone, index, r, active) {
    const { ctx } = this;
    const card = game.card({ zone, index });
    const matches = source => source?.zone === zone && source.index === index;
    if (!card || (matches(input.drag?.source) && input.drag.moved)) {
      empty(ctx, r, active);
      if (zone === 'tray') {
        sparkle(ctx, r.x + r.w / 2, r.y + 34, 7, '#8d75a4');
        label(ctx, 'Empty slot', r.x + r.w / 2, r.y + 58, 11, muted);
      }
      return;
    }
    const isFlipping = zone === 'hand' && this.flipped?.index === index && this.flipped.time > 0 && !this.reducedMotion;
    ctx.save();
    if (isFlipping) {
      const center = r.x + r.w / 2;
      ctx.translate(center, 0);
      ctx.scale(Math.max(.15, Math.abs(Math.cos(this.flipped.time / .27 * Math.PI))), 1);
      ctx.translate(-center, 0);
    }
    const back = isFlipping && this.flipped.time > .135;
    face(ctx, r, card, back ? { back: true, palette: BACK } : {});
    ctx.restore();
    if (matches(input.selected)) {
      box(ctx, rx(r.x - 2, r.y - 2, r.w + 4, r.h + 4), 15);
      ctx.strokeStyle = purple;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }

  effects(dt) {
    const { ctx } = this;
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.dy += 105 * dt;
      p.x += p.dx * dt;
      p.y += p.dy * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 3));
      sparkle(ctx, p.x, p.y, p.size, p.color);
    }
    ctx.globalAlpha = 1;
    if (!this.popup || this.popup.time <= 0) return;
    const p = this.popup;
    p.time -= dt;
    ctx.globalAlpha = Math.max(0, Math.min(1, p.time * 5));
    const x = Math.max(96, Math.min(294, p.x));
    const y = p.y - 22 - (this.reducedMotion ? 0 : (1.05 - p.time) * 24);
    surface(ctx, rx(x - 77, y - 13, 154, 26), { top: p.miss ? '#9c4059' : '#59418a', radius: 13, shadow: '#3f254a55' });
    label(ctx, p.message, x, y, 12, '#fffae9', { width: 140 });
    ctx.globalAlpha = 1;
  }
}
