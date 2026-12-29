import { PALETTE as C, RULES, VIEW, slotPosition } from './config.js';

const TAU = Math.PI * 2;
const smooth = t => t * t * (3 - 2 * t);

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.particles = [];
    this.popup = null;
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(w * ratio));
    const height = Math.max(1, Math.round(h * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.w = w;
    this.h = h;
    this.ratio = ratio;
    this.narrow = w / h < 1.4;
  }

  layout(title) {
    const { w, h, narrow } = this;
    const width = title && !narrow ? w * 0.67 : w;
    const height = title && narrow ? h * 0.45 : h;
    const scale = Math.min(width / VIEW.width, height / VIEW.height);
    return {
      scale,
      x: (title && !narrow ? w * 0.34 : 0) + (width - VIEW.width * scale) / 2,
      y: (height - VIEW.height * scale) / 2 + (title && narrow ? h * 0.045 : 0),
    };
  }

  hitTest(x, y, count) {
    const board = this.layout(false);
    if (!board.scale) return -1;
    x = (x - board.x) / board.scale;
    y = (y - board.y) / board.scale;
    if (y < 236 || y > 570) return -1;
    for (let slot = 0; slot < count; slot++) {
      if (Math.abs(x - slotPosition(slot, count)) <= 102) return slot;
    }
    return -1;
  }

  resetEffects() {
    this.particles.length = 0;
    this.popup = null;
    this.shake = 0;
  }

  effect(event, count) {
    if (event.type !== 'hit' && event.type !== 'miss') return;
    const x = slotPosition(event.slot, count);
    const hit = event.type === 'hit';
    const color = hit ? C.gold : C.rose;
    this.popup = { x, life: 0.86, color, text: hit ?
      '+' + event.points + (event.combo > 1 ? '  /  ×' + event.combo + ' COMBO' : '') : 'EMPTY' };
    if (this.reduced) return;
    this.shake = hit ? 4 : 11;
    for (let i = 0; i < (hit ? 34 : 18); i++) {
      const angle = Math.random() * TAU;
      const speed = 70 + Math.random() * 270;
      this.particles.push({ x, y: 416, vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 85, life: 0.26 + Math.random() * 0.52,
        size: 2 + Math.random() * 5, color: i % 3 ? color : C.aqua });
    }
  }

  ellipse(x, y, rx, ry, fill, stroke, width = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  gradient(x0, y0, x1, y1, stops) {
    const gradient = this.ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
    return gradient;
  }

  glow(x, y, radius, center) {
    const gradient = this.ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, center);
    gradient.addColorStop(1, 'transparent');
    return gradient;
  }

  background(title) {
    const { ctx, w, h, image } = this;
    ctx.fillStyle = this.gradient(0, 0, w, h, [[0, C.ink], [0.57, C.navy], [1, '#171035']]);
    ctx.fillRect(0, 0, w, h);
    if (image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale;
      const ih = image.naturalHeight * scale;
      ctx.globalAlpha = 0.73;
      ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }
    const cx = w * (title && !this.narrow ? 0.72 : 0.5);
    const cy = h * (title && this.narrow ? 0.26 : 0.48);
    ctx.fillStyle = this.glow(cx, cy, Math.max(w * 0.43, h * 0.45), '#4a3da37d');
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = this.gradient(0, 0, 0, h, [[0, '#08091870'], [0.52, '#08091800'], [1, '#070815d9']]);
    ctx.fillRect(0, 0, w, h);
  }

  arena(clock, title) {
    const ctx = this.ctx;
    this.ellipse(640, 445, 566, 201, this.glow(640, 451, 580, '#393da96b'));
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#8c9dff23';
    ctx.beginPath();
    for (let i = -9; i <= 9; i++) {
      ctx.moveTo(640 + i * 26, 332);
      ctx.lineTo(640 + i * 96, 650);
    }
    for (let i = 0; i < 7; i++) {
      const y = 350 + i * i * 7;
      const dx = 322 + i * 61;
      ctx.moveTo(640 - dx, y);
      ctx.lineTo(640 + dx, y);
    }
    ctx.stroke();

    ctx.save();
    ctx.strokeStyle = '#8c9dff2e';
    ctx.setLineDash([3, 10]);
    this.ellipse(640, 325, 550, 192, null, '#8c9dff42');
    ctx.restore();

    for (let i = 0; i < 40; i++) {
      const x = 105 + (i * 181 % 1079);
      const y = 102 + (i * 97 % 400) + Math.sin(clock * 0.6 + i) * 8;
      ctx.globalAlpha = 0.15 + (Math.sin(clock * 1.4 + i) + 1) * 0.24;
      this.ellipse(x, y, i % 7 === 0 ? 2.8 : 1.5, i % 7 === 0 ? 2.8 : 1.5, i % 2 ? C.aqua : C.violet);
    }
    ctx.globalAlpha = 1;

    this.ellipse(640, 486, 536, 83, '#080a24ca', '#4b57a5', 2);
    this.ellipse(640, 473, 536, 83, this.gradient(0, 390, 0, 558, [[0, '#3a437c'], [0.45, '#191f43'], [1, '#121630']]), '#8e9be475', 2);
    this.ellipse(640, 466, 516, 70, '#181d3c', '#7e8be064');
    ctx.beginPath();
    ctx.ellipse(640, 473, 536, 83, 0, 0.22, Math.PI - 0.22);
    ctx.strokeStyle = this.gradient(106, 0, 1174, 0, [[0, '#9a67ff00'], [0.28, C.violet], [0.65, C.aqua], [1, '#78ffe200']]);
    ctx.lineWidth = 2.5;
    ctx.stroke();
    if (title) {
      ctx.fillStyle = '#a7b2e0';
      ctx.font = this.narrow ? '650 24px system-ui' : '600 15px system-ui';
      ctx.textAlign = 'center';
      ctx.letterSpacing = '5px';
      ctx.fillText('OBSERVATION ARRAY', 640, 609);
      ctx.letterSpacing = '0px';
    }
  }

  pad(x, index, active, open) {
    const ctx = this.ctx;
    const tint = active ? C.aqua : '#7889d3';
    this.ellipse(x, 464, 91, 26, '#10152f', open ? C.gold : tint, active ? 2 : 1);
    this.ellipse(x, 464, 78, 20, active ? '#438f931d' : '#2d396265', '#7e9be84d');
    ctx.fillStyle = active ? C.white : '#b2bee9';
    ctx.textAlign = 'center';
    ctx.font = this.narrow ? '700 30px system-ui' : '650 19px system-ui';
    ctx.fillText(String(index + 1).padStart(2, '0'), x, 525);
  }

  orb(x, y, radius) {
    const ctx = this.ctx;
    this.ellipse(x, y, radius * 2.55, radius * 2.55, this.glow(x, y, radius * 2.55, '#ffb44b6b'));
    const glass = ctx.createRadialGradient(x - radius * 0.35, y - radius * 0.43, 1, x + 3, y + 4, radius * 1.15);
    [[0, '#fffae2'], [0.28, '#ffec9d'], [0.58, '#ffc052'], [0.83, '#c7612f'], [1, '#4e2355']]
      .forEach(([offset, color]) => glass.addColorStop(offset, color));
    this.ellipse(x, y, radius, radius, glass, '#ffda94', 1.5);
    this.ellipse(x - radius * 0.25, y - radius * 0.41, radius * 0.39, radius * 0.19, '#fffdf4ac');
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.28);
    this.ellipse(0, 1, radius * 1.24, radius * 0.43, null, '#ffeab1ab', 1.4);
    ctx.restore();
  }

  capsule(x, y, scale, accent, depth) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const body = this.gradient(-90, 0, 90, 0, [[0, '#161a49'], [0.15, '#3a427e'], [0.32, '#8584d3'],
      [0.46, '#5b5faf'], [0.75, '#2d326c'], [0.93, '#161d48'], [1, '#545991']]);
    const top = this.gradient(-60, -171, 78, -122, [[0, '#8d93d4'], [0.55, '#3e467a'], [1, '#202a59']]);
    ctx.beginPath();
    ctx.moveTo(-76, -10);
    ctx.lineTo(-62, -145);
    ctx.bezierCurveTo(-59, -179, 59, -179, 62, -145);
    ctx.lineTo(76, -10);
    ctx.bezierCurveTo(76, 25, -76, 25, -76, -10);
    ctx.closePath();
    ctx.fillStyle = body;
    ctx.fill();
    ctx.strokeStyle = '#b1b9fdad';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    this.ellipse(0, -144, 62, 21, top, '#d9ddff85', 1.4);
    this.ellipse(0, -144, 39, 12, '#1d244a', '#b5b7f187');
    this.ellipse(0, -146, 23, 6, accent);
    ctx.fillStyle = this.gradient(-54, -121, -31, -12, [[0, '#def5ff63'], [1, '#9cc8ff00']]);
    ctx.beginPath();
    ctx.moveTo(-54, -119);
    ctx.quadraticCurveTo(-48, -113, -33, -111);
    ctx.lineTo(-36, -22);
    ctx.quadraticCurveTo(-51, -25, -58, -32);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, -22, 75, 26, 0, 0.03, Math.PI - 0.03);
    ctx.strokeStyle = '#0d1439';
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#141c45';
    ctx.beginPath();
    ctx.roundRect(-18, -95, 36, 25, 7);
    ctx.fill();
    for (let i = -1; i <= 1; i++) this.ellipse(i * 8, -82, 1.6, 3.6, i === 0 ? accent : '#7d91c6');
    if (depth > 0) this.ellipse(0, -8, 75, 20, null, '#b4bffd50');
    ctx.restore();
  }

  pieces(game, clock, title, hover) {
    const { level, step, time } = game;
    const count = level.cups;
    for (let slot = 0; slot < count; slot++) {
      this.pad(slotPosition(slot, count), slot, !title && step === 'guess' && hover === slot,
        !title && game.cups.some(cup => cup.slot === slot && cup.open && cup.ball));
    }

    const pair = step === 'shuffle' ? game.swaps[game.move] : null;
    const p = pair ? smooth(Math.min(time / level.speed, 1)) : 0;
    const pieces = game.cups.map(cup => {
      const start = pair?.indexOf(cup.slot) ?? -1;
      const travel = start >= 0 ? p : 0;
      const depth = Math.sin(travel * Math.PI) * (start === 0 ? -1 : 1);
      const slot = start >= 0 ? cup.slot + (pair[1 - start] - cup.slot) * travel : cup.slot;
      const lift = title ? (cup.ball ? 114 : 16) + Math.sin(clock * 1.9 + cup.slot) * 10 :
        step === 'peek' ? (cup.ball ? 112 : 0) :
        step === 'hide' && cup.ball ? 112 * (1 - smooth(Math.min(time / RULES.lift, 1))) :
        cup.open ? 107 * (cup === game.lastGuess && step === 'reveal' ? smooth(Math.min(time / 0.23, 1)) : 1) : 0;
      return { cup, x: slotPosition(slot, count), depth, lift };
    }).sort((a, b) => a.depth - b.depth);

    for (const { x, depth } of pieces) this.ellipse(x, 460 + depth * 62, 93, 23, '#080a20ba');
    for (const { cup, x, depth, lift } of pieces) {
      const y = 451 + depth * 75;
      if (cup.ball && lift > 23) this.orb(x, y - 26 + (title ? Math.sin(clock * 2.4) * 7 : 0), 29);
      const accent = title && cup.ball || cup.open && cup.ball ? C.gold :
        cup.open ? C.rose : C.aqua;
      this.capsule(x, y - lift, 1 + depth * 0.12, accent, depth);
    }
  }

  effects(dt) {
    const ctx = this.ctx;
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 440 * dt;
      if (particle.life <= 0) continue;
      ctx.globalAlpha = Math.min(1, particle.life * 3);
      ctx.fillStyle = particle.color;
      ctx.fillRect(particle.x, particle.y, particle.size, particle.size);
    }
    this.particles = this.particles.filter(particle => particle.life > 0);
    if (this.popup?.life > 0) {
      const { x, life, text, color } = this.popup;
      ctx.globalAlpha = Math.min(1, life * 4);
      ctx.font = '800 28px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = C.ink;
      ctx.fillStyle = color;
      const y = 256 + (this.reduced ? 0 : life * 52);
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
      this.popup.life -= dt;
    }
    ctx.globalAlpha = 1;
  }

  draw(game, elapsed, dt, hover) {
    const { ctx, ratio } = this;
    if (!this.w || !this.h) return;
    const title = game.phase === 'title';
    const { x, y, scale } = this.layout(title);
    const clock = this.reduced ? 0 : elapsed;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.background(title);
    this.shake = Math.max(0, this.shake - dt * 43);
    ctx.translate(x + Math.sin(clock * 105) * this.shake * scale, y);
    ctx.scale(scale, scale);
    this.arena(clock, title);
    this.pieces(game, clock, title, hover);
    if (!title) this.effects(game.phase === 'paused' ? 0 : dt);
  }
}
