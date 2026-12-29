import { SKINS } from './config.js';

const TAU = Math.PI * 2;
const DESIGN_WIDTH = 390;
const BODY = new Path2D('M -117 24 C -125 3 -120 -27 -101 -49 C -78 -77 -39 -91 9 -86 C 46 -84 77 -73 94 -54 C 106 -44 108 -30 101 -18 C 115 -14 123 -8 122 3 C 119 15 103 26 91 36 C 71 58 40 71 -3 73 C -52 75 -103 62 -117 39 C -120 34 -120 29 -117 24 Z');
const SLIT = new Path2D('M -119 24 C -89 17 -84 38 -52 41 C -5 48 65 34 101 7 C 74 43 24 57 -38 57 C -79 56 -86 36 -116 34 Z');
const TAIL = new Path2D('M 50 -52 C 87 -70 115 -58 112 -41 C 110 -31 94 -25 75 -26 C 88 -34 94 -41 88 -45 C 79 -51 65 -45 53 -40 Z');

function ellipse(ctx, x, y, rx, ry) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
}

function strokePath(ctx, data, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(new Path2D(data));
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.photo = new Image();
    this.photo.src = './assets/bg.jpg';
    this.layers = document.createElement('canvas');
    this.rings = [];
    this.sparks = [];
    this.labels = [];
    this.hit = 10;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.stars = Array.from({ length: 34 }, (_, i) => ({
      x: (i * 151.73 + 43) % 356 + 17,
      y: ((i * 0.618) % 1) * 0.71 + 0.13,
      phase: i * 2.37,
    }));
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.scale = this.canvas.width / DESIGN_WIDTH;
    this.height = this.canvas.height / this.scale;
    this.layers.width = this.canvas.width;
    this.layers.height = this.canvas.height;
    this.backdropSkin = null;
  }

  clear() {
    this.rings.length = 0;
    this.sparks.length = 0;
    this.labels.length = 0;
    this.hit = 10;
  }

  strike(event, prefs) {
    this.hit = 0;
    this.rings.push({ age: 0, light: SKINS[prefs.skin].light });
    if (this.rings.length > 6) this.rings.shift();
    const x = event.score % 2 ? 128 : 262;
    this.labels = this.labels.filter((label) => label.x !== x);
    this.labels.push({ age: 0, text: (prefs.popup ? prefs.popup + ' ' : '') + '+1', combo: event.combo, x });
    if (this.reduced.matches) return;
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * TAU + Math.random() * 0.32;
      const speed = 50 + Math.random() * 126;
      this.sparks.push({ age: 0, life: 0.38 + Math.random() * 0.47,
        x: 70 * Math.cos(angle), y: 34 * Math.sin(angle),
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 22, size: 1 + Math.random() * 2 });
    }
    if (this.sparks.length > 128) this.sparks.splice(0, this.sparks.length - 128);
  }

  backdrop(palette) {
    const ctx = this.layers.getContext('2d');
    const h = this.height;
    const photoReady = this.photo.complete && this.photo.naturalWidth > 0;
    if (this.backdropSkin === palette && this.photoReady === photoReady) return;
    this.backdropSkin = palette;
    this.photoReady = photoReady;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    const ink = ctx.createLinearGradient(0, 0, 0, h);
    ink.addColorStop(0, '#0b1118');
    ink.addColorStop(0.51, '#101f22');
    ink.addColorStop(1, '#080d14');
    ctx.fillStyle = ink;
    ctx.fillRect(0, 0, 390, h);
    if (photoReady) {
      const ratio = Math.max(390 / this.photo.naturalWidth, h / this.photo.naturalHeight);
      const w = this.photo.naturalWidth * ratio;
      const height = this.photo.naturalHeight * ratio;
      ctx.globalAlpha = 0.42;
      ctx.drawImage(this.photo, (390 - w) / 2, (h - height) / 2, w, height);
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(195, h * 0.48, 5, 195, h * 0.48, 220);
    glow.addColorStop(0, `rgba(${palette.light}, 0.18)`);
    glow.addColorStop(1, `rgba(${palette.light}, 0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 390, h);

    const vignette = ctx.createLinearGradient(0, 0, 0, h);
    vignette.addColorStop(0, '#080d14ae');
    vignette.addColorStop(0.36, '#080d1400');
    vignette.addColorStop(0.66, '#080d1400');
    vignette.addColorStop(1, '#080d14ec');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, 390, h);
  }

  draw(time, dt, prefs) {
    if (!this.scale) return;
    const { ctx } = this;
    const palette = SKINS[prefs.skin];
    const reduced = this.reduced.matches;
    const center = this.height * 0.51;
    this.hit += dt;

    this.backdrop(palette);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.layers, 0, 0);
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.save();
    if (!reduced) {
      const kick = Math.exp(-this.hit * 17) * Math.sin(this.hit * 55);
      ctx.translate(kick * 3.5, -kick * 1.6);
    }
    this.drawOrbit(ctx, palette, center, reduced ? 0 : time);
    this.drawInstrument(ctx, palette, center, reduced ? 0 : time, reduced);
    this.drawEffects(ctx, palette, center, dt, reduced);
    ctx.restore();
  }

  drawOrbit(ctx, palette, y, time) {
    for (const star of this.stars) {
      const alpha = 0.2 + 0.16 * Math.sin(time * 1.2 + star.phase);
      ctx.fillStyle = `rgba(${palette.light}, ${alpha})`;
      const drift = 5 * Math.sin(time * 0.38 + star.phase);
      ctx.fillRect(star.x + drift, this.height * star.y, 1.25, 1.25);
    }

    ctx.save();
    ctx.translate(195, y - 8);
    for (const [radius, alpha] of [[105, 0.18], [121, 0.33], [135, 0.12]]) {
      ellipse(ctx, 0, 0, radius, radius);
      ctx.strokeStyle = `rgba(${palette.light}, ${alpha})`;
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    for (let i = 0; i < 48; i++) {
      const angle = (i / 48) * TAU;
      const inner = i % 6 ? 124 : 121;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
      ctx.lineTo(Math.cos(angle) * 129, Math.sin(angle) * 129);
      ctx.strokeStyle = `rgba(${palette.light}, ${i % 6 ? 0.24 : 0.63})`;
      ctx.stroke();
    }
    ctx.strokeStyle = palette.inlay;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.arc(0, 0, 135, -1.44, -0.94);
    ctx.moveTo(Math.cos(1.70) * 135, Math.sin(1.70) * 135);
    ctx.arc(0, 0, 135, 1.70, 2.20);
    ctx.stroke();
    for (const x of [-155, 155]) {
      ctx.strokeRect(x - 5, -4, 8, 8);
      ctx.fillStyle = palette.inlay;
      ctx.fillRect(x - 2, -1, 2, 2);
    }
    ctx.restore();

    const floor = ctx.createRadialGradient(195, y + 92, 0, 195, y + 92, 144);
    floor.addColorStop(0, `rgba(${palette.light}, 0.23)`);
    floor.addColorStop(1, `rgba(${palette.light}, 0)`);
    ctx.save();
    ctx.translate(195, y + 92);
    ctx.scale(1, 0.17);
    ctx.translate(-195, -y - 92);
    ctx.fillStyle = floor;
    ellipse(ctx, 195, y + 92, 144, 144);
    ctx.fill();
    ctx.restore();
    for (const radius of [65, 95, 126, 148]) {
      ellipse(ctx, 195, y + 94, radius, radius * 0.14);
      ctx.strokeStyle = `rgba(${palette.light}, 0.20)`;
      ctx.stroke();
    }
  }

  drawInstrument(ctx, p, y, time, reduced) {
    const recoil = reduced ? 0 : Math.exp(-this.hit * 12) * Math.sin(this.hit * 42);
    ctx.save();
    ctx.translate(195 + recoil * 3, y + Math.sin(time * 1.7) * 3 + recoil * 2);
    ctx.rotate(recoil * 0.032);

    const body = ctx.createLinearGradient(-45, -94, 32, 77);
    body.addColorStop(0, p.high);
    body.addColorStop(0.23, p.mid);
    body.addColorStop(0.62, p.low);
    body.addColorStop(0.87, p.edge);
    body.addColorStop(1, p.mid);
    ctx.shadowColor = '#000c';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 14;
    ctx.fillStyle = body;
    ctx.fill(BODY);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 2.5;
    ctx.stroke(BODY);

    ctx.save();
    ctx.clip(BODY);
    const glaze = ctx.createRadialGradient(-43, -61, 0, -43, -61, 122);
    glaze.addColorStop(0, p.glint + '75');
    glaze.addColorStop(0.46, p.high + '16');
    glaze.addColorStop(1, p.edge + '85');
    ctx.fillStyle = glaze;
    ctx.fillRect(-124, -90, 249, 166);
    for (let i = 0; i < 13; i++) {
      const offset = i * 6;
      strokePath(ctx, `M -127 ${-15 + offset} C -85 ${-105 + offset} 18 ${-100 + offset} 126 ${-40 + offset}`,
        i % 3 === 0 ? p.glint + '24' : p.edge + '35', i % 3 === 0 ? 1.2 : 0.8);
    }
    strokePath(ctx, 'M -114 14 C -108 -46 -55 -83 8 -81 C 44 -80 76 -68 92 -54', p.high, 2);
    strokePath(ctx, 'M -87 -54 C -68 -71 -44 -78 -21 -79', p.glint, 2.8);
    strokePath(ctx, 'M -108 45 C -80 75 23 82 87 41', p.high + '8a', 2.1);

    const tail = ctx.createLinearGradient(65, -60, 92, -24);
    tail.addColorStop(0, p.high);
    tail.addColorStop(1, p.low);
    ctx.fillStyle = tail;
    ctx.fill(TAIL);
    ctx.strokeStyle = p.inlay;
    ctx.lineWidth = 1.2;
    ctx.stroke(TAIL);

    ctx.save();
    ctx.translate(16, -22);
    ctx.rotate(-0.32);
    for (const scale of [1.18, 0.82, 0.48]) {
      ctx.save();
      ctx.scale(scale, scale);
      const crest = 'M -49 11 C -35 12 -32 -8 -17 -14 C -5 -20 5 -15 4 -6 C 4 1 -5 4 -8 -2 M -26 13 C -10 16 5 4 14 -7 C 25 -20 39 -17 45 -7 C 47 -2 45 4 38 7 M 5 16 C 19 15 27 8 31 1';
      strokePath(ctx, crest, p.edge, 4.2);
      ctx.translate(0, -1.35);
      strokePath(ctx, crest, p.inlay, 1.5);
      ctx.restore();
      ctx.translate(13, 11);
    }
    ctx.restore();

    const slit = ctx.createLinearGradient(0, 16, 0, 60);
    slit.addColorStop(0, '#030809');
    slit.addColorStop(1, p.edge);
    ctx.fillStyle = slit;
    ctx.fill(SLIT);
    strokePath(ctx, 'M -116 35 C -86 36 -79 57 -38 57 C 24 57 74 43 101 7', p.inlay, 1.45);
    strokePath(ctx, 'M -115 23 C -88 17 -83 37 -52 41 C -5 48 57 36 87 15', p.high + '9a', 1.35);

    ellipse(ctx, -79, -14, 15, 14);
    ctx.fillStyle = p.edge;
    ctx.fill();
    ctx.strokeStyle = p.inlay;
    ctx.lineWidth = 1.7;
    ctx.stroke();
    ellipse(ctx, -79, -15, 9, 8);
    ctx.fillStyle = p.mid;
    ctx.fill();
    ellipse(ctx, -80, -15, 5.5, 6);
    ctx.fillStyle = '#060d11';
    ctx.fill();
    ellipse(ctx, -82, -18, 2.5, 2.2);
    ctx.fillStyle = p.glint;
    ctx.fill();
    strokePath(ctx, 'M -100 -7 C -102 -28 -83 -40 -64 -31', p.high, 2.4);
    ctx.restore();

    ctx.restore();
    this.drawMallet(ctx, p, y, reduced ? 0 : Math.exp(-this.hit * 9));
  }

  drawMallet(ctx, p, y, swing) {
    ctx.save();
    ctx.translate(332, y - 103);
    ctx.rotate(-0.42 - swing * 0.65);
    ctx.lineCap = 'round';
    const handle = ctx.createLinearGradient(-34, -16, -34, -4);
    handle.addColorStop(0, '#f6d796');
    handle.addColorStop(0.35, '#a87544');
    handle.addColorStop(1, '#382321');
    strokePath(ctx, 'M -72 -8 L 17 -8', '#080b0f', 15);
    strokePath(ctx, 'M -72 -9 L 17 -9', handle, 10);
    for (let i = 0; i < 5; i++) {
      strokePath(ctx, `M ${1 + i * 3} -13 l -2 8`, '#3b2624', 1.5);
    }
    const head = ctx.createRadialGradient(-78, -18, 1, -72, -9, 23);
    head.addColorStop(0, p.glint);
    head.addColorStop(0.35, p.mid);
    head.addColorStop(1, p.edge);
    ellipse(ctx, -75, -9, 18, 20);
    ctx.fillStyle = head;
    ctx.fill();
    ctx.strokeStyle = p.inlay;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    strokePath(ctx, 'M -83 -25 C -90 -19 -91 -3 -83 7', p.high, 1.2);
    ctx.restore();
  }

  drawEffects(ctx, palette, center, dt, reduced) {
    this.rings = this.rings.filter((ring) => (ring.age += dt) < 0.64);
    this.sparks = this.sparks.filter((spark) => (spark.age += dt) < spark.life);
    this.labels = this.labels.filter((label) => (label.age += dt) < 0.95);
    ctx.save();
    for (const ring of this.rings) {
      const progress = reduced ? 0 : ring.age / 0.64;
      ellipse(ctx, 195, center + 18, 82 + progress * 80, 42 + progress * 65);
      ctx.strokeStyle = `rgba(${ring.light}, ${(1 - ring.age / 0.64) * 0.72})`;
      ctx.lineWidth = 1.8 - progress;
      ctx.stroke();
    }
    for (const spark of this.sparks) {
      ctx.globalAlpha = 1 - spark.age / spark.life;
      ctx.fillStyle = spark.size > 2.25 ? palette.inlay : palette.glint;
      const x = 195 + spark.x + spark.vx * spark.age;
      const y = center + spark.y + spark.vy * spark.age + 52 * spark.age ** 2;
      ctx.fillRect(x, y, spark.size, spark.size);
    }
    ctx.textAlign = 'center';
    ctx.shadowColor = '#04090e';
    ctx.shadowBlur = 6;
    for (const label of this.labels) {
      ctx.globalAlpha = Math.min(1, (0.95 - label.age) * 3.5);
      ctx.fillStyle = '#ffe9b3';
      ctx.font = '700 23px system-ui';
      const y = center - 78 - (reduced ? 18 : label.age * 70);
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#081015b0';
      ctx.strokeText(label.text, label.x, y, 126);
      ctx.fillText(label.text, label.x, y, 126);
      if (label.combo >= 2) {
        ctx.fillStyle = palette.glint;
        ctx.font = '600 11px system-ui';
        ctx.fillText(`COMBO ×${label.combo}`, label.x, y + 19);
      }
    }
    ctx.restore();
  }
}
