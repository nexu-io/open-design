import { RULES, TEAMS, TRACK, rotate, trackIndex, location } from './config.js';

const SIZE = 384;
const CELL = 23.25;
const ORIGIN = (SIZE - 14 * CELL) / 2;
const TAU = Math.PI * 2;
const INK = '#1b3550';
const grid = point => point.map(axis => ORIGIN + axis * CELL);

function box(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function line(ctx, x, y, size, color, width = 1) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, size, width);
}

function dot(ctx, x, y, r, color) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function gradient(ctx, y, height, top, bottom) {
  const paint = ctx.createLinearGradient(0, y, 0, y + height);
  paint.addColorStop(0, top);
  paint.addColorStop(1, bottom);
  return paint;
}

function label(ctx, text, x, y, size, color, weight = 800) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function aircraft(ctx, x, y, size, angle, team, number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size / 20, size / 20);
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.bezierCurveTo(2.4, -10, 3.6, -6, 3.6, -3);
  ctx.lineTo(9.5, 1.4);
  ctx.quadraticCurveTo(11, 4, 8.3, 4.3);
  ctx.lineTo(3.2, 3.1);
  ctx.lineTo(2.4, 6);
  ctx.lineTo(5.2, 8.5);
  ctx.lineTo(5.2, 10);
  ctx.lineTo(0, 8.6);
  ctx.lineTo(-5.2, 10);
  ctx.lineTo(-5.2, 8.5);
  ctx.lineTo(-2.4, 6);
  ctx.lineTo(-3.2, 3.1);
  ctx.lineTo(-8.3, 4.3);
  ctx.quadraticCurveTo(-11, 4, -9.5, 1.4);
  ctx.lineTo(-3.6, -3);
  ctx.bezierCurveTo(-3.6, -6, -2.4, -10, 0, -10);
  ctx.closePath();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = team.ink;
  ctx.fillStyle = gradient(ctx, -10, 20, '#ffffff', team.color);
  ctx.fill();
  ctx.stroke();
  box(ctx, -1.4, -6, 2.8, 4.2, 1.3, team.ink);
  line(ctx, -7.9, 2, 3.6, team.light, 0.8);
  line(ctx, 4.3, 2, 3.6, team.light, 0.8);
  ctx.restore();
  if (number) {
    dot(ctx, x + size * 0.41, y + size * 0.31, 4.5, team.ink);
    label(ctx, number, x + size * 0.41, y + size * 0.31, 6, '#fff');
  }
}

function hangar(ctx, team, active) {
  const palette = TEAMS[team];
  const [x, y] = grid(rotate([2.55, 11.5], team));
  box(ctx, x - 62, y - 64, 124, 128, 16, active ? palette.pad : '#e8ece8', '#c9d6d6');
  box(ctx, x - 58, y - 60, 116, 120, 13, gradient(ctx, y - 60, 120, '#ffffffac', '#ffffff16'));
  for (let plane = 0; plane < RULES.fleetSize; plane++) {
    const [px, py] = grid(location(team, plane, -1));
    dot(ctx, px, py + 1, 16, '#182f4515');
    dot(ctx, px, py, 15, '#ffffffb5');
    ctx.beginPath();
    ctx.arc(px, py, 11.7, 0, TAU);
    ctx.strokeStyle = active ? palette.light : '#cdd6d7';
    ctx.stroke();
    line(ctx, px - 3, py, 6, active ? palette.light : '#cdd6d7');
  }
  label(ctx, active ? palette.name.toUpperCase() + (team === 0 ? ' / YOU' : '') : 'STANDBY',
    x, y - 48, 8, active ? palette.ink : '#647786', 850);
  line(ctx, x - 19, y + 49, 38, active ? palette.color + '72' : '#aebdc3', 1.5);
}

function tile(ctx, point, palette, mark) {
  const [x, y] = grid(point);
  const size = CELL - 2.1;
  const wash = palette?.light ?? '#f4f6ed';
  box(ctx, x - size / 2, y - size / 2 + 1, size, size, 5, '#9eafba');
  box(ctx, x - size / 2, y - size / 2, size, size, 5,
    gradient(ctx, y - 10, 20, '#fffdf6', wash), palette ? palette.color + '88' : '#ced7d3');
  if (mark === 'runway') {
    box(ctx, x - 6, y - 6, 12, 12, 4, palette.color);
    line(ctx, x - 3.5, y - 0.7, 7, '#fff', 1.4);
    line(ctx, x - 0.7, y - 3.5, 1.4, '#fff', 7);
  } else if (mark === 'express' || mark === 'jump') {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    box(ctx, -3.5, -3.5, 7, 7, 1.6, palette.color);
    ctx.restore();
    if (mark === 'express') dot(ctx, x, y, 1.35, '#fff');
  } else if (!palette) {
    dot(ctx, x, y, 1.5, '#9aabb3');
  }
}

function court(ctx, order) {
  ctx.lineWidth = 1;
  box(ctx, 2, 4, 380, 380, 30, '#19364a53');
  box(ctx, 2, 1, 380, 377, 29, gradient(ctx, 0, 378, '#fffff8', '#ccdacc'), '#ffffff');
  box(ctx, 9, 8, 366, 363, 24, gradient(ctx, 8, 362, '#e6ede3', '#d2dfd7'), '#b7c9c4');

  TEAMS.forEach((_, team) => hangar(ctx, team, order.includes(team)));
  const markers = new Map();
  TEAMS.forEach((palette, team) => {
    markers.set(trackIndex(team, 0), { palette, mark: 'runway' });
    Object.entries(RULES.shortcuts).forEach(([start, end]) => {
      markers.set(trackIndex(team, Number(start)), { palette, mark: end - start > 4 ? 'express' : 'jump' });
    });
    for (let progress = RULES.approach + 1; progress < RULES.finish; progress++) {
      tile(ctx, location(team, 0, progress), palette);
    }
  });
  TRACK.forEach((point, index) => {
    const marker = markers.get(index);
    tile(ctx, point, marker?.palette, marker?.mark);
  });

  TEAMS.forEach((palette, team) => {
    const [x, y] = grid(location(team, 0, 16));
    const [endX, endY] = grid(location(team, 0, 28));
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(endX, endY);
    ctx.setLineDash([2, 4]);
    ctx.strokeStyle = palette.ink + '78';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);
  });

  const middle = SIZE / 2;
  box(ctx, middle - 32, middle - 32, 64, 64, 10, INK, '#fff');
  TEAMS.forEach((palette, team) => {
    ctx.save();
    ctx.translate(middle, middle);
    ctx.rotate(team * Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(-28, 28);
    ctx.lineTo(0, 1);
    ctx.lineTo(28, 28);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, 0, 28, palette.light, palette.color);
    ctx.fill();
    ctx.restore();
  });
  dot(ctx, middle, middle, 11, INK);
  dot(ctx, middle, middle, 8.5, '#f7f6e7');
  aircraft(ctx, middle, middle, 12, Math.PI / 4, TEAMS[0]);
}

export class Renderer {
  constructor(canvas, backdrop) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = backdrop;
    this.sky = backdrop.getContext('2d', { alpha: false });
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.image = new Image();
    this.image.addEventListener('load', () => this.paintSky());
    this.image.src = './assets/bg.jpg';
    this.layer = document.createElement('canvas');
    this.layer.width = this.layer.height = SIZE * 2;
    this.particles = [];
    this.popups = [];
    this.hits = [];
    this.shake = 0;
    this.boardOrder = '';
    this.resize();
  }

  resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    for (const canvas of [this.canvas, this.backdrop]) {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width * ratio));
      canvas.height = Math.max(1, Math.round(rect.height * ratio));
    }
    this.paintSky();
  }

  paintSky() {
    const { width, height } = this.backdrop;
    const ctx = this.sky;
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#a9d2dc');
    sky.addColorStop(0.58, '#f8eccb');
    sky.addColorStop(1, '#8ca78a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    if (this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = '#163b4616';
    ctx.fillRect(0, 0, width, height);
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  react(event) {
    if (event.type !== 'land' || !event.label) return;
    const [x, y] = grid(event.point);
    const palette = TEAMS[event.team];
    const dramatic = event.bumps || event.arrived || event.jump;
    if (event.bumps && !this.reduced.matches) this.shake = 0.23;
    if (!this.reduced.matches) {
      for (let i = 0; i < (dramatic ? 23 : 10); i++) {
        const heading = Math.random() * TAU;
        const speed = 28 + Math.random() * 112;
        const life = 0.32 + Math.random() * 0.36;
        this.particles.push({ x, y, vx: Math.cos(heading) * speed, vy: Math.sin(heading) * speed,
          life, max: life, size: 1.8 + Math.random() * 3, color: i % 3 === 0 ? palette.ink : palette.color });
      }
    }
    this.popups.push({ x, y, life: 1.2, text: event.label + (event.points ? ` +${event.points}` : '') });
  }

  paint(game, time, dt) {
    const ctx = this.ctx;
    const order = game.order.join();
    if (order !== this.boardOrder) {
      const layer = this.layer.getContext('2d');
      layer.setTransform(2, 0, 0, 2, 0, 0);
      layer.clearRect(0, 0, SIZE, SIZE);
      court(layer, game.order);
      this.boardOrder = order;
    }
    ctx.setTransform(this.canvas.width / SIZE, 0, 0, this.canvas.height / SIZE, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    this.shake = Math.max(0, this.shake - dt);
    if (this.shake) ctx.translate(Math.sin(time * 90) * this.shake * 12, Math.cos(time * 115) * this.shake * 9);
    ctx.drawImage(this.layer, 0, 0, SIZE, SIZE);
    this.drawPlanes(game, time);
    this.drawEffects(dt);
    ctx.restore();
  }

  drawPlanes(game, time) {
    const ctx = this.ctx;
    const choices = game.phase === 'playing' && game.team === 0 && game.step === 'choose'
      ? game.choices().map(move => move.plane) : [];
    const tokens = game.order.flatMap(team => game.fleets[team].map((progress, plane) => ({
      team, plane, progress, ...game.planePosition(team, plane),
      moving: game.motion?.team === team && game.motion.plane === plane,
    })));
    const groups = new Map();
    for (const token of tokens) {
      if (token.moving) continue;
      const key = token.point.join();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(token);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      group.forEach((token, index) => {
        const angle = index / group.length * TAU;
        token.offset = [Math.cos(angle) * 7.6, Math.sin(angle) * 7.6];
        token.stacked = true;
      });
    }
    tokens.sort((a, b) => Number(a.moving) - Number(b.moving));
    this.hits = [];
    for (const token of tokens) {
      const { team, plane, progress, lift, angle, offset = [0, 0], stacked } = token;
      const palette = TEAMS[team];
      let [x, y] = grid(token.point);
      x += offset[0];
      y += offset[1];
      const playable = team === 0 && choices.includes(plane);
      const parked = progress < 0;
      const done = progress === RULES.finish;
      const r = stacked || done ? 8 : parked ? 12.4 : 10.7;
      const bob = game.phase === 'ready' && !this.reduced.matches ? Math.sin(time * 2.8 + plane + team) * 1.45 : 0;
      dot(ctx, x, y + 2, r, '#17334642');
      y -= lift + bob;
      if (playable) {
        const glow = this.reduced.matches ? 1 : (Math.sin(time * 8) + 1) / 2;
        dot(ctx, x, y, r + 3 + glow * 2.5, '#f8d263aa');
        dot(ctx, x, y, r + 1.5, '#fff8d8');
        this.hits.push({ plane, x, y });
      }
      dot(ctx, x, y, r, palette.ink);
      dot(ctx, x, y - 0.8, r - 0.9, gradient(ctx, y - r, r * 2, palette.light, palette.color));
      aircraft(ctx, x, y - 0.5, r * 1.32, angle ?? team * Math.PI / 2, palette,
        team === 0 && !done ? plane + 1 : 0);
    }
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    this.particles = this.particles.filter(particle => particle.life > dt);
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 105 * dt;
      ctx.globalAlpha = particle.life / particle.max;
      dot(ctx, particle.x, particle.y, particle.size, particle.color);
    }
    this.popups = this.popups.filter(popup => popup.life > dt);
    for (const popup of this.popups) {
      popup.life -= dt;
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      const w = 19 + popup.text.length * 5.6;
      const x = Math.max(w / 2 + 5, Math.min(SIZE - w / 2 - 5, popup.x));
      const y = Math.max(18, popup.y - 21 - (this.reduced.matches ? 0 : (1.2 - popup.life) * 26));
      box(ctx, x - w / 2, y - 9, w, 18, 8, INK, '#ffffff70');
      label(ctx, popup.text, x, y, 9.5, '#ffffff');
    }
    ctx.globalAlpha = 1;
  }

  hit(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (clientX - rect.left) * SIZE / rect.width;
    const y = (clientY - rect.top) * SIZE / rect.height;
    return this.hits.map(token => ({ ...token, distance: Math.hypot(token.x - x, token.y - y) }))
      .filter(token => token.distance <= 20).sort((a, b) => a.distance - b.distance)[0]?.plane;
  }
}
