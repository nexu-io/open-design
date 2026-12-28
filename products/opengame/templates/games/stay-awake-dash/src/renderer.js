import { COLORS, FIELD, RULES } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.resetEffects();
    this.motes = Array.from({ length: 28 }, (_, i) => ({
      x: (i * 91.73) % W, y: (i * 47.91) % H, r: 0.8 + i % 4 * 0.45
    }));
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resetEffects() {
    this.sparks = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(bounds.width * ratio));
    this.canvas.height = Math.max(1, Math.round(bounds.height * ratio));
  }

  gradient(x0, y0, x1, y1, stops) {
    const gradient = this.ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([offset, color]) => gradient.addColorStop(offset, color));
    return gradient;
  }

  glow(x, y, radius, inner, outer) {
    const gradient = this.ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, inner);
    gradient.addColorStop(1, outer);
    return gradient;
  }

  ellipse(x, y, rx, ry, color, border, thickness = 2) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, TAU);
    c.fillStyle = color;
    c.fill();
    if (border) {
      c.strokeStyle = border;
      c.lineWidth = thickness;
      c.stroke();
    }
  }

  label(text, x, y, size, color, outline = null) {
    const c = this.ctx;
    c.font = `900 ${size}px system-ui, sans-serif`;
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    if (outline) {
      c.strokeStyle = outline;
      c.lineWidth = 5;
      c.lineJoin = 'round';
      c.strokeText(text, x, y);
    }
    c.fillStyle = color;
    c.fillText(text, x, y);
  }

  backdropLayer(stage, energy, title) {
    const c = this.ctx;
    c.fillStyle = this.gradient(0, 0, 0, H, [
      [0, stage.sky], [0.36, COLORS.sky], [0.72, '#285955'], [1, COLORS.land]
    ]);
    c.fillRect(0, 0, W, H);

    if (this.backdrop.naturalWidth > 0) {
      const scale = Math.max(W / this.backdrop.naturalWidth, H / this.backdrop.naturalHeight);
      const w = this.backdrop.naturalWidth * scale;
      const h = this.backdrop.naturalHeight * scale;
      c.drawImage(this.backdrop, (W - w) / 2, (H - h) / 2, w, h);
    } else {
      this.ellipse(297, 177, 108, 108, this.glow(297, 177, 108, '#fff4a6a0', '#fff4a600'));
      for (let i = 0; i < 3; i++) {
        c.fillStyle = ['#557e88', '#366e6c', '#29514f'][i];
        c.beginPath();
        c.moveTo(0, 370 + i * 69);
        c.bezierCurveTo(151, 208 + i * 88, 282, 429 + i * 28, W, 274 + i * 76);
        c.lineTo(W, H);
        c.lineTo(0, H);
        c.fill();
      }
    }
    c.fillStyle = this.gradient(0, 0, 0, H, [
      [0, '#171b37e3'], [0.26, '#303457a1'], [0.53, '#142f3d2c'], [0.76, '#17273e63'], [1, '#11162dfb']
    ]);
    c.fillRect(0, 0, W, H);
    c.fillStyle = this.glow(195, title ? 408 : 441, 210, stage.sky + '65', stage.sky + '00');
    c.fillRect(0, 130, W, 520);
    if (energy < RULES.energy) {
      c.globalAlpha = (1 - energy / RULES.energy) * 0.6;
      c.fillStyle = this.glow(195, 353, 367, '#5f247400', '#55265f');
      c.fillRect(0, 0, W, H);
      c.globalAlpha = 1;
    }
  }

  scenery(title) {
    const c = this.ctx;
    const y = title ? 473 : 531;
    this.ellipse(195, y, 179, 52, this.glow(195, y, 176, '#1a253d99', '#1a253d00'));
    this.ellipse(195, y, 120, 28, '#1b353d51', '#b9f8cb50', 1.5);
    this.ellipse(195, y, 99, 21, '#4d8f754a', '#f5f8be65', 1);
    c.setLineDash([3, 7]);
    this.ellipse(195, y, 143, 37, '#0000', '#e8ffd765', 1);
    c.setLineDash([]);
    for (const mote of this.motes) {
      c.globalAlpha = 0.32 + 0.28 * Math.sin(this.time * 2.1 + mote.y);
      this.ellipse(
        mote.x + Math.sin(this.time * 0.8 + mote.y) * 9,
        mote.y + Math.cos(this.time * 0.9 + mote.x) * 11,
        mote.r, mote.r, '#fff2bf'
      );
    }
    c.globalAlpha = 1;
  }

  hero(game, title) {
    const c = this.ctx;
    const energy = game.energy / RULES.energy;
    const bob = Math.sin(this.time * 3.7) * 3 - game.z * 7;
    const x = 195 + game.x * 49;
    const y = title ? 408 : 465;
    this.ellipse(x, y + 63, 69, 18, this.glow(x, y + 63, 67, '#0c142388', '#0c142300'));
    c.save();
    c.translate(x, y + bob);
    c.scale(title ? 1.11 : 1, title ? 1.11 : 1);
    c.rotate(game.x * 0.16 + (1 - energy) * 0.12);

    const fur = this.gradient(-44, -86, 48, 24, [[0, '#fff2cf'], [0.48, '#e9a875'], [1, '#a45a58']]);
    const inner = this.gradient(0, -126, 0, -44, [[0, '#ffbbba'], [1, '#c06983']]);
    for (const side of [-1, 1]) {
      c.save();
      c.translate(side * 24, -59);
      c.rotate(side * (0.24 + (1 - energy) * 0.3) + Math.sin(this.time * 5) * 0.035);
      this.ellipse(0, -34, 17, 47, fur, '#4a2a46', 3.5);
      this.ellipse(0, -42, 8, 30, inner);
      this.ellipse(-5, -65, 3, 8, '#fff1d9a3');
      c.restore();
    }

    const coat = this.gradient(0, 3, 20, 63, [[0, '#b1fce0'], [0.43, '#54b9a9'], [1, '#316178']]);
    this.ellipse(-25, 56, 22, 11, fur, '#4a2a46', 3);
    this.ellipse(25, 56, 22, 11, fur, '#4a2a46', 3);
    this.ellipse(0, 28, 37, 33, coat, '#293b57', 3.5);
    this.ellipse(-34, 31, 10, 16, coat, '#293b57');
    this.ellipse(34, 31, 10, 16, coat, '#293b57');
    c.beginPath();
    c.moveTo(11, 8);
    c.quadraticCurveTo(42, 18, 66, 10 + Math.sin(this.time * 7) * 5);
    c.lineTo(62, 23);
    c.quadraticCurveTo(44, 37, 18, 25);
    c.closePath();
    c.fillStyle = '#e76685';
    c.strokeStyle = '#693548';
    c.lineWidth = 3;
    c.fill();
    c.stroke();
    this.ellipse(1, 13, 37, 14, '#ef7d88', '#73394e', 2.5);
    this.ellipse(0, -28, 52, 47, fur, '#4a2a46', 4);
    this.ellipse(-18, -62, 14, 4, '#fff1dab5');
    this.ellipse(0, -9, 36, 23, '#ffe6c7');

    const sleeping = game.phase === 'gameover' && energy === 0;
    const blink = this.time % 4.9 > 4.79;
    for (const side of [-1, 1]) {
      const eye = side * 19;
      this.ellipse(eye + side * 14, -12, 7, 3.5, '#ed9188');
      const opening = sleeping || blink ? 2.1 : 14 - (1 - energy) * 10;
      this.ellipse(eye, -29, 11, opening, '#fff8eb', '#693d50', 2.1);
      if (opening > 3) {
        this.ellipse(eye + game.x * 3, -29, 5.5, opening * 0.77, '#30283e');
        this.ellipse(eye - 1 + game.x * 3, -32, 2.1, 2.1, '#fff9e3');
      }
      c.beginPath();
      c.moveTo(eye - 9, -45);
      c.quadraticCurveTo(eye, -50 + (1 - energy) * side * 5, eye + 8, -45);
      c.strokeStyle = '#75454e';
      c.lineWidth = 3;
      c.lineCap = 'round';
      c.stroke();
    }
    this.ellipse(0, -13, 5.7, 3.7, '#a55264');
    this.ellipse(0, -2, sleeping ? 5 : 7, sleeping ? 7 : 3.8, '#80505b');
    if (!sleeping) this.ellipse(0, -3, 4.5, 1.2, '#ffeddb');

    c.beginPath();
    c.roundRect(-8, 35, 16, 15, 4);
    c.fillStyle = '#285064';
    c.fill();
    this.star(0, 42, 5.5, COLORS.gold);
    c.restore();
  }

  star(x, y, size, color) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x, y - size);
    c.lineTo(x + size * 0.28, y - size * 0.26);
    c.lineTo(x + size, y);
    c.lineTo(x + size * 0.28, y + size * 0.26);
    c.lineTo(x, y + size);
    c.lineTo(x - size * 0.28, y + size * 0.26);
    c.lineTo(x - size, y);
    c.lineTo(x - size * 0.28, y - size * 0.26);
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }

  wave(x, y, size, direction) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.scale(size * direction, size);
    c.rotate(-0.08);
    const haze = this.glow(0, 0, 65, '#c1a4ef88', '#9f74e700');
    this.ellipse(0, 0, 65, 53, haze);
    c.beginPath();
    c.moveTo(-48, 12);
    c.bezierCurveTo(-64, -4, -39, -10, -35, -23);
    c.bezierCurveTo(-28, -39, -5, -39, 4, -25);
    c.bezierCurveTo(18, -40, 43, -27, 41, -10);
    c.bezierCurveTo(61, -6, 59, 22, 38, 26);
    c.bezierCurveTo(7, 36, -37, 28, -48, 12);
    c.closePath();
    c.fillStyle = this.gradient(0, -35, 0, 31, [[0, '#f8e3ff'], [0.35, '#bfa4ee'], [1, '#785ba4']]);
    c.strokeStyle = '#513c77';
    c.lineWidth = 3;
    c.fill();
    c.stroke();
    this.ellipse(-18, -24, 10, 3, '#fff0ffc7');
    for (const eye of [4, 25]) {
      c.beginPath();
      c.moveTo(eye - 4, 0);
      c.quadraticCurveTo(eye, 6, eye + 5, 0);
      c.strokeStyle = '#48365e';
      c.lineWidth = 2.5;
      c.stroke();
    }
    this.ellipse(15, 12, 4, 5, '#634878');
    c.restore();
    this.label('Z', x - direction * 22 * size, y - 42 * size, 19 * size, '#fff4fc', '#5f487f');
    this.label('z', x - direction * 39 * size, y - 54 * size, 13 * size, '#ead4ff', '#5f487f');
  }

  lanes(cue) {
    const c = this.ctx;
    const side = cue.side === 'left' ? -1 : 1;
    const color = COLORS[cue.side];
    const lane = 195 + side * 105;
    c.fillStyle = this.glow(lane, 447, 105, color + '67', color + '00');
    c.fillRect(lane - 105, 334, 210, 224);
    this.ellipse(lane, 476, 49, 15, color + '22', color + 'bc', 2);
    this.label(side < 0 ? '←' : '→', lane, 453, 32, color, COLORS.ink);
    const progress = 1 - Math.max(0, cue.left / cue.duration);
    this.wave(195 - side * (163 - progress * 111), 327 + progress * 102, 0.55 + progress * 0.52, side);
    for (let i = 0; i < cue.taps; i++) {
      const x = lane + (i - (cue.taps - 1) / 2) * 17;
      this.ellipse(x, 479, 4.5, 4.5, i < cue.done ? COLORS.cream : COLORS.ink, color, 1.7);
    }
  }

  event({ type, side, points, streak }) {
    if (type === 'start') this.resetEffects();
    if (!['hit', 'tap', 'wrong', 'miss', 'win'].includes(type)) return;
    const good = type === 'hit' || type === 'tap' || type === 'win';
    const x = type === 'win' ? 195 : side === 'left' ? 102 : 288;
    const y = type === 'win' ? 362 : 428;
    const color = good ? COLORS[side] || COLORS.gold : COLORS.danger;
    if (type !== 'tap') {
      this.shake = good ? 2.4 : 8;
      this.flash = good ? 0.08 : 0.17;
      this.flashColor = color;
      this.popups.push({
        x, y: y - 35, life: 0.78, color,
        text: points ? `+${points}` : type === 'win' ? 'CLEAR!' : type === 'wrong' ? 'WRONG SIDE' : 'MISSED',
        combo: streak >= 2 ? `${streak}× STREAK` : ''
      });
    }
    const count = this.motion.matches ? 0 : type === 'win' ? 40 : type === 'tap' ? 7 : 17;
    for (let i = 0; i < count; i++) {
      const angle = i * TAU / count;
      const speed = 40 + Math.random() * 155;
      this.sparks.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
        life: 0.32 + Math.random() * 0.38, size: 1.8 + Math.random() * 4,
        color: i % 3 ? color : COLORS.cream
      });
    }
  }

  effects(dt) {
    const c = this.ctx;
    for (const spark of this.sparks) {
      spark.life -= dt;
      spark.vy += 160 * dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      c.globalAlpha = Math.max(0, Math.min(1, spark.life * 3));
      this.star(spark.x, spark.y, spark.size, spark.color);
    }
    this.sparks = this.sparks.filter(spark => spark.life > 0);
    for (const popup of this.popups) {
      popup.life -= dt;
      if (!this.motion.matches) popup.y -= dt * 58;
      c.globalAlpha = Math.max(0, Math.min(1, popup.life * 4));
      this.label(popup.text, popup.x, popup.y, popup.text.length > 6 ? 15 : 26, popup.color, COLORS.ink);
      if (popup.combo) this.label(popup.combo, popup.x, popup.y + 23, 12, COLORS.gold, COLORS.ink);
    }
    this.popups = this.popups.filter(popup => popup.life > 0);
    c.globalAlpha = 1;
    this.shake *= Math.exp(-dt * 19);
    this.flash *= Math.exp(-dt * 14);
  }

  draw(game, dt) {
    const c = this.ctx;
    const title = game.phase === 'title';
    const elapsed = game.phase === 'paused' ? 0 : dt;
    if (!this.motion.matches) this.time += elapsed;
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.backdropLayer(game.stage, game.energy, title);
    c.save();
    if (!this.motion.matches) {
      c.translate(Math.sin(this.time * 109) * this.shake, Math.cos(this.time * 73) * this.shake * 0.6);
    }
    this.scenery(title);
    if (title) {
      this.star(91, 330, 11 + Math.sin(this.time * 3) * 3, COLORS.gold);
      this.star(301, 361, 16 + Math.sin(this.time * 3 + 1) * 4, COLORS.gold);
      this.wave(73, 425 + Math.sin(this.time * 2.7) * 8, 0.66, 1);
      this.wave(319, 438 + Math.sin(this.time * 2.4 + 1) * 8, 0.56, -1);
    } else if (game.cue) {
      this.lanes(game.cue);
    }
    this.hero(game, title);
    this.effects(elapsed);
    c.restore();
    if (this.flash > 0.004 && !this.motion.matches) {
      c.globalAlpha = this.flash;
      c.fillStyle = this.flashColor;
      c.fillRect(0, 0, W, H);
      c.globalAlpha = 1;
    }
  }
}
