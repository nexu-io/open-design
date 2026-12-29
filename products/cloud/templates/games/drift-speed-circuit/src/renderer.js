import { APEX, PALETTE as colors, RULES } from './config.js';
import { clamp, roadAt } from './game.js';

const CAR_DEPTH = 25;
const hash = n => {
  const value = Math.sin(n * 127.1 + 19.7) * 43758.5453;
  return value - Math.floor(value);
};

function polygon(ctx, color, ...points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fill();
}

function rect(ctx, color, x, y, w, h) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function oval(ctx, color, x, y, rx, ry) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawCar(ctx, x, y, size, yaw, turbo, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  oval(ctx, '#100d20a8', 0, 17, 48, 12);
  ctx.rotate(yaw);
  if (turbo) {
    for (const side of [-1, 1]) {
      const tail = side * 27;
      const length = 28 + Math.sin(time * 49 + side) * 10;
      polygon(ctx, '#55f5d180', tail - 6, 19, tail + 6, 19, tail, 19 + length);
      polygon(ctx, '#e0fff2', tail - 2, 19, tail + 2, 19, tail, 15 + length * .68);
    }
  }
  for (const side of [-1, 1]) {
    rect(ctx, '#101120', side * 37 - 5, 1, 10, 21);
    rect(ctx, '#2d243a', side * 37 - 4, 13, 8, 5);
  }
  const body = ctx.createLinearGradient(0, -27, 0, 23);
  colors.paint.forEach((color, i) => body.addColorStop(i / (colors.paint.length - 1), color));
  polygon(ctx, '#392039', -43, 15, -41, -4, -33, -16, -22, -27, 22, -27, 33, -16, 41, -4, 43, 15, 33, 21, -33, 21);
  polygon(ctx, body, -42, 8, -39, -4, -32, -15, -22, -26, 22, -26, 32, -15, 39, -4, 42, 8, 35, 17, -35, 17);
  const glass = ctx.createLinearGradient(0, -22, 0, -5);
  glass.addColorStop(0, '#322943');
  glass.addColorStop(.55, '#6d5576');
  glass.addColorStop(1, '#252339');
  polygon(ctx, glass, -20, -23, 20, -23, 28, -9, 20, -6, -20, -6, -28, -9);
  polygon(ctx, '#f4ced970', -19, -22, 6, -22, -12, -8, -22, -9);
  polygon(ctx, '#ffa080', -41, 0, -32, -5, 32, -5, 41, 0, 36, 5, -36, 5);
  polygon(ctx, '#321f36', -42, 6, -27, 8, 27, 8, 42, 6, 40, 14, 29, 17, -29, 17, -40, 14);
  for (const side of [-1, 1]) {
    ctx.shadowColor = '#ff545d';
    ctx.shadowBlur = 10 * size;
    rect(ctx, '#ff5866', side * 29 - 8, 8, 16, 4);
    ctx.shadowBlur = 0;
    rect(ctx, '#ffd5ba', side * 29 - 6, 8, 12, 1);
    rect(ctx, '#a48991', side * 28 - 3, 16, 6, 3);
  }
  rect(ctx, '#fff1d3', -7, 10, 14, 4);
  rect(ctx, '#532d45', -5, 11, 10, 1);
  rect(ctx, '#471f39', -34, -9, 3, 7);
  rect(ctx, '#471f39', 31, -9, 3, 7);
  polygon(ctx, '#632d49', -41, -10, 41, -10, 38, -6, -38, -6);
  rect(ctx, '#ffb199', -40, -11, 80, 1.5);
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.clock = 0;
    this.trail = 0;
    this.resize();
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    this.w = w;
    this.h = h;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(w * this.dpr));
    this.canvas.height = Math.max(1, Math.round(h * this.dpr));
  }

  clear() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  point(level, z, depth, base) {
    const scale = 60 / (60 + depth);
    const shift = (roadAt(level, z + depth - CAR_DEPTH) - base) * this.w * .0035;
    return {
      x: this.w * .5 + shift * scale,
      y: this.h * (.362 + .671 * scale),
      half: this.w * .59 * scale,
      scale,
    };
  }

  backdrop(z, title) {
    const { ctx, w, h, background } = this;
    const sky = ctx.createLinearGradient(0, 0, 0, h * .6);
    sky.addColorStop(0, colors.skyTop);
    sky.addColorStop(1, colors.skyBottom);
    rect(ctx, sky, 0, 0, w, h);
    if (background.naturalWidth) {
      const height = h * .49;
      const scale = Math.max(w / background.naturalWidth, height / background.naturalHeight);
      const bw = background.naturalWidth * scale;
      const bh = background.naturalHeight * scale;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, height);
      ctx.clip();
      ctx.drawImage(background, (w - bw) / 2 + Math.sin(z * .003) * Math.min(17, (bw - w) / 2), height - bh, bw, bh);
      ctx.restore();
    }
    const tone = ctx.createLinearGradient(0, 0, 0, h * .50);
    tone.addColorStop(0, '#15152eaa');
    tone.addColorStop(.68, title ? '#22162a6b' : '#29234332');
    tone.addColorStop(1, '#41234325');
    rect(ctx, tone, 0, 0, w, h * .50);
    const offset = Math.sin(z * .003) * .12;
    for (const [layer, fill] of [[0, colors.mountainFar], [1, colors.mountainNear]]) {
      const ridge = [-w, h];
      for (let i = -3; i < 20; i += 1) {
        const ridgeX = (i / 13 + offset * (layer + 1)) * w;
        const ridgeY = h * (.365 + layer * .035 - hash(i + layer * 24) * (.086 - layer * .018));
        ridge.push(ridgeX, ridgeY);
      }
      polygon(ctx, fill, ...ridge, w * 2, h);
      for (let i = 4; i < ridge.length - 2; i += 4) {
        const [x, y, nextX, nextY] = ridge.slice(i, i + 4);
        polygon(ctx, layer === 0 ? '#ba84a42e' : '#ae83ab21', x, y,
          nextX, nextY, x + (nextX - x) * .22, h * (.38 + layer * .025));
      }
    }
    for (let i = 0; i < 42; i += 1) {
      const x = (hash(i + 13) + offset * .24) * w;
      const height = 3 + hash(i + 90) * 15;
      const y = h * (.368 + hash(i + 72) * .015);
      rect(ctx, '#282640', x, y - height, 2 + hash(i + 20) * 9, height);
      if (i % 3 === 0) rect(ctx, '#f8af977d', x + 1, y - height + 2, 2, 1);
    }
    const ground = ctx.createLinearGradient(0, h * .37, 0, h);
    ground.addColorStop(0, '#554361');
    ground.addColorStop(1, '#221e32');
    rect(ctx, ground, 0, h * .384, w, h * .616);
  }

  road(level, z, base) {
    const { ctx, w, h } = this;
    const first = Math.floor((z - CAR_DEPTH) / 8) * 8;
    const corner = level.corners.find(turn => z < turn.end);
    for (let trackZ = first + 760; trackZ >= first; trackZ -= 8) {
      const depth = trackZ - z + CAR_DEPTH;
      if (depth + 8 < -3) continue;
      const near = this.point(level, z, Math.max(-3, depth), base);
      const far = this.point(level, z, depth + 8, base);
      const band = ((Math.floor(trackZ / 16) % 2) + 2) % 2;
      function strip(fill, left, right) {
        polygon(ctx, fill, near.x + near.half * left, near.y + .6, near.x + near.half * right, near.y + .6,
          far.x + far.half * right, far.y, far.x + far.half * left, far.y);
      }
      strip(colors.terrain[band], -1.55, 1.55);
      strip('#ca8b9733', -1.37, -1.32);
      strip('#ca8b9733', 1.32, 1.37);
      strip('#1c1b2c', -1.15, 1.15);
      strip(colors.rumble[band], -1.07, 1.07);
      strip(colors.road[band], -1, 1);
      strip('#ffffff21', -.968, -.955);
      strip('#ffffff21', .955, .968);
      strip('#ffffff09', -.58, -.18);
      if (Math.floor(trackZ / 8) % 4 === 0) strip('#e9ccdd75', -.012, .012);
      if (corner && trackZ >= corner.start && trackZ <= corner.end) {
        const sign = Math.sign(corner.severity);
        const nearApex = Math.abs((trackZ - corner.start) / corner.length - APEX) <= level.window;
        const edge = sign * .92;
        strip(nearApex ? '#a8ffcf' : '#f9a788', Math.min(edge, sign * .98), Math.max(edge, sign * .98));
      }
      if (Math.abs(trackZ - level.length) < 4) {
        for (let cell = 0; cell < 10; cell += 1) {
          strip(cell % 2 ? '#292a40' : '#f8e5db', -1 + cell * .2, -.8 + cell * .2);
        }
      }
      if (trackZ >= 0 && trackZ % 24 === 0) this.scenery(near, trackZ, corner);
    }

    const shade = ctx.createLinearGradient(0, h * .75, 0, h);
    shade.addColorStop(0, '#10112200');
    shade.addColorStop(1, '#101122dd');
    rect(ctx, shade, 0, h * .75, w, h * .25);
  }

  scenery(point, trackZ, corner) {
    const { ctx, w } = this;
    const unit = w / 390 * point.scale;
    for (const side of [-1, 1]) {
      const x = point.x + point.half * side * 1.16;
      const { y } = point;
      const atBend = corner && trackZ >= corner.start - 58 && trackZ < corner.start + corner.length * .62;
      if (atBend && side === -Math.sign(corner.severity)) {
        const direction = -side;
        const size = 11 * unit;
        rect(ctx, '#222138', x - 2 * unit, y - 28 * unit, 4 * unit, 29 * unit);
        rect(ctx, '#ffc996', x - size, y - 37 * unit, size * 2, size * 1.36);
        polygon(ctx, '#4e2b42', x - direction * size * .36, y - 35 * unit, x + direction * size * .32, y - 30 * unit,
          x - direction * size * .36, y - 25 * unit, x + direction * size * .13, y - 25 * unit,
          x + direction * size * .80, y - 30 * unit, x + direction * size * .13, y - 35 * unit);
      } else {
        rect(ctx, '#1d1a2e', x - 2 * unit, y - 15 * unit, 4 * unit, 16 * unit);
        rect(ctx, side > 0 ? '#ffc6a1' : '#e0dfff', x - 2.4 * unit, y - 17 * unit, 4.8 * unit, 4 * unit);
      }
      const seed = trackZ + side * 179;
      const treeX = x + side * (24 + hash(seed) * 63) * unit;
      const height = (23 + hash(seed + 1) * 62) * unit;
      const rockX = x + side * (12 + hash(seed + 4) * 40) * unit;
      oval(ctx, '#21182e55', rockX, y + unit, 9 * unit, 2.9 * unit);
      polygon(ctx, '#68506a', rockX - 8 * unit, y, rockX - 3 * unit, y - 4 * unit,
        rockX + 4 * unit, y - 5 * unit, rockX + 9 * unit, y - unit, rockX + 6 * unit, y + unit);
      if (trackZ % 48 === 0) {
        oval(ctx, '#1e172c75', treeX, y, height * .21, height * .044);
        rect(ctx, '#32253e', treeX - 1.5 * unit, y - height * .66, 3 * unit, height * .66);
        for (let layer = 0; layer < 3; layer += 1) {
          const tip = y - height * (1 - layer * .20);
          const spread = height * (.14 + layer * .05);
          polygon(ctx, layer === 0 ? '#52405c' : '#382e49',
            treeX, tip, treeX + spread, tip + height * .43, treeX - spread, tip + height * .43);
          polygon(ctx, '#b7799833', treeX, tip, treeX + spread, tip + height * .43,
            treeX + spread * .18, tip + height * .34);
        }
      }
    }
  }

  burst(x, y, type, count) {
    if (this.reduced.matches) return;
    for (let i = 0; i < count && this.particles.length < 130; i += 1) {
      const life = .28 + Math.random() * .49;
      this.particles.push({
        x, y, vx: (Math.random() - .5) * (type === 'smoke' ? 90 : 290),
        vy: type === 'smoke' ? 35 + Math.random() * 65 : -70 + Math.random() * 190,
        life, max: life, size: 1 + Math.random() * 4, type,
      });
    }
  }

  drawEffects(dt) {
    const { ctx } = this;
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = p.life / p.max;
      if (p.type === 'smoke') oval(ctx, '#c9badb75', p.x, p.y, p.size * (3 - ctx.globalAlpha), p.size * 1.25);
      else rect(ctx, p.type === 'boost' ? colors.mint : colors.coral, p.x, p.y, p.size, p.size * 1.5);
    }
    this.particles = this.particles.filter(p => p.life > 0);
    ctx.textAlign = 'center';
    for (const pop of this.popups) {
      pop.life -= dt;
      if (pop.life <= 0) continue;
      if (!this.reduced.matches) pop.y -= dt * 31;
      ctx.globalAlpha = Math.min(1, pop.life * 4);
      ctx.shadowColor = '#151125';
      ctx.shadowBlur = 7;
      ctx.fillStyle = pop.color;
      ctx.font = 'italic 900 16px system-ui';
      ctx.fillText(pop.label, pop.x, pop.y);
      if (pop.earned) {
        ctx.font = '850 12px system-ui';
        ctx.fillText('+' + pop.earned, pop.x, pop.y + 16);
      }
    }
    this.popups = this.popups.filter(pop => pop.life > 0);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  render(race, dt, events) {
    const { ctx, w, h } = this;
    if (!w || !h) return;
    const title = race.phase === 'title';
    const active = race.phase === 'playing';
    const motion = this.reduced.matches ? 0 : 1;
    if (title || active) this.clock += dt;
    const z = title ? 52 + Math.sin(this.clock * .56) * 45 * motion : race.z;
    const base = roadAt(race.level, z);
    const car = this.point(race.level, z, CAR_DEPTH, base);
    const carX = car.x + (title ? Math.sin(this.clock * .95) * 8 * motion : race.slide * car.half * .61);
    const carY = car.y;
    const size = clamp(w / 390, .68, 1.35) * (title ? 1.2 : 1);
    const drift = active && race.held && race.progress >= 0 && !race.settled;
    const turbo = active && race.turbo > 0;

    for (const event of events) {
      if (!event.label) continue;
      const good = event.type === 'boost';
      this.popups.push({ x: clamp(carX, 83, w - 83), y: carY - 45, life: 1.16, label: event.label,
        earned: event.earned, color: good ? colors.mint : colors.coral });
      if (event.type !== 'early') {
        this.burst(carX, carY, event.type, good ? 32 : 24);
        this.shake = (good ? 3 : 8) * motion;
      }
    }

    if (active) {
      this.trail += dt;
      if (this.trail > .035) {
        if (drift) this.burst(carX - 24 * size * Math.sign(race.yaw), carY + 13, 'smoke', 3);
        if (turbo) this.burst(carX, carY + 17, 'boost', 2);
        this.trail = 0;
      }
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.backdrop(z, title);
    ctx.save();
    if (active && this.shake > .1) {
      ctx.translate(Math.sin(this.clock * 111) * this.shake, Math.cos(this.clock * 127) * this.shake * .35);
      this.shake *= Math.exp(-dt * 16);
    }
    this.road(race.level, z, base);
    this.drawEffects(race.phase === 'paused' ? 0 : dt);
    drawCar(ctx, carX, carY, size, title ? -.09 : race.yaw, turbo, this.clock);
    ctx.restore();
    if (turbo && motion) this.speedLines();
  }

  speedLines() {
    const { ctx, w, h } = this;
    ctx.strokeStyle = '#c2ffe350';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    for (let i = 0; i < 16; i += 1) {
      const side = i % 2 ? -1 : 1;
      const t = (hash(i) + this.clock * (1.3 + hash(i + 8))) % 1;
      const x = w * (.5 + side * (.22 + t * .33));
      const y = h * (.42 + t * hash(i - 7) * .53);
      ctx.moveTo(x, y);
      ctx.lineTo(x + side * (6 + 26 * t), y + 22 * t);
    }
    ctx.stroke();
  }
}
