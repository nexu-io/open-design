import { FIELD, PALETTES } from './config.js';

const hsla = (h, s, l, a = 1) => `hsla(${h}, ${s}%, ${l}%, ${a})`;
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function polygon(ctx, points, color) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function line(ctx, x1, y1, x2, y2, color) {
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function block(ctx, piece, y, accent = false) {
  const { x, width, hue } = piece;
  const height = 22;
  const depth = Math.min(9, 3 + width * .055);
  ctx.save();
  ctx.translate(x, y);
  const face = ctx.createLinearGradient(0, 0, 0, height);
  face.addColorStop(0, hsla(hue, 94, 68));
  face.addColorStop(.22, hsla(hue, 92, 52));
  face.addColorStop(.64, hsla(hue, 86, 40));
  face.addColorStop(1, hsla(hue, 84, 22));
  const cap = ctx.createLinearGradient(0, -depth, width, 0);
  cap.addColorStop(0, hsla(hue, 100, 65));
  cap.addColorStop(.62, hsla(hue, 98, 86));
  cap.addColorStop(1, hsla(hue, 98, 72));

  ctx.shadowColor = accent ? hsla(hue, 100, 65, .86) : '#0009';
  ctx.shadowOffsetY = accent ? 0 : 4;
  ctx.shadowBlur = accent ? 17 : 7;
  ctx.fillStyle = face;
  ctx.fillRect(0, 0, width, height);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  polygon(ctx, [[0, 0], [depth, -depth], [width + depth, -depth], [width, 0]], cap);
  polygon(ctx, [[width, 0], [width + depth, -depth], [width + depth, height - depth], [width, height]],
    hsla(hue, 87, 28));
  line(ctx, 0, .5, width, .5, hsla(hue, 100, 94, .85));
  line(ctx, 0, height - .5, width, height - .5, hsla(hue, 87, 71, .55));
  if (width > 13) {
    const glint = ctx.createLinearGradient(3, 0, width - 3, 0);
    glint.addColorStop(0, '#fff0');
    glint.addColorStop(.3, '#ffffff55');
    glint.addColorStop(.8, '#ffffff13');
    glint.addColorStop(1, '#fff0');
    ctx.fillStyle = glint;
    ctx.fillRect(3, 2, width - 6, 3);
    ctx.fillStyle = hsla(hue, 100, 87, .6);
    ctx.fillRect(width - 11, height - 6, 5, 1.5);
  }
  ctx.restore();
}

export class Renderer {
  time = 0;
  viewRow = 0;
  shake = 0;
  bits = [];
  popup = null;
  falling = null;
  landing = 0;
  landingRow = -1;

  constructor(canvas, backdrop) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = backdrop;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  reset() {
    this.viewRow = 0;
    this.bits = [];
    this.popup = null;
    this.falling = null;
    this.landing = 0;
    this.landingRow = -1;
    this.shake = 0;
  }

  impact(event) {
    const piece = event.block ?? event.piece;
    this.shake = this.reduced ? 0 : event.kind === 'miss' ? 10 : event.kind === 'perfect' ? 4 : 2;
    this.landing = event.block ? FIELD.settle : 0;
    this.landingRow = event.row;
    this.popup = event.block ? {
      x: piece.x + piece.width / 2,
      row: event.row,
      kind: event.kind,
      points: event.points,
      combo: event.combo,
      life: 1.05,
    } : null;

    const falling = event.kind === 'miss' ? event.piece : event.scrap;
    this.falling = falling ? { ...falling, row: event.row, age: 0 } : null;
    const amount = this.reduced ? 0 : event.kind === 'perfect' ? 25 : 14;
    for (let i = 0; i < amount; i += 1) {
      this.bits.push({
        x: piece.x + Math.random() * piece.width,
        y: -event.row * FIELD.layer + 3,
        vx: (Math.random() - .5) * 230,
        vy: -30 - Math.random() * 138,
        life: .26 + Math.random() * .52,
        size: 1 + Math.random() * 3,
        hue: piece.hue + (Math.random() - .5) * 32,
      });
    }
  }

  update(game, dt) {
    if (game.phase === 'paused') return;
    this.time += dt;
    const target = game.phase === 'title' ? 0 : Math.max(0, game.count - 5);
    this.viewRow = mix(this.viewRow, target, 1 - Math.exp(-dt * 11));
    this.shake *= Math.exp(-dt * 15);
    this.landing = Math.max(0, this.landing - dt);
    if (this.popup) this.popup.life -= dt;
    if (this.falling) this.falling.age += dt;
    this.bits = this.bits.filter((bit) => bit.life > 0);
    for (const bit of this.bits) {
      bit.life -= dt;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      bit.vy += 310 * dt;
    }
  }

  draw(game) {
    const ctx = this.ctx;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const pixelsX = Math.round(w * ratio);
    const pixelsY = Math.round(h * ratio);
    if (this.canvas.width !== pixelsX || this.canvas.height !== pixelsY) {
      this.canvas.width = pixelsX;
      this.canvas.height = pixelsY;
    }
    ctx.setTransform(pixelsX / w, 0, 0, pixelsY / h, 0, 0);

    const wide = w >= 702 && h >= 444;
    const title = game.phase === 'title';
    const center = title && wide ? w * .689 : w / 2;
    const scale = wide ? clamp(h / 535, .74, 1.58) : Math.min(w / FIELD.width, h / 565);
    const bay = wide ? Math.min(w * .60, 528, h * .78) : w;
    const ground = h * (title ? (wide ? .84 : .715) : .752);
    this.background(w, h, center, bay, ground, game.hue(1), wide);

    ctx.save();
    ctx.translate(center + Math.sin(this.time * 89) * this.shake, ground + Math.cos(this.time * 77) * this.shake);
    ctx.scale(scale, scale);
    if (title) this.attract(game, wide);
    else this.playfield(game);
    ctx.restore();
  }

  background(w, h, center, bay, ground, hue, wide) {
    const ctx = this.ctx;
    const dusk = ctx.createRadialGradient(center, h * .48, 10, center, h * .48, Math.max(w, h) * .7);
    dusk.addColorStop(0, '#222449');
    dusk.addColorStop(.54, '#11152c');
    dusk.addColorStop(1, '#080a18');
    ctx.fillStyle = dusk;
    ctx.fillRect(0, 0, w, h);

    const left = center - bay / 2;
    const right = center + bay / 2;
    if (this.backdrop.naturalWidth) {
      const scale = Math.max(bay / this.backdrop.naturalWidth, h / this.backdrop.naturalHeight);
      const photoW = this.backdrop.naturalWidth * scale;
      const photoH = this.backdrop.naturalHeight * scale;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, 0, bay, h);
      ctx.clip();
      ctx.globalAlpha = .76;
      ctx.drawImage(this.backdrop, center - photoW / 2, (h - photoH) / 2, photoW, photoH);
      ctx.restore();
    }

    if (wide) {
      const blend = ctx.createLinearGradient(left, 0, right, 0);
      blend.addColorStop(0, '#0d1023');
      blend.addColorStop(.15, '#0d102300');
      blend.addColorStop(.85, '#0d102300');
      blend.addColorStop(1, '#0d1023');
      ctx.fillStyle = blend;
      ctx.fillRect(left, 0, bay, h);
    }

    const veil = ctx.createLinearGradient(0, 0, 0, h);
    veil.addColorStop(0, '#070819aa');
    veil.addColorStop(.33, '#0a102930');
    veil.addColorStop(.73, '#0a102918');
    veil.addColorStop(1, '#080a19c9');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, w, h);

    const glow = ctx.createRadialGradient(center, ground - h * .16, 0, center, ground - h * .16, bay * .55);
    glow.addColorStop(0, hsla(hue, 91, 51, .22));
    glow.addColorStop(.56, hsla(275, 90, 52, .11));
    glow.addColorStop(1, hsla(hue, 90, 50, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    const horizon = ground - h * .19;
    for (let i = -8; i <= 8; i += 1) {
      line(ctx, center + i * bay * .027, horizon, center + i * bay * .123, h, '#80bcfa13');
    }
    for (let i = 1; i <= 9; i += 1) {
      const t = (i / 9) ** 2;
      const y = mix(horizon, h, t);
      const radius = mix(bay * .22, bay * .52, t);
      line(ctx, center - radius, y, center + radius, y, '#80bcfa15');
    }
    for (let i = 0; i < 48; i += 1) {
      const x = left + ((i * 197) % 499) / 499 * bay;
      const y = ((i * 113) % 277) / 277 * h;
      const twinkle = this.reduced ? .32 : .27 + .18 * Math.sin(this.time * 1.3 + i * 2);
      ctx.fillStyle = hsla(i % 2 ? 191 : 267, 83, 76, twinkle);
      ctx.fillRect(x, y, i % 8 ? 1 : 2, i % 8 ? 1 : 2);
    }
  }

  pedestal(width) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(0, 31);
    ctx.scale(1, .18);
    const light = ctx.createRadialGradient(0, 0, 2, 0, 0, width * .78);
    light.addColorStop(0, '#58edffa1');
    light.addColorStop(.49, '#4f98ff51');
    light.addColorStop(1, '#4f98ff00');
    ctx.fillStyle = light;
    ctx.fillRect(-width, -width, width * 2, width * 2);
    ctx.restore();
    polygon(ctx, [[-width / 2 - 17, 23], [-width / 2 - 2, 10], [width / 2 + 20, 10], [width / 2 + 21, 30], [-width / 2 - 17, 30]], '#172849');
    line(ctx, -width / 2 - 16, 28, width / 2 + 20, 28, '#6bd9fb9c');
  }

  attract(game, wide) {
    const ctx = this.ctx;
    const widths = wide ? [177, 163, 154, 146, 136, 127, 115, 106, 95] : [172, 156, 145, 133, 124, 111, 102, 90];
    const offsets = [-5, -4, -14, -5, 4, -7, 3, 11, 8];
    const hues = PALETTES[game.stage.palette];
    this.pedestal(widths[0]);
    for (const sign of [-1, 1]) {
      const x = sign * 119;
      const top = -FIELD.layer * (widths.length - 1) - 24;
      line(ctx, x, top, x, 18, '#84dbff30');
      for (let y = top; y < 18; y += 14) {
        line(ctx, x, y, x + sign * (Math.round(y / 14) % 3 === 0 ? 8 : 3), y, '#84dbff77');
      }
    }
    widths.forEach((width, i) => {
      block(ctx, { width, x: offsets[i] - width / 2, hue: hues[i % hues.length] }, -i * FIELD.layer);
    });
    const y = -widths.length * FIELD.layer - 12;
    const float = this.reduced ? 0 : Math.sin(this.time * 1.65) * 10;
    block(ctx, { width: 85, x: -32 + float, hue: hues[(widths.length + 1) % hues.length] }, y, true);
  }

  playfield(game) {
    const ctx = this.ctx;
    const base = this.viewRow * FIELD.layer;
    const nextY = base - game.blocks.length * FIELD.layer;
    const movingY = nextY - FIELD.hover;
    const top = game.top;
    if (!top) return;
    if (base < 105) {
      ctx.save();
      ctx.translate(0, base);
      this.pedestal(game.stage.width);
      ctx.restore();
    }
    if (game.moving) {
      const piece = game.moving;
      const error = Math.abs(piece.x - top.x);
      const aligned = error <= Math.min(game.stage.perfect, top.width * .24);
      const accent = aligned ? '#b8fff2' : '#88cfff75';
      const rail = FIELD.rail - 8;
      const railY = movingY + 27;
      line(ctx, -rail, railY, rail, railY, '#a6caff4e');
      for (let x = -rail; x <= rail; x += 16) {
        line(ctx, x, railY, x, railY + 4, '#a6caff52');
      }
      ctx.fillStyle = aligned ? '#a6fff029' : '#7eb0ff10';
      ctx.fillRect(top.x, railY, top.width, nextY + 20 - railY);
      ctx.setLineDash([3, 4]);
      line(ctx, top.x, railY, top.x, nextY + 20, accent);
      line(ctx, top.x + top.width, railY, top.x + top.width, nextY + 20, accent);
      ctx.setLineDash([]);
      ctx.strokeStyle = accent;
      ctx.strokeRect(top.x, nextY, top.width, 22);
      block(ctx, piece, movingY, true);
    }
    game.blocks.forEach((piece, i) => {
      const y = base - i * FIELD.layer;
      if (y > 160) return;
      const drop = i === this.landingRow ? FIELD.hover * (this.landing / FIELD.settle) ** 2 : 0;
      block(ctx, piece, y - drop, this.landing > .07 && i === this.landingRow);
    });
    if (this.falling && this.falling.age < 1) {
      const { x, width, row, age } = this.falling;
      const center = x + width / 2;
      ctx.save();
      ctx.globalAlpha = 1 - age;
      ctx.translate(center + Math.sign(center - top.x - top.width / 2) * age * 48,
        base - row * FIELD.layer - FIELD.hover + 380 * age * age);
      ctx.rotate(age * (center < 0 ? -2.4 : 2.4));
      block(ctx, { ...this.falling, x: -width / 2 }, 0);
      ctx.restore();
    }
    for (const bit of this.bits) {
      ctx.fillStyle = hsla(bit.hue, 96, 78, clamp(bit.life * 2.8, 0, 1));
      ctx.fillRect(bit.x, base + bit.y, bit.size, bit.size);
    }
    if (this.popup?.life > 0) {
      const { x, row, kind, points, combo, life } = this.popup;
      const popupX = clamp(x, -112, 112);
      const y = base - row * FIELD.layer - 61 - (1.05 - life) * 27;
      ctx.save();
      ctx.globalAlpha = Math.min(1, life * 3);
      ctx.textAlign = 'center';
      ctx.shadowColor = '#071221';
      ctx.shadowBlur = 9;
      ctx.font = `900 ${kind === 'perfect' ? 23 : 18}px system-ui`;
      ctx.fillStyle = kind === 'perfect' ? '#a9fff3' : '#e4eeff';
      ctx.fillText(kind === 'perfect' ? 'PERFECT!' : `+${points}`, popupX, y);
      if (kind === 'perfect') {
        ctx.font = '800 11px system-ui';
        ctx.fillStyle = '#f3e0ff';
        ctx.fillText(combo > 1 ? `+${points}  ·  ${combo}× COMBO` : `+${points}`, popupX, y + 17);
      }
      ctx.restore();
    }
  }
}
