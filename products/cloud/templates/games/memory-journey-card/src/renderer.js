import { PALETTE, RULES, SCENES } from './config.js';
import { ellipse, gradient, makeIllustration, polygon } from './postcards.js';

const TAU = Math.PI * 2;

function round(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function label(ctx, text, x, y, size, color, weight = 750) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function compass(ctx, x, y, r) {
  ctx.strokeStyle = '#ffe6b282';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, r * .86, 0, TAU);
  ctx.stroke();
  polygon(ctx, '#ffe9b9', [x, y - r], [x + r * .14, y - r * .15], [x + r * .68, y], [x, y + r * .16], [x - r * .68, y]);
  polygon(ctx, '#dca778', [x, y - r], [x + r * .15, y], [x, y + r], [x - r * .15, y]);
  polygon(ctx, '#fff4d5', [x, y - r], [x + r * .15, y], [x, y]);
  ellipse(ctx, '#fff4d5', x, y, r * .13);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.art = new Map();
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.reset();
    this.clock = 0;
  }

  reset() {
    this.flips = [];
    this.particles = [];
    this.popups = [];
    this.clearTime = [];
    this.shake = 0;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2);
    this.width = bounds.width;
    this.height = bounds.height;
    this.canvas.width = Math.round(bounds.width * scale);
    this.canvas.height = Math.round(bounds.height * scale);
    this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }

  layout(game, area) {
    const cols = game.level.cols;
    const rows = game.cards.length / cols;
    const gap = cols === 4 ? 8 : 12;
    const ratio = game.cards.length <= 8 ? .88 : 1.10;
    const width = Math.min((area.width - gap * (cols - 1)) / cols,
      (area.height - 24 - gap * (rows - 1)) * ratio / Math.max(1, rows),
      game.cards.length <= 8 ? 133 : 105);
    if (width < 25) {
      this.rects = [];
      return;
    }
    const height = width / ratio;
    const left = area.x + (area.width - (cols * width + (cols - 1) * gap)) / 2;
    const top = area.y + (area.height - (rows * height + (rows - 1) * gap)) / 2;
    this.rects = game.cards.map((_, index) => ({
      x: left + (index % cols) * (width + gap),
      y: top + Math.floor(index / cols) * (height + gap),
      w: width,
      h: height,
    }));
  }

  hit(x, y) {
    return this.rects?.findIndex(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) ?? -1;
  }

  react(event) {
    if (event.type !== 'match' && event.type !== 'miss') return;
    if (event.type === 'miss') {
      if (!this.motion.matches) this.shake = .23;
      return;
    }
    const reduced = this.motion.matches;
    for (const index of event.indices) {
      this.clearTime[index] = this.clock;
      const r = this.rects?.[index];
      if (!r || reduced) continue;
      for (let i = 0; i < 17; i++) {
        const angle = Math.random() * TAU;
        const speed = 38 + Math.random() * 119;
        this.particles.push({
          x: r.x + r.w / 2, y: r.y + r.h / 2,
          dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 35,
          life: .35 + Math.random() * .43, size: 2 + Math.random() * 3,
          color: [PALETTE.gold, PALETTE.mint, PALETTE.rose][i % 3],
        });
      }
    }
    this.popups.push({ ...event, age: 0 });
  }

  draw(game, dt, showcase, focus, hover) {
    const { ctx, width, height } = this;
    this.clock += dt;
    this.background();
    if (game.phase === 'ready') {
      this.showcase(showcase);
      return;
    }
    this.shake = Math.max(0, this.shake - dt);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.shake * 96) * this.shake * 16, 0);
    const flipTime = this.motion.matches ? RULES.reducedMotionFlipTime : RULES.flipTime;
    for (const [index, card] of game.cards.entries()) {
      const r = this.rects[index];
      if (!r) continue;
      const old = this.flips[index] ?? 0;
      const diff = (card.shown ? 1 : 0) - old;
      const flip = old + Math.sign(diff) * Math.min(Math.abs(diff), dt / flipTime);
      this.flips[index] = flip;
      const age = card.matched ? this.clock - (this.clearTime[index] ?? this.clock) : 0;
      const cleared = card.matched ? Math.min(1, age / (this.motion.matches ? .15 : .47)) : 0;
      if (card.matched) this.postmark(r);
      if (cleared < 1) {
        const ease = flip * flip * (3 - 2 * flip);
        const tilt = Math.max(.035, Math.abs(Math.cos(ease * Math.PI)));
        ctx.save();
        ctx.translate(r.x + r.w / 2, r.y + r.h / 2 - (hover === index && !card.shown ? 2 : 0));
        ctx.scale(tilt * (1 - cleared * .18), 1 - cleared * .18);
        ctx.globalAlpha = 1 - cleared;
        if (flip >= .5) this.front(card.scene, r.w, r.h, card.matched);
        else this.back(r.w, r.h);
        ctx.restore();
      }
      if (focus === index && !card.matched) {
        ctx.beginPath();
        ctx.roundRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4, 10);
        ctx.strokeStyle = PALETTE.mint;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
    ctx.restore();
    this.effects(dt, width, height);
  }

  background() {
    const { ctx, width: w, height: h, backdrop } = this;
    ctx.fillStyle = gradient(ctx, 0, 0, w * .3, h, PALETTE.night, PALETTE.dusk, PALETTE.peach);
    ctx.fillRect(0, 0, w, h);
    if (backdrop.naturalWidth) {
      const scale = Math.max(w / backdrop.naturalWidth, h / backdrop.naturalHeight);
      const iw = backdrop.naturalWidth * scale;
      const ih = backdrop.naturalHeight * scale;
      ctx.drawImage(backdrop, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, h, '#12183066', '#23234630', '#211630ae');
    ctx.fillRect(0, 0, w, h);
    const edge = ctx.createRadialGradient(w / 2, h * .49, Math.min(w, h) * .24, w / 2, h * .49, Math.hypot(w, h) * .59);
    edge.addColorStop(0, '#171a3900');
    edge.addColorStop(1, '#111531d0');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);
    const time = this.motion.matches ? 0 : this.clock;
    for (let i = 0; i < 34; i++) {
      const x = (i * 137.51 % 100) / 100 * w + Math.sin(i + time) * 5;
      const y = (i * 31.73 % 100) / 100 * h;
      ctx.globalAlpha = .20 + .36 * (1 + Math.sin(time * 1.4 + i)) / 2;
      ellipse(ctx, '#fff0c5', x, y, i % 5 === 0 ? 1.55 : .85);
    }
    ctx.globalAlpha = 1;
  }

  showcase(area) {
    if (!area) return;
    const { ctx } = this;
    const w = Math.min(area.width * .47, area.height * .60, 215);
    if (w < 14) return;
    const h = w * 1.13;
    const cx = area.x + area.width / 2;
    const cy = area.y + area.height * .51;
    const time = this.motion.matches ? 0 : this.clock;
    ctx.strokeStyle = '#ffdbad77';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 7]);
    ctx.beginPath();
    ctx.ellipse(cx, cy, w * .97, h * .74, -.36, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = 0; i < 4; i++) {
      const a = i * TAU / 4 + .33;
      const x = cx + Math.cos(a) * w * .95;
      const y = cy + Math.sin(a) * h * .69;
      polygon(ctx, '#ffe3b6', [x, y - 4], [x + 2.5, y], [x, y + 4], [x - 2.5, y]);
    }
    const cards = [['paris', -.50, .09, -.31], ['coast', .50, .11, .28], ['fuji', 0, -.05, -.075]];
    for (const [i, [scene, offset, lift, angle]] of cards.entries()) {
      ctx.save();
      ctx.translate(cx + w * offset, cy + lift * h + Math.sin(time * 1.3 + i) * 5);
      ctx.rotate(angle + Math.sin(time + i) * .018);
      this.front(scene, w, h, false, true);
      ctx.restore();
    }
  }

  front(scene, w, h, matched, featured = false) {
    const { ctx } = this;
    const x = -w / 2;
    const y = -h / 2;
    const pad = w * .067;
    const artWidth = w - pad * 2;
    const artHeight = h - pad * 2 - Math.max(17, h * .17);
    const radius = Math.max(5, w * .064);
    ctx.shadowColor = '#19112eab';
    ctx.shadowBlur = featured ? 17 : 8;
    ctx.shadowOffsetY = featured ? 9 : 4;
    round(ctx, x, y, w, h, radius, gradient(ctx, 0, y, 0, -y, matched ? '#e4ffdf' : '#fff5e0', matched ? '#91e1c4' : '#ecd1b3'));
    ctx.shadowColor = 'transparent';
    if (!this.art.has(scene)) this.art.set(scene, makeIllustration(scene));
    const art = this.art.get(scene);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x + pad, y + pad, artWidth, artHeight, Math.min(6, radius * .75));
    ctx.clip();
    const scale = Math.max(artWidth / art.width, artHeight / art.height);
    ctx.drawImage(art, -art.width * scale / 2, y + pad + (artHeight - art.height * scale) / 2, art.width * scale, art.height * scale);
    ctx.fillStyle = gradient(ctx, x, y, -x, -y, '#fff7db38', '#fff7db00', '#fff7db00');
    ctx.fillRect(x + pad, y + pad, artWidth, artHeight);
    ctx.restore();
    const word = SCENES[scene][0].toUpperCase();
    const size = Math.min(featured ? w * .088 : 13, Math.max(6, w * 1.35 / Math.max(12, word.length * .95)));
    label(ctx, word, 0, y + pad + artHeight + (h - artHeight - pad) * .48, size, PALETTE.ink, 850);
  }

  back(w, h) {
    const { ctx } = this;
    const x = -w / 2;
    const y = -h / 2;
    const r = Math.max(6, w * .074);
    ctx.shadowColor = '#100e29ad';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 5;
    round(ctx, x, y, w, h, r, gradient(ctx, x, y, -x, -y, '#7775ad', '#514a82', '#302c58'));
    ctx.shadowColor = 'transparent';
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.clip();
    for (let i = -4; i < 7; i++) {
      ctx.strokeStyle = '#ffdcbc10';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + i * w * .19, y);
      ctx.lineTo(x + i * w * .19 + h, -y);
      ctx.stroke();
    }
    ctx.fillStyle = gradient(ctx, x, y, -x, -y, '#fff1de29', '#fff1de00', '#fff1de00');
    ctx.fillRect(x, y, w, h);
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(x + 4, y + 4, w - 8, h - 8, r * .65);
    ctx.strokeStyle = '#fbd7a783';
    ctx.lineWidth = 1;
    ctx.stroke();
    const emblem = Math.min(w, h) * .30;
    compass(ctx, 0, 0, emblem);
    for (const side of [-1, 1]) {
      ellipse(ctx, '#ffe4b7ac', side * w * .29, 0, 1.6);
      ellipse(ctx, '#ffe4b776', 0, side * h * .36, 1.2);
    }
  }

  postmark({ x, y, w, h }) {
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = .45;
    round(ctx, x, y, w, h, 9, '#2227437a');
    compass(ctx, x + w / 2, y + h / 2, Math.min(w, h) * .18);
    ctx.restore();
  }

  effects(dt, width, height) {
    const { ctx } = this;
    for (const item of this.particles) {
      item.life -= dt;
      if (item.life <= 0) continue;
      item.x += item.dx * dt;
      item.y += item.dy * dt;
      item.dy += 170 * dt;
      ctx.globalAlpha = Math.min(1, item.life * 3);
      const { x, y, size: s } = item;
      polygon(ctx, item.color, [x, y - s], [x + s * .66, y], [x, y + s], [x - s * .66, y]);
    }
    this.particles = this.particles.filter(item => item.life > 0);
    for (const popup of this.popups) {
      popup.age += dt;
      const r = this.rects[popup.indices[1]];
      if (!r || popup.age >= 1) continue;
      const x = Math.max(64, Math.min(width - 64, r.x + r.w / 2));
      const y = Math.min(height - 26, r.y + r.h / 2) - (this.motion.matches ? 0 : popup.age * 41);
      ctx.globalAlpha = Math.min(1, (1 - popup.age) * 3);
      ctx.shadowColor = '#281738';
      ctx.shadowBlur = 6;
      label(ctx, `+${popup.points}`, x, y, 24, PALETTE.gold, 900);
      if (popup.combo > 1) label(ctx, `${popup.combo}× COMBO`, x, y + 18, 10, PALETTE.mint, 850);
      ctx.shadowColor = 'transparent';
    }
    ctx.globalAlpha = 1;
    this.popups = this.popups.filter(popup => popup.age < 1);
  }
}
