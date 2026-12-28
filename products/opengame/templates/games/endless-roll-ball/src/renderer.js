import { RULES } from './config.js';
import { clamp, roadX } from './game.js';

const TAU = Math.PI * 2;
const DEPTH = 58;
const random = n => ((Math.sin(n * 73.773 + 12.51) * 43758.5453) % 1 + 1) % 1;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.stars = Array.from({ length: 85 }, (_, i) => [random(i), random(i + 89), random(i + 178)]);
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.reset();
    this.resize();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.fall = 0;
    this.cameraX = 0;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, width);
    this.h = Math.max(1, height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  }

  point(x, z, lift = 0) {
    const q = 1 / (1 + (z - this.cameraZ) * .066);
    const unit = this.w * .255 * q;
    return {
      x: this.w / 2 + (x - this.cameraX) * unit,
      y: this.h * .285 + this.h * this.pitch * q - lift * unit,
      unit,
    };
  }

  line(points, color, width = 1) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(points[0].x, points[0].y);
    for (const p of points.slice(1)) c.lineTo(p.x, p.y);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }

  polygon(points, color) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(points[0].x, points[0].y);
    for (const p of points.slice(1)) c.lineTo(p.x, p.y);
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }

  backdrop(palette) {
    const c = this.ctx;
    const { w, h } = this;
    const fallback = c.createLinearGradient(0, 0, 0, h);
    fallback.addColorStop(0, '#061322');
    fallback.addColorStop(.52, '#142541');
    fallback.addColorStop(1, '#090d1b');
    c.fillStyle = fallback;
    c.fillRect(0, 0, w, h);
    if (this.background.naturalWidth) {
      const img = this.background;
      const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      c.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }

    const glow = c.createRadialGradient(w * .5, h * .42, 8, w * .5, h * .42, h * .57);
    glow.addColorStop(0, palette.face + 'a8');
    glow.addColorStop(.37, '#111c4766');
    glow.addColorStop(1, '#030714c4');
    c.fillStyle = glow;
    c.fillRect(0, 0, w, h);
    const time = this.reduced.matches ? 0 : this.time;
    for (const [x, y, size] of this.stars) {
      const alpha = .15 + size * .35 + Math.sin(time + y * 45) * .1;
      c.globalAlpha = alpha;
      c.fillStyle = size > .9 ? palette.edge : '#b5caff';
      c.fillRect(x * w, y * h, size * 1.7 + .35, size * 1.7 + .35);
    }
    c.globalAlpha = 1;
  }

  slab(level, start, end) {
    if (end <= start) return;
    const c = this.ctx;
    const { width, palette } = level;
    const left = [], right = [], underside = [];
    const steps = Math.ceil((end - start) / .7);
    for (let i = 0; i <= steps; i++) {
      const z = start + (end - start) * i / steps;
      const x = roadX(level, z);
      left.push(this.point(x - width, z));
      right.push(this.point(x + width, z));
      underside.push(this.point(x + width, z, -.19));
    }
    const floor = c.createLinearGradient(0, left.at(-1).y, 0, Math.max(left[0].y, left.at(-1).y + 1));
    floor.addColorStop(0, '#111d35');
    floor.addColorStop(.64, palette.face);
    floor.addColorStop(1, '#102433');
    this.polygon([...right, ...underside.reverse()], '#0a1022');
    this.polygon([...left, ...right.slice().reverse()], floor);
    const far = right.at(-1);
    this.line([left.at(-1), far], palette.edge + '32');

    for (let z = Math.ceil(start / 2.6) * 2.6; z < end; z += 2.6) {
      const x = roadX(level, z);
      const rail = this.point(x + width, z);
      this.line([this.point(x - width, z), rail], palette.edge + '3d', Math.max(.5, rail.unit * .012));
      this.line([this.point(x - width * .29, z), this.point(x, Math.min(z + .5, end)), this.point(x + width * .29, z)], palette.core + '39');
    }

    c.shadowColor = palette.edge;
    c.shadowBlur = 10;
    this.line(left, palette.edge + 'bb', 1.6);
    this.line(right, palette.edge + 'bb', 1.6);
    c.shadowBlur = 0;
    this.line([left[0], right[0]], palette.core + '8a', 1.4);
  }

  road(game) {
    const level = game.level;
    const front = this.cameraZ - 6;
    let edge = Math.min(level.finish + 3, this.cameraZ + DEPTH);
    for (let i = level.features.length - 1; i >= 0; i--) {
      const feature = level.features[i];
      if (feature.kind !== 'jump' || feature.z >= edge || feature.end <= front) continue;
      this.slab(level, Math.max(feature.end, front), edge);
      edge = feature.z;
    }
    this.slab(level, front, edge);
  }

  finishLine(level) {
    const z = level.finish;
    const x = roadX(level, z);
    const tile = level.width / 3;
    for (let row = 0; row < 2; row++) {
      const near = z - .55 + row * .55;
      for (let col = 0; col < 6; col++) {
        const left = x - level.width + col * tile;
        const right = left + tile;
        this.polygon([
          this.point(left, near), this.point(right, near),
          this.point(right, near + .55), this.point(left, near + .55),
        ], (row + col) % 2 ? '#0c172a' : level.palette.core);
      }
    }
    this.gate(level, z, x, level.palette.core, true, 'finish');
  }

  gate(level, z, x, color, lit, kind, direction = 0) {
    const p = this.point(x, z);
    const size = p.unit;
    const extent = level.width + .10;
    const left = this.point(x - extent, z);
    const right = this.point(x + extent, z);
    const c = this.ctx;
    c.save();
    c.globalAlpha = lit ? 1 : .53;
    c.shadowColor = color;
    c.shadowBlur = lit ? 17 : 4;
    this.line([left, right], color, Math.max(1, size * .035));
    for (const [pylon, sign] of [[left, -1], [right, 1]]) {
      const tip = { x: pylon.x + sign * size * .12, y: pylon.y - size * (kind === 'finish' ? 1.4 : .6) };
      this.line([pylon, tip], color, Math.max(1, size * .035));
      this.line([tip, { x: tip.x - sign * size * .19, y: tip.y }], color, Math.max(1, size * .033));
    }
    const half = size * .13;
    const center = { x: p.x, y: p.y - size * (kind === 'finish' ? 1.4 : .62) };
    if (kind === 'finish') {
      this.line([{ x: left.x, y: center.y }, { x: right.x, y: center.y }], color, Math.max(1, size * .033));
    } else if (kind === 'jump') {
      this.line([{ x: center.x - half, y: center.y + half / 2 }, { x: center.x, y: center.y - half }, { x: center.x + half, y: center.y + half / 2 }], color, Math.max(1, size * .03));
    } else {
      this.line([{ x: center.x - half * direction, y: center.y - half }, { x: center.x + half * direction, y: center.y }, { x: center.x - half * direction, y: center.y + half }], color, Math.max(1, size * .03));
    }
    c.restore();
  }

  orb(x, z, height, palette, title) {
    const c = this.ctx;
    const ground = this.point(x, z);
    const ball = this.point(x, z, height);
    const radius = ball.unit * (title ? .39 : .235);
    const y = ball.y - radius * .88;
    if (height >= -.1) {
      c.fillStyle = '#050917aa';
      c.beginPath();
      c.ellipse(ground.x, ground.y + 2, radius * (.95 + height * .24), radius * .25, 0, 0, TAU);
      c.fill();
    }

    const iris = c.createRadialGradient(ball.x - radius * .37, y - radius * .44, radius * .04, ball.x, y, radius);
    iris.addColorStop(0, '#ffffff');
    iris.addColorStop(.23, palette.core);
    iris.addColorStop(.53, palette.edge);
    iris.addColorStop(.83, palette.face);
    iris.addColorStop(1, '#10203b');
    c.save();
    c.shadowColor = palette.edge;
    c.shadowBlur = radius * .89;
    c.beginPath();
    c.arc(ball.x, y, radius, 0, TAU);
    c.fillStyle = iris;
    c.fill();
    c.shadowBlur = 0;
    c.strokeStyle = palette.core + 'be';
    c.lineWidth = 1.2;
    c.stroke();
    c.clip();
    c.strokeStyle = palette.core + 'a6';
    c.lineWidth = Math.max(.8, radius * .046);
    c.beginPath();
    c.ellipse(ball.x, y, radius * .98, radius * (.13 + .53 * Math.abs(Math.cos(z * 1.45))), -.51, 0, TAU);
    c.stroke();
    c.strokeStyle = '#ffffffad';
    c.beginPath();
    c.arc(ball.x, y, radius * .76, 3.8, 4.78);
    c.stroke();
    c.restore();
  }

  event(event, palette) {
    const { type, x, z, height } = event;
    if (type === 'armed') return;
    const color = type === 'fall' ? '#ff8290' : type === 'jump' ? palette.gap : palette.edge;
    const count = this.reduced.matches ? 5 : type === 'finish' || type === 'fall' ? 34 : 15;
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x, z, y: .28 + height, color, vx: (Math.random() - .5) * 4.7,
        vz: (Math.random() - .65) * 5, vy: .6 + Math.random() * 3.2,
        life: .35 + Math.random() * .55,
      });
    }
    if (type === 'clear') {
      const label = event.perfect ? 'PERFECT' : 'CLEAN';
      this.popups.push({ x, z, life: .8, color, text: `${label} +${event.points} · ×${event.combo}` });
    }
    if (!this.reduced.matches) this.shake = type === 'fall' ? 9 : type === 'finish' ? 6 : 2.7;
  }

  effects(dt) {
    const c = this.ctx;
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += p.vy * dt;
      p.vy -= 6 * dt;
      p.life -= dt;
      if (p.life <= 0 || p.z < this.cameraZ - 7) continue;
      const pos = this.point(p.x, p.z, p.y);
      const r = Math.max(1, pos.unit * .022);
      c.fillStyle = p.color;
      c.globalAlpha = clamp(p.life * 2, 0, 1);
      c.fillRect(pos.x - r, pos.y - r, r * 2, r * 2);
    }
    c.textAlign = 'center';
    c.font = '800 12px system-ui';
    for (const p of this.popups) {
      p.life -= dt;
      if (p.life <= 0 || p.z < this.cameraZ - 7) continue;
      const pos = this.point(p.x, p.z, 1 + (1 - p.life) * .68);
      c.globalAlpha = clamp(p.life * 2.4, 0, 1);
      c.fillStyle = p.color;
      c.strokeStyle = '#070c18';
      c.lineWidth = 3;
      c.strokeText(p.text, pos.x, pos.y);
      c.fillText(p.text, pos.x, pos.y);
    }
    c.globalAlpha = 1;
    this.particles = this.particles.filter(p => p.life > 0);
    this.popups = this.popups.filter(p => p.life > 0);
  }

  draw(game, dt, time) {
    const c = this.ctx;
    const { level, phase } = game;
    const preview = phase === 'title';
    const move = phase === 'paused' || this.reduced.matches ? 0 : dt;
    this.time = time;
    this.pitch = preview ? .31 : .465;
    this.cameraZ = preview ? 6.8 + (this.reduced.matches ? 0 : Math.sin(time * 1.34) * 2.2) : game.z;
    const x = preview ? roadX(level, this.cameraZ) : game.x;
    this.cameraX += (x * .82 - this.cameraX) * Math.min(1, dt * 8);
    this.shake = Math.max(0, this.shake - move * 25);
    if (phase === 'gameover') this.fall += dt;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.backdrop(level.palette);
    c.save();
    c.translate(Math.sin(time * 115) * this.shake, Math.cos(time * 135) * this.shake * .5);
    this.road(game);
    if (level.finish - this.cameraZ < DEPTH) this.finishLine(level);
    for (let i = level.features.length - 1; i >= 0; i--) {
      const f = level.features[i];
      const distance = f.z - this.cameraZ;
      if (distance < -3 || distance > DEPTH) continue;
      const lit = i === game.featureIndex && distance <= game.tapRange;
      const color = game.armed && lit ? level.palette.core : f.kind === 'jump' ? level.palette.gap : level.palette.edge;
      this.gate(level, f.z, f.from, color, lit, f.kind, Math.sign(f.to - f.from));
    }
    if (preview || (phase === 'playing' && !this.reduced.matches)) {
      const travel = preview ? time * 2 : game.z;
      for (let i = 4; i > 0; i--) {
        const z = this.cameraZ - i * .36;
        const trace = this.point(roadX(level, z), z, (preview ? .48 : .28) + game.height);
        c.fillStyle = level.palette.edge;
        c.globalAlpha = (.23 - i * .034) * (.8 + .2 * Math.sin(travel * 9 - i));
        c.beginPath();
        c.arc(trace.x, trace.y, trace.unit * (.096 - i * .012), 0, TAU);
        c.fill();
      }
      c.globalAlpha = 1;
    }
    if (this.fall < .38) {
      const height = preview ? Math.sin(time * 2.2) * (this.reduced.matches ? 0 : .07) : game.height - this.fall * this.fall * 10;
      this.orb(x, this.cameraZ + this.fall * level.speed * .8, height, level.palette, preview);
    }
    this.effects(phase === 'paused' ? 0 : dt);
    c.restore();
  }
}
