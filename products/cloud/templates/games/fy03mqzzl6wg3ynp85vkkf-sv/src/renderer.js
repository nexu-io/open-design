import { COLORS, RADII, STEPS, TAU } from './config.js';
import { angleAt, cellId } from './game.js';

const circle = (ctx, x, y, radius) => {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
};
const motion = matchMedia('(prefers-reduced-motion: reduce)');

export class Radar {
  layer = document.createElement('canvas');
  flashes = new Map();
  particles = [];
  popups = [];
  shake = 0;

  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (this.width === width && this.height === height && this.ratio === ratio) return;
    this.width = width;
    this.height = height;
    this.ratio = ratio;
    this.x = width / 2;
    this.y = height / 2;
    this.radius = Math.max(1, Math.min((width - 43) / 2, (height - 61) / 2));
    this.canvas.width = this.layer.width = Math.round(width * ratio);
    this.canvas.height = this.layer.height = Math.round(height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.drawDial();
  }

  point(ring, step) {
    const angle = angleAt(step);
    const r = this.radius * RADII[ring];
    return [this.x + r * Math.cos(angle), this.y + r * Math.sin(angle)];
  }

  normalized(x, y, box = this.canvas.getBoundingClientRect()) {
    return [(x - box.left - this.x) / this.radius, (y - box.top - this.y) / this.radius];
  }

  drawDial() {
    const ctx = this.layer.getContext('2d');
    const { width, height, radius: r, x, y, ratio } = this;
    ctx.scale(ratio, ratio);
    ctx.globalAlpha = 0.65;
    ctx.strokeStyle = '#17334e';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let gx = x % 16; gx < width; gx += 16) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
    }
    for (let gy = y % 16; gy < height; gy += 16) {
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;

    const glass = ctx.createRadialGradient(x - r * .24, y - r * .46, 0, x, y, r * 1.12);
    glass.addColorStop(0, '#183853');
    glass.addColorStop(.64, '#0b2036');
    glass.addColorStop(1, '#081423');
    circle(ctx, x, y, r);
    ctx.fillStyle = glass;
    ctx.shadowColor = '#000a';
    ctx.shadowBlur = 21;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#426781';
    ctx.stroke();
    ctx.strokeStyle = '#284968';
    circle(ctx, x, y, r - Math.min(r / 2, 3));
    ctx.stroke();
    for (const track of RADII) {
      ctx.strokeStyle = '#294b64';
      circle(ctx, x, y, r * track);
      ctx.stroke();
    }
    ctx.beginPath();
    for (let step = 0; step < STEPS; step++) {
      const a = angleAt(step);
      ctx.moveTo(x + Math.cos(a) * r * .16, y + Math.sin(a) * r * .16);
      ctx.lineTo(x + Math.cos(a) * r * .97, y + Math.sin(a) * r * .97);
    }
    ctx.strokeStyle = '#23435b';
    ctx.stroke();

    for (let tick = 0; tick < 64; tick++) {
      const a = tick * TAU / 64 - Math.PI / 2;
      const major = tick % 4 === 0;
      const inner = r * (major ? .965 : .985);
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner);
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
      ctx.strokeStyle = major ? '#80bad5' : '#456783';
      ctx.stroke();
    }

    ctx.fillStyle = '#547b95';
    for (let step = 0; step < STEPS; step++) {
      for (let ring = 0; ring < RADII.length; ring++) {
        circle(ctx, ...this.point(ring, step), 1.25);
        ctx.fill();
      }
    }
    ctx.font = '700 8px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#96b5cc';
    ['00', '04', '08', '12'].forEach((text, index) => {
      const a = angleAt(index * 4);
      ctx.fillText(text, x + Math.cos(a) * (r + 10), y + Math.sin(a) * (r + 10));
    });
    circle(ctx, x, y, Math.min(r / 2, 13));
    ctx.fillStyle = '#081826';
    ctx.fill();
    ctx.strokeStyle = '#50849e';
    ctx.stroke();
  }

  reset() {
    this.flashes.clear();
    this.particles.length = this.popups.length = this.shake = 0;
  }

  flash({ ring, step, points = 0, combo = 0 }, edit = false, demo = false) {
    this.flashes.set(cellId(ring, step), edit ? 0.38 : 0.56);
    if (demo || motion.matches) return;
    for (let i = 0; i < (points ? 12 : 5); i++) {
      const angle = Math.random() * TAU;
      const speed = 14 + Math.random() * 62;
      this.particles.push({
        ring, step, x: 0, y: 0, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: .22 + Math.random() * .28,
      });
    }
    if (points) {
      this.popups.push({ ring, step, text: combo > 1 ? `+${points} · ×${combo}` : '+' + points, life: .8 });
      this.shake = Math.min(3, 1 + points / 460);
    }
  }

  draw(orbit, dt, selection) {
    if (!this.width) return;
    const { ctx, layer, width, height, x, y, radius: r } = this;
    const angle = angleAt(orbit.cursor);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(layer, 0, 0, width, height);
    ctx.save();
    if (this.shake > 0) {
      if (!motion.matches) ctx.translate((Math.random() - .5) * this.shake, (Math.random() - .5) * this.shake);
      this.shake = Math.max(0, this.shake - dt * 15);
    }
    ctx.save();
    circle(ctx, x, y, r);
    ctx.clip();
    const tail = 29;
    for (let i = 0; i < tail; i++) {
      const edge = angle - i * .023;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, r, edge - .024, edge);
      ctx.closePath();
      ctx.fillStyle = 'rgba(59,221,255,' + (.22 * (1 - i / tail) ** 1.65) + ')';
      ctx.fill();
    }
    const beam = ctx.createLinearGradient(x, y, x + Math.cos(angle) * r, y + Math.sin(angle) * r);
    beam.addColorStop(0, '#126087');
    beam.addColorStop(.45, '#68e9ff');
    beam.addColorStop(1, '#d0fdff');
    ctx.strokeStyle = beam;
    ctx.lineWidth = 1.7;
    ctx.shadowBlur = 12;
    ctx.shadowColor = '#37e5ff';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
    ctx.stroke();
    ctx.restore();

    if (orbit.phase !== 'ready') {
      for (const [ring, step] of orbit.targets) {
        const id = cellId(ring, step);
        const [px, py] = this.point(ring, step);
        ctx.strokeStyle = orbit.matched.has(id) ? '#cafffb' : '#e5b6ff';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(px - 5.5, py - 5.5, 11, 11);
      }
    }
    if (selection) {
      circle(ctx, ...this.point(selection.ring, selection.step), 10);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    for (const [id, { ring, step }] of orbit.nodes) {
      const [px, py] = this.point(ring, step);
      const pulse = (this.flashes.get(id) || 0) / .56;
      const size = 3.8 + (motion.matches ? 0 : pulse * 1.8);
      const color = COLORS[ring];
      const pearl = ctx.createRadialGradient(px - 1, py - 1.5, 0, px, py, size);
      pearl.addColorStop(0, '#ffffff');
      pearl.addColorStop(.55, color);
      pearl.addColorStop(1, '#234668');
      circle(ctx, px, py, size);
      ctx.fillStyle = pearl;
      ctx.shadowColor = color;
      ctx.shadowBlur = 7 + pulse * 12;
      ctx.fill();
      ctx.shadowBlur = 0;
    }
    for (const [id, life] of this.flashes) {
      const ring = id % RADII.length;
      const [px, py] = this.point(ring, Math.floor(id / RADII.length));
      circle(ctx, px, py, 6 + (motion.matches ? 0 : (1 - life / .56) * 13));
      ctx.globalAlpha = life;
      ctx.strokeStyle = COLORS[ring];
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (life > dt) this.flashes.set(id, life - dt);
      else this.flashes.delete(id);
    }
    this.drawEffects(dt);
    circle(ctx, x, y, 3.2);
    ctx.fillStyle = '#c0faff';
    ctx.fill();
    ctx.restore();
  }

  drawEffects(dt) {
    const { ctx } = this;
    this.particles = this.particles.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      const [px, py] = this.point(p.ring, p.step);
      p.x += dt * p.vx;
      p.y += dt * p.vy;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.fillStyle = COLORS[p.ring];
      ctx.fillRect(px + p.x, py + p.y, 1.7, 1.7);
      return true;
    });
    this.popups = this.popups.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      const [px, py] = this.point(p.ring, p.step);
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.fillStyle = '#e7fcff';
      ctx.font = '800 11px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText(p.text, px, py - 10 - (1 - p.life) * 32);
      return true;
    });
    ctx.globalAlpha = 1;
  }
}
