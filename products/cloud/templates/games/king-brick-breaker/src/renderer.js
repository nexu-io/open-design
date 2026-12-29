import { FIELD as F, GRID as G, GEMS } from './config.js';

const TAU = Math.PI * 2;
const random = Math.random;
const font = 'system-ui, sans-serif';

function linear(ctx, x, y, x2, y2, stops) {
  const gradient = ctx.createLinearGradient(x, y, x2, y2);
  stops.forEach(([at, color]) => gradient.addColorStop(at, color));
  return gradient;
}

function radial(ctx, x, y, radius, inner, outer = '#0000') {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  return gradient;
}

function polygon(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
}

function round(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function label(ctx, text, x, y, color, size = 10, weight = 700, align = 'center') {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function makeGem(palette) {
  const sprite = document.createElement('canvas');
  sprite.width = 2 * (G.width + 12);
  sprite.height = 2 * (G.height + 12);
  const ctx = sprite.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(6, 4);
  const w = G.width, h = G.height;
  const [shine, light, mid, dark] = palette;
  ctx.shadowColor = '#020618bd';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;
  round(ctx, 0, 0, w, h, 7);
  ctx.fillStyle = dark;
  ctx.fill();
  ctx.shadowBlur = ctx.shadowOffsetY = 0;
  ctx.fillStyle = linear(ctx, 0, 0, w, h, [[0, shine], [.25, light], [.69, mid], [1, dark]]);
  round(ctx, 0, 0, w, h - 3, 6);
  ctx.fill();
  ctx.fillStyle = linear(ctx, 0, 3, w * .4, h, [[0, light], [.42, mid], [1, dark]]);
  round(ctx, 4, 4, w - 8, h - 12, 4);
  ctx.fill();
  polygon(ctx, [[4, 9], [9, 4], [w - 8, 4], [w - 4, 8], [w - 4, 12], [4, 20]]);
  ctx.fillStyle = '#ffffff18';
  ctx.fill();
  ctx.strokeStyle = '#ffffff64';
  ctx.lineWidth = .7;
  ctx.beginPath();
  ctx.moveTo(5, 6);
  ctx.quadraticCurveTo(5, 2.6, 10, 2.6);
  ctx.lineTo(w - 10, 2.6);
  ctx.stroke();
  return sprite;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.sprites = GEMS.map(makeGem);
    this.dust = Array.from({ length: 32 }, () => ({
      x: random() * F.width, y: random() * F.height, radius: .35 + random() * 1.25, phase: random() * TAU,
    }));
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.reset();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  reset() {
    this.sparks = [];
    this.popups = [];
    this.rings = [];
    this.shake = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(rect.width * ratio));
    this.canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }

  consume(events) {
    for (const event of events) {
      const { type, x, y, tint, points, combo } = event;
      if (type === 'break') {
        const color = GEMS[tint][1];
        this.burst(x, y, color, this.reduced ? 4 : 15);
        this.rings.push({ x, y, color, life: .34, max: .34, size: 29 });
        this.popups.push({ x, y, points, combo, color, life: .85 });
        this.shake = this.reduced ? 0 : Math.min(6, this.shake + (combo > 2 ? 2.9 : 1.7));
      } else if (type === 'hit' && !this.reduced && random() < .42 && this.sparks.length < 165) {
        this.burst(x, y, GEMS[tint][0], 2);
      } else if (type === 'land' && this.rings.length < 25) {
        this.rings.push({ x, y, color: '#9cffec', life: .22, max: .22, size: 13 });
      }
    }
    this.sparks = this.sparks.slice(-260);
    this.popups = this.popups.slice(-20);
    this.rings = this.rings.slice(-35);
  }

  burst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const angle = random() * TAU;
      const speed = 30 + random() * 145;
      const life = .22 + random() * .34;
      this.sparks.push({ x, y, color, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, size: 1 + random() * 4 });
    }
  }

  draw(game, dt) {
    const ctx = this.ctx;
    if (game.phase !== 'paused') {
      if (!this.reduced) this.time += dt;
      this.updateEffects(dt);
    }
    ctx.setTransform(this.canvas.width / F.width, 0, 0, this.canvas.height / F.height, 0, 0);
    this.background(game.phase === 'ready');
    if (game.phase === 'ready') this.emblem();
    else {
      this.arena(game);
      this.effects();
    }
  }

  background(title) {
    const ctx = this.ctx;
    ctx.fillStyle = linear(ctx, 0, 0, F.width, F.height, [[0, '#1a2a4a'], [.5, '#091326'], [1, '#180f29']]);
    ctx.fillRect(0, 0, F.width, F.height);
    const img = this.image;
    if (img.naturalWidth) {
      const scale = Math.max(F.width / img.naturalWidth, F.height / img.naturalHeight);
      const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
      ctx.drawImage(img, (F.width - w) / 2, (F.height - h) / 2, w, h);
    }
    ctx.fillStyle = linear(ctx, 0, 0, 0, F.height, [[0, '#08101c58'], [.32, '#0a172347'], [.71, '#080e1c70'], [1, '#060b19db']]);
    ctx.fillRect(0, 0, F.width, F.height);
    ctx.fillStyle = radial(ctx, 195, title ? 202 : 310, title ? 238 : 330, '#22b1d728');
    ctx.fillRect(0, 0, F.width, F.height);
    for (const point of this.dust) {
      const y = (point.y + F.height - this.time * (2 + point.radius) % F.height) % F.height;
      ctx.globalAlpha = .16 + .27 * (1 + Math.sin(this.time * 1.7 + point.phase)) / 2;
      ctx.fillStyle = '#a1edff';
      ctx.beginPath();
      ctx.arc(point.x, y, point.radius, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  emblem() {
    const ctx = this.ctx;
    const t = this.time;
    ctx.save();
    ctx.translate(195, 183);
    ctx.fillStyle = radial(ctx, 0, 0, 145, '#33daf24a');
    ctx.fillRect(-145, -145, 290, 290);

    ctx.save();
    ctx.rotate(-.27);
    ctx.strokeStyle = '#73eaff43';
    ctx.lineWidth = 1;
    for (const radius of [109, 126, 140]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, radius, radius * .46, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.rotate(.07);
    ctx.setLineDash([3, 8]);
    ctx.strokeStyle = '#a7f6ff87';
    ctx.beginPath();
    ctx.ellipse(0, 0, 133, 64, 0, .15, 2.85);
    ctx.stroke();
    ctx.restore();

    const gems = [
      [-103, -36, 0, -.23, .91], [-77, 59, 2, -.24, .76], [-120, 36, 1, -.36, .62],
      [91, -55, 1, .27, .78], [118, 26, 0, .29, .98], [73, 72, 3, .28, .66],
    ];
    gems.forEach(([x, y, tint, angle, scale], i) => {
      ctx.save();
      ctx.translate(x, y + Math.sin(t * 1.5 + i) * 5);
      ctx.rotate(angle + Math.sin(t + i) * .08);
      ctx.scale(scale, scale);
      this.gem(-G.width / 2, -G.height / 2, tint, [8, 16, 12, 20, 10, 24][i]);
      ctx.restore();
    });

    ctx.translate(0, Math.sin(t * 1.7) * 3);
    polygon(ctx, [[0, -82], [68, -39], [68, 36], [0, 82], [-68, 36], [-68, -39]]);
    ctx.fillStyle = linear(ctx, -60, -65, 56, 65, [[0, '#9feff3'], [.25, '#335873'], [.58, '#12273a'], [.81, '#67b9c5'], [1, '#182953']]);
    ctx.shadowColor = '#64eafa61';
    ctx.shadowBlur = 24;
    ctx.fill();
    ctx.shadowBlur = 0;
    polygon(ctx, [[0, -76], [62, -36], [62, 33], [0, 74], [-62, 33], [-62, -36]]);
    ctx.fillStyle = linear(ctx, -70, -54, 0, 80, [[0, '#193b53'], [.6, '#0d1a34'], [1, '#122f45']]);
    ctx.fill();
    ctx.strokeStyle = '#b6eff279';
    ctx.stroke();
    polygon(ctx, [[0, -63], [52, -30], [52, 26], [0, 61], [-52, 26], [-52, -30]]);
    ctx.strokeStyle = '#6b9eb34d';
    ctx.stroke();
    const crown = [[-45, -20], [-22, -6], [0, -38], [23, -6], [45, -20], [34, 26], [-34, 26]];
    polygon(ctx, crown);
    ctx.fillStyle = linear(ctx, 0, -38, 1, 27, [[0, '#fff7d6'], [.39, '#ffda93'], [.67, '#e49549'], [1, '#ffd07a']]);
    ctx.shadowBlur = 19;
    ctx.shadowColor = '#f1a55474';
    ctx.fill();
    ctx.shadowBlur = 0;
    polygon(ctx, [[-45, -20], [-22, -6], [0, -38], [0, 6], [-34, 26]]);
    ctx.fillStyle = '#fff2c957';
    ctx.fill();
    polygon(ctx, [[0, -10], [10, 3], [0, 15], [-10, 3]]);
    ctx.fillStyle = '#785341';
    ctx.fill();
    polygon(ctx, [[0, -7], [7, 3], [0, 12], [-7, 3]]);
    ctx.fillStyle = '#e8ffff';
    ctx.fill();
    ctx.fillStyle = '#fac479';
    ctx.fillRect(-32, 32, 64, 4);

    for (const [x, y] of [[-120, -7], [102, 62], [32, -84], [-64, 81], [136, -19]]) {
      const pulse = 2.5 + Math.sin(t * 2 + x) * 1.5;
      ctx.fillStyle = '#a8faff';
      polygon(ctx, [[x, y - 2 * pulse], [x + pulse, y], [x, y + 2 * pulse], [x - pulse, y]]);
      ctx.fill();
    }
    ctx.restore();
  }

  gem(x, y, tint, hp, flash = 0) {
    const ctx = this.ctx;
    ctx.drawImage(this.sprites[tint], x - 6, y - 4, G.width + 12, G.height + 12);
    if (flash > 0) {
      round(ctx, x, y, G.width, G.height - 3, 6);
      ctx.fillStyle = `rgba(233,255,250,${flash * 5})`;
      ctx.fill();
    }
    ctx.shadowColor = '#09102fdd';
    ctx.shadowBlur = 3;
    label(ctx, hp, x + G.width / 2, y + G.height / 2 - 1, '#fff8fa', 15, 850);
    ctx.shadowBlur = 0;
  }

  arena(game) {
    const ctx = this.ctx;
    const { left, right, ceiling, floor, danger } = F;
    ctx.save();
    if (this.shake > .1) ctx.translate(Math.sin(this.time * 97) * this.shake / 2, Math.cos(this.time * 131) * this.shake / 2);
    ctx.fillStyle = linear(ctx, 0, ceiling, 0, floor, [[0, '#07142bc7'], [.55, '#0b1c3c7d'], [1, '#0a142bc7']]);
    round(ctx, left, ceiling, right - left, floor - ceiling, 12);
    ctx.fill();
    ctx.strokeStyle = '#769acc5c';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.strokeStyle = '#a8cfff12';
    ctx.beginPath();
    for (let x = 34; x < right; x += 46) { ctx.moveTo(x, 127); ctx.lineTo(x, floor - 16); }
    for (let y = 157; y < danger; y += 40) { ctx.moveTo(left + 6, y); ctx.lineTo(right - 6, y); }
    ctx.stroke();
    ctx.fillStyle = linear(ctx, left, ceiling, right, ceiling, [[0, '#5696bf00'], [.5, '#92fcf5'], [1, '#5696bf00']]);
    ctx.fillRect(left + 10, ceiling - 1, right - left - 20, 2);
    label(ctx, 'REBOUND WALL', F.width / 2, ceiling + 14, '#94b5cf', 8, 730);
    ctx.setLineDash([4, 5]);
    ctx.strokeStyle = '#ffc08482';
    ctx.beginPath();
    ctx.moveTo(left + 10, danger);
    ctx.lineTo(right - 10, danger);
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, 'BREACH LINE', right - 12, danger + 11, '#ecb891', 8, 730, 'right');

    for (const brick of game.bricks) {
      if (brick.hp > 0) this.gem(brick.x, brick.fromY, brick.tint, brick.hp, brick.flash);
    }
    if (game.phase === 'playing' && !game.volley && game.angle !== null) this.trajectory(game.guide());
    if (game.volley?.landing !== null && game.volley?.landing !== undefined) {
      ctx.strokeStyle = '#b0ffde';
      ctx.beginPath();
      ctx.ellipse(game.volley.landing, floor, 10, 3, 0, 0, TAU);
      ctx.stroke();
    }
    if (!game.volley || game.volley.pending) this.launcher(game);
    this.balls(game.balls);
    ctx.restore();
  }

  trajectory(points) {
    const ctx = this.ctx;
    let carry = 7, total = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      let d = carry;
      for (; d < length; d += 10) {
        ctx.globalAlpha = Math.max(.28, .95 - (total + d) / 1100);
        ctx.fillStyle = '#b2ffe9';
        ctx.beginPath();
        ctx.arc(a.x + dx * d / length, a.y + dy * d / length, d < 40 && i === 1 ? 2 : 1.45, 0, TAU);
        ctx.fill();
      }
      carry = d - length;
      total += length;
      ctx.globalAlpha = 1;
      ctx.strokeStyle = b.brick ? '#fff0b9' : '#a0ffde9e';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.brick ? 6 : 4, 0, TAU);
      ctx.stroke();
    }
  }

  launcher(game) {
    const ctx = this.ctx, x = game.launchX, y = F.floor;
    ctx.fillStyle = radial(ctx, x, y, 27, '#69ffdb6c');
    ctx.fillRect(x - 27, y - 27, 54, 54);
    ctx.fillStyle = '#203d55';
    ctx.beginPath();
    ctx.ellipse(x, y + 3, 14, 4.5, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#c8fff1';
    ctx.beginPath();
    ctx.arc(x, y, 6.2, 0, TAU);
    ctx.fill();
    label(ctx, `×${game.volley?.pending ?? game.stageData.balls}`, x, y + 19, '#d7fff1', 12, 800);
  }

  balls(balls) {
    const ctx = this.ctx;
    if (!balls.length) return;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = '#57e9f49c';
    ctx.beginPath();
    for (const { x, y, vx, vy } of balls) {
      ctx.moveTo(x, y);
      ctx.lineTo(x - vx * .017, Math.min(F.floor, y - vy * .017));
    }
    ctx.stroke();
    ctx.shadowColor = '#8dffe7';
    ctx.shadowBlur = 7;
    ctx.fillStyle = '#ecfff7';
    ctx.beginPath();
    for (const { x, y } of balls) {
      ctx.moveTo(x + F.radius, y);
      ctx.arc(x, y, F.radius, 0, TAU);
    }
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  updateEffects(dt) {
    this.shake = Math.max(0, this.shake - dt * 24);
    this.sparks = this.sparks.filter(spark => {
      spark.life -= dt;
      spark.vy += dt * 185;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      return spark.life > 0;
    });
    this.rings = this.rings.filter(ring => (ring.life -= dt) > 0);
    this.popups = this.popups.filter(popup => {
      popup.life -= dt;
      if (!this.reduced) popup.y -= dt * 30;
      return popup.life > 0;
    });
  }

  effects() {
    const ctx = this.ctx;
    for (const ring of this.rings) {
      const age = 1 - ring.life / ring.max;
      ctx.globalAlpha = (1 - age) * .72;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, 4 + age * ring.size, 0, TAU);
      ctx.stroke();
    }
    for (const spark of this.sparks) {
      ctx.globalAlpha = spark.life / spark.max;
      ctx.fillStyle = spark.color;
      const s = spark.size * ctx.globalAlpha;
      polygon(ctx, [[spark.x - s, spark.y], [spark.x, spark.y - s], [spark.x + s, spark.y], [spark.x, spark.y + s]]);
      ctx.fill();
    }
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.shadowColor = '#050923';
      ctx.shadowBlur = 6;
      label(ctx, `+${popup.points}`, popup.x, popup.y, '#fff0c1', 15, 900);
      if (popup.combo >= 2) label(ctx, `×${popup.combo} CHAIN`, popup.x, popup.y + 14, popup.color, 9, 800);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }
}
