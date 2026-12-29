import { HEIGHT, MATERIALS, SHOWCASE, WIDTH } from './config.js';
import { covers } from './game.js';

const INK = '#14232a';
const ACCENT = '#e9fa83';
const PALE = '#f1f7da';
const TAU = Math.PI * 2;

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function round(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
}

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
}

function hex(ctx, radius, angle = 0) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = angle + i * TAU / 6;
    ctx.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
  }
  ctx.closePath();
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.reducedMotion = reducedMotion;
    this.art = new Map();
    this.backgrounds = new Map();
    this.backdrop = new Image();
    this.backdrop.addEventListener('load', () => this.backgrounds.clear());
    this.backdrop.src = './assets/bg.jpg';
    this.preview = SHOWCASE.sockets.map((socket) => ({
      ...socket,
      surface: SHOWCASE.plates.findLast((plate) => covers(plate, socket)),
    }));
    this.tone = 0;
    this.reset();
  }

  reset() {
    this.drops = new Map();
    this.particles = [];
    this.popups = [];
    this.transfer = null;
    this.pulse = null;
    this.shake = 0;
  }

  resize(width, height) {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * density);
    this.canvas.height = Math.round(height * density);
    this.backgrounds.clear();
  }

  events(events) {
    for (const event of events) {
      const { type, socket, plate } = event;
      if (type === 'undo') this.reset();
      if (type === 'blocked') this.pulse = { ...socket, t: 0 };
      if (type === 'seat') {
        this.transfer = { from: event.source, to: socket, time: 0 };
        this.burst(socket.x, socket.y, '#edcb76', 9);
      }
      if (type === 'drop') {
        const spin = (plate.id % 2 ? -1 : 1) * (1.15 + plate.id * 0.09);
        this.drops.set(plate.id, { t: 0, spin });
        this.burst(plate.x, plate.y, MATERIALS[plate.material].face[0], 22);
        this.popups.push({ x: plate.x, y: plate.y - 22, t: 0, ...event });
        this.shake = this.reducedMotion ? 0 : 5.5;
      }
    }
  }

  burst(x, y, color, count) {
    if (this.reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 36 + Math.random() * 155;
      this.particles.push({
        x, y, color, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 39,
        t: 0, life: 0.29 + Math.random() * 0.42, size: 1 + Math.random() * 3.5,
      });
    }
  }

  frame(game, dt, focus) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    const frozen = game.phase === 'paused';
    if (!frozen) this.animate(dt);
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    this.background(title);

    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.tone * 135) * this.shake, Math.cos(this.tone * 165) * this.shake * .52);
    if (title) this.showcase();
    else {
      round(ctx, 24, 103, 342, 520, 23);
      ctx.clip();
      this.parking();
      for (const plate of game.plates) {
        if (!plate.falling) this.drawPlate(plate);
      }
      // Eyelets and fasteners sit above the topmost plate at each location.
      for (const socket of game.sockets) {
        if (!game.exposed(socket)) continue;
        this.socket(socket, Boolean(game.selected) && !game.occupied.has(socket.id));
        if (game.occupied.has(socket.id) && this.transfer?.to.id !== socket.id && game.selected !== socket.id) {
          this.bolt(socket);
        }
      }
      for (const plate of game.plates) {
        const drop = this.drops.get(plate.id);
        if (drop) this.drawPlate(plate, drop);
      }
      if (game.selected) this.held(game.sockets.find(({ id }) => id === game.selected));
      this.effects();
      if (focus && game.exposed(focus)) {
        circle(ctx, focus.x, focus.y, 23);
        ctx.lineWidth = 2;
        ctx.strokeStyle = PALE;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  animate(dt) {
    this.tone += dt;
    this.shake = Math.max(0, this.shake - dt * 25);
    for (const [id, drop] of this.drops) {
      drop.t += dt;
      if (drop.t > 1.15) this.drops.delete(id);
    }
    for (const p of this.particles) {
      p.t += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 285 * dt;
    }
    this.particles = this.particles.filter((p) => p.t < p.life);
    for (const popup of this.popups) popup.t += dt;
    this.popups = this.popups.filter((p) => p.t < 0.85);
    if (this.pulse && (this.pulse.t += dt) > .4) this.pulse = null;
    if (this.transfer && (this.transfer.time += dt) > .24) this.transfer = null;
  }

  background(title) {
    if (!this.backgrounds.has(title)) {
      const layer = document.createElement('canvas');
      layer.width = this.canvas.width;
      layer.height = this.canvas.height;
      const ctx = layer.getContext('2d');
      ctx.scale(layer.width / WIDTH, layer.height / HEIGHT);
      this.paintBackground(ctx, title);
      this.backgrounds.set(title, layer);
    }
    this.ctx.drawImage(this.backgrounds.get(title), 0, 0, WIDTH, HEIGHT);
  }

  paintBackground(ctx, title) {
    ctx.fillStyle = '#121d23';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const top = title ? 82 : 103;
    const height = title ? 370 : 520;
    ctx.save();
    round(ctx, 22, top - 2, 346, height + 4, 25);
    ctx.fillStyle = '#10191f';
    ctx.shadowColor = '#080e13';
    ctx.shadowBlur = 24;
    ctx.fill();
    ctx.shadowBlur = 0;
    round(ctx, 24, top, 342, height, 23);
    ctx.clip();
    ctx.fillStyle = gradient(ctx, 56, top, 342, top + height, [
      [0, '#9b6b49'], [.36, '#5d4237'], [1, '#2d2829'],
    ]);
    ctx.fillRect(0, top, WIDTH, height);
    const img = this.backdrop;
    if (img.naturalWidth) {
      const scale = Math.max(344 / img.naturalWidth, height / img.naturalHeight) * 1.16;
      const width = img.naturalWidth * scale;
      const tall = img.naturalHeight * scale;
      ctx.drawImage(img, (WIDTH - width) / 2, top + (height - tall) / 2, width, tall);
    }
    ctx.fillStyle = gradient(ctx, 50, top, 315, top + height, [
      [0, '#3c242355'], [.42, '#69432379'], [1, '#202126c9'],
    ]);
    ctx.fillRect(0, top, WIDTH, height);
    ctx.fillStyle = '#2b201633';
    for (let y = top + 14; y < top + height; y += 16) {
      for (let x = 35; x < 364; x += 16) {
        circle(ctx, x, y, .8);
        ctx.fill();
      }
    }
    const vignette = ctx.createRadialGradient(185, top + height * .39, 60, 195, top + height * .47, height * .64);
    vignette.addColorStop(0, '#110e0b00');
    vignette.addColorStop(1, '#110e0b9e');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, top, WIDTH, height);
    ctx.restore();
    round(ctx, 24.5, top + .5, 341, height - 1, 23);
    ctx.strokeStyle = '#f6dab466';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (!title) {
      ctx.fillStyle = '#f1d5b57a';
      ctx.fillRect(47, 587, 296, 1);
      ctx.fillStyle = '#ffdfb960';
      for (let i = 0; i <= 24; i++) ctx.fillRect(51 + i * 12, 588, 1, i % 4 ? 4 : 8);
    }
  }

  parking() {
    const ctx = this.ctx;
    round(ctx, 75, 120, 240, 55, 14);
    ctx.fillStyle = gradient(ctx, 0, 120, 0, 175, [[0, '#4b4240'], [1, '#28272b']]);
    ctx.fill();
    ctx.strokeStyle = '#d4b29490';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#292323';
    for (const x of [84, 306]) {
      circle(ctx, x, 148, 2);
      ctx.fill();
    }
  }

  socket({ x, y }, open = false) {
    const ctx = this.ctx;
    if (open) {
      const wave = this.reducedMotion ? 0 : Math.sin(this.tone * 5) * 2;
      circle(ctx, x, y, 20 + wave);
      ctx.fillStyle = '#edffad45';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = ACCENT;
      ctx.stroke();
    }
    circle(ctx, x, y + 1.5, 12);
    ctx.fillStyle = '#ffe3bc6e';
    ctx.fill();
    circle(ctx, x, y, 11.5);
    ctx.fillStyle = '#392c29';
    ctx.fill();
    circle(ctx, x, y, 8.6);
    ctx.fillStyle = gradient(ctx, x, y - 9, x, y + 9, [[0, '#111a22'], [.7, '#231f25'], [1, '#594840']]);
    ctx.fill();
    ctx.strokeStyle = '#78675a';
    ctx.lineWidth = .7;
    ctx.stroke();
  }

  bolt({ x, y, id }, angle = 0, size = 1) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle + ((id?.charCodeAt(0) ?? 67) % 5 - 2) * .25);
    ctx.scale(size, size);
    ctx.shadowColor = '#130d0cb8';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 3;
    hex(ctx, 15, Math.PI / 6);
    ctx.fillStyle = '#644327';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.translate(0, -2);
    hex(ctx, 14.5, Math.PI / 6);
    ctx.fillStyle = gradient(ctx, -6, -13, 5, 13, [[0, '#fff6c6'], [.36, '#eec278'], [.72, '#a66a32'], [1, '#f2bf6d']]);
    ctx.fill();
    ctx.strokeStyle = '#fff3bcb0';
    ctx.lineWidth = .8;
    ctx.stroke();
    circle(ctx, 0, 0, 8.6);
    ctx.fillStyle = gradient(ctx, 0, -9, 0, 9, [[0, '#b57e40'], [.37, '#fbe0a2'], [1, '#cf9953']]);
    ctx.fill();
    round(ctx, -6.6, -1.6, 13.2, 3.2, 1.3);
    ctx.fillStyle = '#513728';
    ctx.fill();
    round(ctx, -1.6, -6.6, 3.2, 13.2, 1.3);
    ctx.fill();
    ctx.restore();
  }

  plateArt(plate) {
    const material = MATERIALS[plate.material];
    const key = plate.material + plate.length;
    if (this.art.has(key)) return this.art.get(key);
    const radius = plate.radius;
    const padding = 12;
    const height = (radius + padding) * 2 + 6;
    const width = Math.ceil(plate.length + (radius + padding) * 2);
    const sprite = document.createElement('canvas');
    sprite.width = width * 2;
    sprite.height = height * 2;
    const ctx = sprite.getContext('2d');
    const span = plate.length + radius * 2;
    const left = -span / 2;
    const top = -radius;
    const corners = material.wood ? 13 : radius;
    ctx.scale(2, 2);
    ctx.translate(width / 2, height / 2);
    round(ctx, left, top + 4, span, radius * 2, corners);
    ctx.fillStyle = material.edge;
    ctx.fill();
    round(ctx, left, top, span, radius * 2, corners);
    ctx.fillStyle = gradient(ctx, 0, top, 0, radius, [
      [0, material.face[0]], [.19, material.face[1]], [.69, material.face[1]], [1, material.face[2]],
    ]);
    ctx.fill();
    ctx.save();
    ctx.clip();
    for (let i = 0; i < (material.wood ? 24 : 34); i++) {
      const y = top + 2 + (i * 7.47) % (radius * 2 - 4);
      const x = left + (i * 37.3) % (span * .6);
      const length = Math.min(span * .62, 20 + (i * 23) % (span * .68));
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(x + length * .3, y + Math.sin(i) * 5, x + length * .63, y - Math.cos(i) * 3, x + length, y);
      ctx.strokeStyle = material.grain;
      ctx.globalAlpha = material.wood ? .17 + i % 4 * .06 : .12 + i % 3 * .05;
      ctx.lineWidth = i % 5 ? .66 : 1.25;
      ctx.stroke();
    }
    ctx.restore();
    round(ctx, left + 3, top + 3, span - 6, radius * 2 - 7, Math.max(4, corners - 4));
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fff7df71';
    ctx.stroke();
    const art = { sprite, width, height };
    this.art.set(key, art);
    return art;
  }

  drawPlate(plate, drop) {
    const ctx = this.ctx;
    const { sprite, width, height } = this.plateArt(plate);
    ctx.save();
    ctx.translate(plate.x, plate.y);
    if (drop) {
      const t = this.reducedMotion ? drop.t * .66 : drop.t;
      ctx.translate(drop.spin * 31 * t, 28 * t + 870 * t * t);
      ctx.rotate(drop.spin * t);
      ctx.globalAlpha = Math.min(1, Math.max(0, (1 - drop.t) * 2.8));
    }
    ctx.rotate(plate.angle);
    ctx.shadowColor = '#170e0dbf';
    ctx.shadowOffsetY = 4;
    ctx.shadowBlur = 8;
    ctx.drawImage(sprite, -width / 2, -height / 2, width, height);
    ctx.shadowColor = 'transparent';
    if (drop) {
      for (const anchor of plate.anchors) {
        const index = plate.anchors.indexOf(anchor);
        this.socket({ x: -plate.length / 2 + plate.length * index / (plate.anchors.length - 1), y: 0 });
      }
    }
    ctx.restore();
  }

  showcase() {
    const ctx = this.ctx;
    ctx.save();
    const breathe = this.reducedMotion ? 0 : Math.sin(this.tone * 2) * 3;
    ctx.translate(194, 252 + breathe);
    ctx.rotate(-.14);
    ctx.scale(.88, .88);
    ctx.translate(-195, -330);
    SHOWCASE.plates.forEach((plate) => this.drawPlate(plate));
    for (const socket of this.preview) {
      if (!socket.surface?.anchors.includes(socket.id)) continue;
      this.socket(socket);
      this.bolt(socket, 0, 1.07);
    }
    ctx.restore();
    const beam = gradient(ctx, 0, 88, 390, 435, [[0, '#fff3d33d'], [.45, '#fff3d300'], [1, '#fff3d300']]);
    round(ctx, 25, 83, 340, 368, 23);
    ctx.fillStyle = beam;
    ctx.fill();
  }

  held(socket) {
    const ctx = this.ctx;
    const lift = this.reducedMotion ? 5 : 8 + Math.sin(this.tone * 7) * 2;
    circle(ctx, socket.x, socket.y, 19);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = ACCENT;
    ctx.stroke();
    this.bolt({ ...socket, y: socket.y - lift }, .36, 1.2);
  }

  effects() {
    const ctx = this.ctx;
    if (this.transfer) {
      const { from, to, time } = this.transfer;
      const progress = Math.min(time / .19, 1);
      const t = this.reducedMotion ? 1 : 1 - (1 - progress) ** 2;
      this.bolt({
        id: to.id, x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t - Math.sin(t * Math.PI) * 23,
      }, t * TAU);
    }
    if (this.pulse) {
      const { x, y, t } = this.pulse;
      circle(ctx, x, y, 15 + 32 * t);
      ctx.globalAlpha = 1 - t / .4;
      ctx.strokeStyle = '#ff8d68';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = 1 - p.t / p.life;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size * .64);
    }
    for (const { x, y, t, points, combo } of this.popups) {
      ctx.globalAlpha = Math.min(1, (0.85 - t) * 4);
      ctx.textAlign = 'center';
      ctx.font = '850 23px system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      ctx.fillStyle = PALE;
      const message = combo > 1 ? '+' + points + ' · ×' + combo : '+' + points;
      ctx.strokeText(message, x, y - t * 50);
      ctx.fillText(message, x, y - t * 50);
    }
    ctx.globalAlpha = 1;
  }
}
