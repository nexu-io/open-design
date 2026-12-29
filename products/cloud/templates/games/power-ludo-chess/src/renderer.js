import { CARDS, FINISH, FLEETS, SIZE, STARTS, TRACK, cellCenter, planePoint } from './config.js';

const TAU = Math.PI * 2;
const FONT = 'system-ui, sans-serif';
const lerp = (a, b, t) => a + (b - a) * t;

function rounded(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function line(ctx, x, y, x2, y2, color) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.stroke();
}

function disk(ctx, x, y, radius, fill, stroke) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function gradient(ctx, y, height, top, bottom) {
  const g = ctx.createLinearGradient(0, y, 0, y + height);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  return g;
}

function label(ctx, value, x, y, size, color, weight = 700) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(value, x, y);
}

export function glyph(ctx, kind, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.beginPath();
  if (kind === 'turbo') {
    ctx.moveTo(0.1, -1); ctx.lineTo(-0.67, 0.18); ctx.lineTo(-0.02, 0.18);
    ctx.lineTo(-0.12, 1); ctx.lineTo(0.72, -0.23); ctx.lineTo(0.12, -0.23); ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  } else if (kind === 'shield') {
    ctx.moveTo(0, -0.87); ctx.lineTo(0.72, -0.57); ctx.lineTo(0.66, 0.22);
    ctx.quadraticCurveTo(0.48, 0.63, 0, 0.9); ctx.quadraticCurveTo(-0.48, 0.63, -0.66, 0.22);
    ctx.lineTo(-0.72, -0.57); ctx.closePath();
    ctx.strokeStyle = color; ctx.lineWidth = 0.2; ctx.stroke();
  } else {
    ctx.arc(0, 0, 0.72, 0, TAU);
    ctx.moveTo(-0.97, 0); ctx.lineTo(-0.43, 0);
    ctx.moveTo(0.43, 0); ctx.lineTo(0.97, 0);
    ctx.moveTo(0, -0.97); ctx.lineTo(0, -0.43);
    ctx.moveTo(0, 0.43); ctx.lineTo(0, 0.97);
    ctx.strokeStyle = color; ctx.lineWidth = 0.16; ctx.stroke();
    disk(ctx, 0, 0, 0.18, color);
  }
  ctx.restore();
}

function aircraft(ctx, x, y, side, angle = 0, scale = 1) {
  const fleet = FLEETS[side];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.shadowColor = '#010e1b';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.moveTo(0, -17);
  ctx.bezierCurveTo(3, -17, 4.5, -10, 5, -5);
  ctx.lineTo(14, 2); ctx.lineTo(14, 7); ctx.lineTo(5, 5); ctx.lineTo(4, 10);
  ctx.lineTo(8, 14); ctx.lineTo(7, 16); ctx.lineTo(0, 13);
  ctx.lineTo(-7, 16); ctx.lineTo(-8, 14); ctx.lineTo(-4, 10); ctx.lineTo(-5, 5);
  ctx.lineTo(-14, 7); ctx.lineTo(-14, 2); ctx.lineTo(-5, -5);
  ctx.bezierCurveTo(-4.5, -10, -3, -17, 0, -17);
  ctx.closePath();
  ctx.fillStyle = gradient(ctx, -17, 36, fleet.light, fleet.deep);
  ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = fleet.light; ctx.lineWidth = 0.85; ctx.stroke();
  rounded(ctx, -2.5, -9, 5, 8, 2.5, fleet.ink);
  line(ctx, -12, 3.5, -7, 2, fleet.light);
  line(ctx, 12, 3.5, 7, 2, fleet.light);
  ctx.restore();
}

function drawBoard(ctx, stage) {
  ctx.lineWidth = 1;
  rounded(ctx, 1, 1, 438, 438, 21, gradient(ctx, 0, 440, '#395973', '#0b1d33'), '#678ca7');
  rounded(ctx, 8, 8, 424, 424, 17, gradient(ctx, 8, 424, '#19354a', '#10273e'), '#102235');
  ctx.save();
  ctx.beginPath(); ctx.roundRect(11, 11, 418, 418, 14); ctx.clip();
  for (let i = 30; i < SIZE; i += 19) {
    line(ctx, 11, i, 429, i, '#83bcce10');
    line(ctx, i, 11, i, 429, '#83bcce10');
  }
  for (let i = 9; i < 440; i += 5) line(ctx, 0, i, SIZE, i, '#04142512');
  ctx.restore();

  TRACK.forEach((cell, i) => {
    const [x, y] = cellCenter(cell);
    const home = STARTS.indexOf(i);
    const pad = stage.pads.includes(i);
    const wind = stage.headwind.includes(i);
    const tone = home >= 0 ? FLEETS[home] : null;
    const top = tone?.deep ?? (pad ? '#55947d' : wind ? '#684979' : '#3d6076');
    rounded(ctx, x - 17, y - 16, 34, 34, 7, '#0b1d2b');
    rounded(ctx, x - 17, y - 18, 34, 33, 7, gradient(ctx, y - 18, 33, top, '#163046'), tone?.color ?? '#64869a');
    if (tone) aircraft(ctx, x, y - 1, home, home ? Math.PI / 2 : -Math.PI / 2, 0.43);
    else if (pad) glyph(ctx, 'turbo', x, y - 1, 7.5, '#b7f5c6');
    else if (wind) {
      for (let j = -1; j <= 1; j++) {
        ctx.beginPath(); ctx.moveTo(x - 8 + j * 3, y + j * 4);
        ctx.quadraticCurveTo(x - 2, y - 4 + j * 4, x + 8 - j * 2, y + j * 4);
        ctx.strokeStyle = '#e3afef'; ctx.stroke();
      }
    } else {
      const next = TRACK[(i + 1) % TRACK.length];
      const angle = Math.atan2(next[1] - cell[1], next[0] - cell[0]);
      ctx.save(); ctx.translate(x, y - 1); ctx.rotate(angle);
      line(ctx, -4, -4, 0, 0, '#9fc4d496'); line(ctx, 0, 0, -4, 4, '#9fc4d496');
      ctx.restore();
    }
  });

  FLEETS.forEach((fleet, side) => {
    const x = side ? 324 : 116;
    const hx = side ? 182 : 258;
    const hy = side ? 48 : 392;
    rounded(ctx, hx - 16, Math.min(hy, 220) - 12, 32, Math.abs(hy - 220) + 25, 10, fleet.deep + '60', fleet.color + '55');
    for (let i = 0; i < 5; i++) {
      const [px, py] = planePoint(side, 0, TRACK.length + i);
      if (i === 4) disk(ctx, px, py, 15, fleet.deep, fleet.color);
      else rounded(ctx, px - 12, py - 12, 24, 24, 5, fleet.ink, fleet.color + '85');
      label(ctx, i === 4 ? 'H' : String(i + 1), px, py + 1, i === 4 ? 13 : 10, fleet.light);
    }
    rounded(ctx, x - 54, 91, 108, 253, 16, gradient(ctx, 91, 253, fleet.deep + '92', '#12283b'), fleet.color + '66');
    line(ctx, x - 36, 131, x + 36, 131, fleet.color + '62');
    label(ctx, fleet.name.toUpperCase(), x, 113, 12, fleet.light, 850);
    for (let i = 0; i < stage.fleet; i++) {
      const [, y] = planePoint(side, i, -1);
      rounded(ctx, x - 35, y - 20, 70, 40, 10, '#0e2337', fleet.color + '40');
      line(ctx, x - 23, y, x - 16, y, fleet.color + '70');
      line(ctx, x + 16, y, x + 23, y, fleet.color + '70');
    }
    label(ctx, side ? 'RIVAL HANGAR' : 'YOUR HANGAR', x, 325, 9, fleet.light + 'b0');
  });

  ctx.save();
  ctx.translate(220, 220);
  ctx.setLineDash([2, 4]);
  disk(ctx, 0, 0, 19, '#10293d', '#95b9ca55');
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(0, -14); ctx.lineTo(7, 5); ctx.lineTo(0, 1); ctx.lineTo(-7, 5); ctx.closePath();
  ctx.fillStyle = '#c2dcea'; ctx.fill();
  line(ctx, 0, 5, 0, 12, '#6297ab');
  ctx.restore();
}

export class Renderer {
  constructor(canvas, field) {
    this.canvas = canvas;
    this.field = field;
    this.ctx = canvas.getContext('2d');
    this.board = document.createElement('canvas');
    this.board.width = this.board.height = SIZE * 2;
    this.boardCtx = this.board.getContext('2d');
    this.boardCtx.scale(2, 2);
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.reset();
  }

  reset() {
    this.motion = null;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.hits = [];
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const field = this.field.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.width = bounds.width;
    this.height = bounds.height;
    this.left = field.left - bounds.left;
    this.top = field.top - bounds.top;
    this.scale = field.width / SIZE;
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round(this.height * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  backgroundFrame() {
    const { ctx, width: w, height: h, background: bg, time } = this;
    ctx.fillStyle = gradient(ctx, 0, h, '#223d55', '#12362e');
    ctx.fillRect(0, 0, w, h);
    if (bg.naturalWidth) {
      const scale = Math.max(w / bg.naturalWidth, h / bg.naturalHeight);
      ctx.drawImage(bg, (w - bg.naturalWidth * scale) / 2, (h - bg.naturalHeight * scale) / 2,
        bg.naturalWidth * scale, bg.naturalHeight * scale);
    }
    const tint = ctx.createLinearGradient(0, 0, 0, h);
    tint.addColorStop(0, '#122b44e5');
    tint.addColorStop(0.42, '#214661a8');
    tint.addColorStop(0.77, '#193d4ac2');
    tint.addColorStop(1, '#0b252bed');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#b8e7ea';
    for (let i = 0; i < 23; i++) {
      const x = (i * 79.7 + time * (4 + i % 4)) % w;
      const y = h * ((i * 0.319) % 1) + Math.sin(time + i) * 5;
      ctx.globalAlpha = 0.09 + 0.12 * (i % 3) / 2;
      ctx.fillRect(x, y, 2 + i % 4, 1);
    }
    ctx.globalAlpha = 1;
  }

  burst([x, y], color, count, force) {
    if (this.reduced) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = force * (0.35 + Math.random());
      const life = 0.3 + Math.random() * 0.42;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, color, life, max: life, size: 1 + Math.random() * 3 });
    }
  }

  event(event) {
    if (event.type === 'hit' || event.type === 'block') {
      const hit = event.type === 'hit';
      this.burst(event.point, hit ? '#ffae5e' : '#79f5ed', hit ? 25 : 14, hit ? 135 : 85);
      if (hit && !this.reduced) this.shake = 6;
      this.popups.push({ point: event.point, life: 1.1, color: hit ? '#ffe1a1' : '#affff5', text: hit ? 'SENT BACK' : 'BLOCKED' });
    }
    if (event.type !== 'move') return;
    const { side, slot, from, to, raw, landing, card } = event;
    const points = [planePoint(side, slot, from)];
    for (let p = from + 1; p <= Math.min(raw, FINISH); p++) points.push(planePoint(side, slot, p));
    for (let p = FINISH - 1; raw > FINISH && p >= landing; p--) points.push(planePoint(side, slot, p));
    for (let p = landing - 1; p >= to; p--) points.push(planePoint(side, slot, p));
    const color = card ? CARDS[card].color : FLEETS[side].color;
    if (this.reduced) this.land({ event, color, points });
    else {
      this.motion = { event, points, color, age: 0, duration: 0.19 + 0.047 * (points.length - 1), trail: 0 };
      this.burst(points[0], color, card ? 15 : 6, 63);
    }
  }

  land({ event, color, points }) {
    const point = points.at(-1);
    this.burst(point, color, event.home ? 34 : event.card ? 23 : 8, event.home ? 145 : 82);
    const text = event.home ? 'AIRCRAFT HOME' : event.combo > 1 && event.hits ? `COMBO ×${event.combo}`
      : event.charge ? 'CHARGED' : event.points ? `+${event.points}` : '';
    if (text) this.popups.push({ point, life: 1.05, color, text });
    if (event.home && !this.reduced) this.shake = 4;
  }

  updateEffects(dt) {
    this.shake = Math.max(0, this.shake - 22 * dt);
    if (this.motion) {
      this.motion.age += dt;
      if (this.motion.age >= this.motion.duration) {
        this.land(this.motion);
        this.motion = null;
      }
    }
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 90 * dt;
    }
    this.popups = this.popups.filter(p => p.life > 0);
    for (const p of this.popups) p.life -= dt;
  }

  draw(game, dt) {
    if (!this.width || !this.height || !this.scale) return;
    const { ctx } = this;
    const frozen = game.phase === 'paused';
    if (!frozen && !this.reduced) this.time += dt;
    if (!frozen) this.updateEffects(dt);
    this.backgroundFrame();
    if (this.boardStage !== game.stage) {
      this.boardStage = game.stage;
      this.boardCtx.clearRect(0, 0, SIZE, SIZE);
      drawBoard(this.boardCtx, game.stage);
    }
    const shake = Math.sin(this.time * 112) * this.shake;
    ctx.save();
    ctx.translate(this.left + shake, this.top);
    ctx.scale(this.scale, this.scale);
    ctx.shadowColor = '#051826a6'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 8;
    ctx.drawImage(this.board, 0, 0, SIZE, SIZE);
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    const preview = game.phase === 'title';
    const choices = game.phase === 'playing' && !game.turn && game.step === 'choose' ? game.options() : [];
    if (game.card) {
      const color = CARDS[game.card].color;
      for (const choice of choices) {
        const [x, y] = planePoint(0, choice.slot, choice.to);
        ctx.setLineDash([3, 3]);
        disk(ctx, x, y, 14, color + '24', color);
        ctx.setLineDash([]);
        label(ctx, String(choice.slot + 1), x, y, 10, color, 900);
      }
    }
    this.hits = [];
    game.fleets.forEach((fleet, side) => {
      const groups = new Map();
      fleet.planes.forEach((plane, slot) => {
        const coord = planePoint(side, slot, plane.progress);
        const group = groups.get(String(coord)) ?? [];
        group.push(slot);
        groups.set(String(coord), group);
      });
      fleet.planes.forEach((plane, slot) => {
        const moving = this.motion?.event.side === side && this.motion.event.slot === slot;
        if (plane.progress === FINISH && !moving) return;
        let [x, y] = planePoint(side, slot, plane.progress);
        const group = groups.get(String([x, y]));
        const eligible = !side && choices.some(choice => choice.slot === slot);
        let angle = side ? Math.PI : 0;
        let scale = group.length > 1 ? 0.66 : 0.84;
        if (moving) {
          const { points, age, duration, color } = this.motion;
          const t = Math.min(points.length - 1.001, age / duration * (points.length - 1));
          const from = points[Math.floor(t)];
          const to = points[Math.ceil(t)] ?? from;
          x = lerp(from[0], to[0], t % 1);
          y = lerp(from[1], to[1], t % 1);
          angle = Math.atan2(to[1] - from[1], to[0] - from[0]) + Math.PI / 2;
          scale = 1;
          this.motion.trail += frozen ? 0 : dt;
          if (this.motion.trail > 0.026) { this.burst([x, y], color, 2, 35); this.motion.trail = 0; }
        } else if (preview && slot === 0) {
          const i = (side ? 5 : 25) + 5 + this.time * 2.5;
          const a = cellCenter(TRACK[Math.floor(i) % TRACK.length]);
          const b = cellCenter(TRACK[(Math.floor(i) + 1) % TRACK.length]);
          x = lerp(a[0], b[0], i % 1);
          y = lerp(a[1], b[1], i % 1);
          angle = Math.atan2(b[1] - a[1], b[0] - a[0]) + Math.PI / 2;
        } else if (group.length > 1) x += (group.indexOf(slot) - (group.length - 1) / 2) * 12;
        if (eligible) {
          const pulse = (1 + Math.sin(this.time * 7)) / 2;
          disk(ctx, x, y, 16 + pulse * 2, '#38dce83d', '#a8fffc');
          this.hits.push({ x, y, slot });
        }
        if (plane.shield) disk(ctx, x, y, 17, '#61eae632', '#9cfff5');
        aircraft(ctx, x, y, side, angle, scale);
        if (eligible) {
          disk(ctx, x + 12, y + 10, 6.5, '#9ffaf4', '#102b3d');
          label(ctx, String(slot + 1), x + 12, y + 10.5, 8, '#102b3d', 900);
        }
      });
    });
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    for (const p of this.popups) {
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life * 3));
      const x = Math.min(SIZE - 76, Math.max(76, p.point[0]));
      const y = p.point[1] - 14 - (1.1 - p.life) * 27;
      ctx.shadowColor = '#071725'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
      label(ctx, p.text, x, y, 14, p.color, 900);
    }
    ctx.restore();
  }

  activate(clientX, clientY) {
    const bounds = this.field.getBoundingClientRect();
    const x = (clientX - bounds.left) / this.scale;
    const y = (clientY - bounds.top) / this.scale;
    const hits = this.hits.map(hit => ({ ...hit, d: Math.hypot(hit.x - x, hit.y - y) }));
    return hits.reduce((best, hit) => hit.d <= 24 && (!best || hit.d < best.d) ? hit : best, null)?.slot;
  }
}
