import { COLS, EDGE, ENEMIES, HEIGHT, PALETTE as P, ROWS, SEEDS, STAGES, TILE, WIDTH } from './config.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const mix = (a, b, t) => a + (b - a) * t;

function at(row, x) {
  const depth = (row + 0.5) / ROWS;
  const left = mix(438, 307, depth);
  return {
    x: mix(left, mix(1070, 1225, depth), x / EDGE),
    y: 243 + 439 * depth,
    scale: mix(0.75, 1.17, depth),
  };
}

export function tileAt(x, y) {
  const row = Math.floor((y - 243) / (439 / ROWS));
  if (row < 0 || row >= ROWS) return null;
  const depthRow = (y - 243) / (439 / ROWS) - 0.5;
  const col = Math.floor((x - at(depthRow, 0).x) / (at(depthRow, EDGE).x - at(depthRow, 0).x) * COLS);
  return col >= 0 && col < COLS ? { row, col } : null;
}

function orbPoint(orb, time) {
  const point = at(orb.row, orb.x);
  const landing = Math.min(1, orb.age / 1.25);
  const travel = orb.drop ? 150 * (1 - landing) ** 2 : 34 * (1 - landing) ** 2;
  return { x: point.x + (orb.drop ? -22 * (1 - landing) : 17), y: point.y - 13 - travel + Math.sin(time * 4 + orb.id) * 4 };
}

function shape(ctx, fill, stroke, width, path) {
  ctx.beginPath();
  path();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function ellipse(ctx, x, y, rx, ry, fill, stroke, width = 2) {
  shape(ctx, fill, stroke, width, () => ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2));
}

function box(ctx, x, y, w, h, radius, fill, stroke, width = 2) {
  shape(ctx, fill, stroke, width, () => ctx.roundRect(x, y, w, h, radius));
}

function line(ctx, points, color, width) {
  shape(ctx, null, color, width, () => {
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
  });
}

function polygon(ctx, points, fill, stroke, width = 2) {
  shape(ctx, fill, stroke, width, () => {
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
  });
}

function gloss(ctx, top, bottom, y, height) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  return gradient;
}

function sprig(ctx, x, y, angle, length, light = '#a6e975') {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  shape(ctx, gloss(ctx, light, '#37854f', -10, 20), P.ink, 2, () => {
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(length * 0.56, -18, length, -2);
    ctx.quadraticCurveTo(length * 0.63, 13, 0, 0);
  });
  line(ctx, [[1, 0], [length * 0.72, -2]], '#267347', 1.3);
  ctx.restore();
}

function plantSprite(ctx, seed, clock, flinch = 0, age = 1) {
  const color = SEEDS[seed].color;
  const wobble = Math.sin(clock * 3) * 0.075;
  const growth = Math.min(1, 0.52 + age * 3);
  ellipse(ctx, 0, 2, 28, 8, '#193b3690');
  ctx.save();
  ctx.scale(growth, growth);
  ctx.rotate(wobble);
  sprig(ctx, -1, -6, -2.7, 29);
  sprig(ctx, 2, -5, -0.28, 31);
  if (seed === 'bramble') {
    box(ctx, -28, -48, 56, 49, 11, gloss(ctx, '#e0a06a', '#76523c', -48, 49), P.ink, 3);
    for (const x of [-17, 0, 17]) {
      polygon(ctx, [[x - 8, -40], [x, -61], [x + 8, -40]], '#ffc894', P.ink);
      box(ctx, x - 3, -32, 6, 24, 3, '#553d38');
    }
    box(ctx, -29, -27, 58, 8, 4, '#436347', P.ink);
    for (const x of [-19, 19]) ellipse(ctx, x, -23, 2, 2, '#f4d7a5');
  } else {
    line(ctx, [[0, -4], [-4, -18], [0, -36]], P.ink, 11);
    line(ctx, [[0, -4], [-4, -18], [0, -36]], '#6ec15e', 6);
    ctx.translate(flinch * -26, -36);
    if (seed === 'lantern') {
      const light = ctx.createRadialGradient(0, -7, 4, 0, -7, 35);
      light.addColorStop(0, '#ffde6daa');
      light.addColorStop(1, '#ffde6d00');
      ellipse(ctx, 0, -7, 35, 35, light);
      for (const angle of [-0.85, 0, 0.85]) {
        ctx.save();
        ctx.rotate(angle);
        ellipse(ctx, 0, -9, 11, 22, gloss(ctx, '#fff2a2', color, -31, 44), '#774336', 2);
        ctx.restore();
      }
      ellipse(ctx, 0, -6, 10, 11, '#fff6c9', '#b16d40', 2);
      ellipse(ctx, -3, -10, 3, 5, '#fffef0');
      sprig(ctx, 1, 7, -0.18, 24, '#d5f78a');
      sprig(ctx, -1, 8, -2.9, 24, '#d5f78a');
    } else if (seed === 'poppy') {
      for (let i = 0; i < 6; i += 1) {
        const angle = i * Math.PI / 3;
        ellipse(ctx, Math.cos(angle) * 15, Math.sin(angle) * 15 - 3, 12, 12,
          gloss(ctx, '#ffa173', '#c94251', -24, 48), '#702b3a', 2);
      }
      ellipse(ctx, 0, -4, 12, 12, age < 0.48 || Math.sin(clock * 40) > 0 ? '#fff1a5' : color, '#702b3a');
      line(ctx, [[-2, -6], [2, -10], [1, -4], [5, -5], [0, 2]], '#94365a', 2);
    } else if (seed === 'mist') {
      ellipse(ctx, -5, -12, 17, 19, gloss(ctx, '#effffd', '#45b5cb', -30, 38), P.ink, 2.5);
      polygon(ctx, [[-14, -14], [11, -22], [26, -6], [10, 6], [-12, 4]], color, P.ink, 2.5);
      ellipse(ctx, 14, -8, 7, 8, '#307987', '#dbffff');
      line(ctx, [[-11, -20], [-5, -25], [4, -22]], '#f6ffff', 2);
      sprig(ctx, -8, 8, -2.8, 19, '#aeebff');
    } else {
      const clover = seed === 'clover';
      ellipse(ctx, -6, -5, 21, 22, gloss(ctx, clover ? '#fbd4ff' : '#eafc96', clover ? '#9a51a2' : '#5caa52', -29, 45), P.ink, 2.8);
      const ports = clover ? [-14, 1] : [-7];
      for (const y of ports) {
        box(ctx, -4, y - 6, 29, 13, 6, color, P.ink);
        ellipse(ctx, 24, y, 5, 7, '#344c49', '#fcf8d4', 1.8);
      }
      line(ctx, [[-17, -17], [-11, -23], [-4, -22]], '#f7ffe3', 2);
      sprig(ctx, -9, 7, -2.6, 20, clover ? '#e9aeef' : '#caee79');
    }
  }
  ctx.restore();
}

function robotSprite(ctx, robot, clock) {
  const { kind, slow, flash, bite } = robot;
  const config = ENEMIES[kind];
  const stride = clock * (kind === 'dash' ? 15 : 8);
  const bob = Math.sin(stride) * (bite > 0 ? 1 : 3);
  ellipse(ctx, 0, 3, 31, 9, '#172c3390');
  if (kind === 'beacon' && !slow) {
    const pulse = Math.sin(clock * 4) * 0.5 + 0.5;
    ellipse(ctx, 0, 2, 34 + pulse * 16, 10 + pulse * 5, null, '#ffe29988', 2 - pulse);
  }
  ctx.save();
  ctx.translate(0, bob);
  ctx.rotate(Math.sin(stride) * 0.085 + (bite > 0 ? -0.17 : 0));
  for (const [index, x] of [-14, 16].entries()) {
    const offset = Math.sin(stride + index * Math.PI) * 5;
    line(ctx, [[x, -19], [x + offset, -4]], '#283c44', 10);
    box(ctx, x + offset - 12, -8, 20, 9, 3, '#4c6b70', P.ink);
  }
  const armor = gloss(ctx, flash > 0 ? '#fff9d5' : slow ? '#d7ffff' : config.color, '#34586a', -49, 55);
  box(ctx, -23, -44, 46, 32, 8, armor, P.ink, 3);
  box(ctx, 15, -42, 14, 23, 4, '#527587', P.ink, 2.5);
  line(ctx, [[-16, -35], [-24, -25], [-34, -29]], '#263e42', 7);
  ellipse(ctx, -33, -29, 7, 6, armor, P.ink);
  if (kind === 'tank') {
    box(ctx, -28, -65, 56, 26, 5, armor, P.ink, 3);
    line(ctx, [[-20, -61], [19, -61]], '#e3e9ff', 2);
  } else {
    polygon(ctx, [[-24, -50], [-28, -69], [-11, -62], [10, -64], [27, -72], [23, -48]], armor, P.ink, 2.5);
  }
  box(ctx, -29, -60, 57, 23, 9, '#263940', P.ink, 3);
  const eye = slow ? '#9cfaff' : kind === 'visor' ? '#adffd9' : '#ffe184';
  box(ctx, -24, -54, 38, 9, 4, '#101f29');
  for (const x of [-17, 2]) box(ctx, x, -53, 8, 6, 2, eye);
  polygon(ctx, [[-23, -36], [-14, -41], [-9, -36], [-16, -31]], '#cadae1', P.ink);
  for (const x of [-4, 7, 18]) ellipse(ctx, x, -24, 2, 2, x === 7 ? eye : '#b4c9c9');
  if (kind === 'visor') {
    box(ctx, -28, -56, 48, 15, 6, '#64ddba61', '#96e1bd', 1.5);
  } else if (kind === 'tank') {
    box(ctx, -31, -44, 39, 11, 2, '#8d9fbe', P.ink);
    for (const x of [-25, -16, -7]) line(ctx, [[x, -41], [x - 3, -36]], '#364c69', 2);
  } else if (kind === 'dash') {
    line(ctx, [[8, -63], [25, -82]], '#f7aac8', 3);
    line(ctx, [[19, -62], [37, -75]], '#f7aac8', 3);
  } else if (kind === 'beacon') {
    line(ctx, [[19, -45], [27, -94]], '#253944', 3);
    polygon(ctx, [[26, -93], [51, -87 + Math.sin(clock * 8) * 4], [26, -77]], '#ffcf69', P.ink);
    ellipse(ctx, 27, -94, 4, 4, '#fff1ae', P.ink, 1);
  }
  ctx.restore();
}

function drawSun(ctx, x, y, time, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const haze = ctx.createRadialGradient(0, 0, 2, 0, 0, 34);
  haze.addColorStop(0, '#fff3af');
  haze.addColorStop(0.48, '#ffd26888');
  haze.addColorStop(1, '#ffd26800');
  ellipse(ctx, 0, 0, 34, 34, haze);
  ctx.rotate(time * 0.45);
  for (let i = 0; i < 8; i += 1) {
    ctx.rotate(Math.PI / 4);
    line(ctx, [[0, -15], [0, -19]], '#fff2a4', 2);
  }
  ellipse(ctx, 0, 0, 11, 11, gloss(ctx, '#fff9c6', '#ffb24d', -11, 22), '#fff1ab', 2);
  ellipse(ctx, -3, -4, 3, 3, '#fffef1');
  ctx.restore();
}

function drawSweeper(ctx, time, moving) {
  ellipse(ctx, 0, 3, 29, 8, '#1e362c80');
  for (const x of [-16, 16]) {
    ellipse(ctx, x, -4, 9, 9, '#213538', '#0f2026');
    ellipse(ctx, x, -4, 4, 4, '#7a9291');
  }
  box(ctx, -24, -22, 47, 15, 6, gloss(ctx, '#f8daa3', '#af7943', -22, 15), P.ink);
  box(ctx, -17, -34, 24, 16, 4, '#31827b', P.ink);
  line(ctx, [[-12, -33], [-22, -44], [-31, -43]], '#203b40', 3);
  box(ctx, 7, -23, 23, 13, 5, '#ea925e', P.ink);
  for (let i = 0; i < 3; i += 1) {
    const y = -17 + i * 3;
    line(ctx, [[14, y], [25 + (moving ? Math.sin(time * 50 + i) * 3 : 0), y]], '#ffedba', 1.4);
  }
}

const effects = {
  plant: [11, '#ebe194', 100], dig: [13, '#c69c61', 90], bite: [6, '#f7d6a4', 75],
  hit: [8, '#ddf59b', 125], break: [19, '#eccba6', 175], blast: [35, '#ff9972', 260],
  collect: [15, '#ffe295', 125], sweep: [18, '#efe0af', 160],
  bloom: [6, '#ffe390', 64], fire: [4, '#dff2b7', 85], arrival: [5, '#ffdda5', 55],
  victory: [40, '#f1da82', 210],
};

export class Renderer {
  constructor(canvas) {
    this.ctx = canvas.getContext('2d');
    this.canvas = canvas;
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  findSun(game, x, y, time) {
    for (let i = game.suns.length - 1; i >= 0; i -= 1) {
      const orb = game.suns[i];
      const point = orbPoint(orb, time);
      if (Math.hypot(x - point.x, y - point.y) < 34) return orb.id;
    }
    return null;
  }

  ingest(events, time) {
    for (const event of events) {
      const point = at(event.row, event.x);
      const { type } = event;
      if (type === 'deny') this.popups.push({ ...point, y: point.y - 29, label: 'Unavailable', color: P.cream, age: 0 });
      if (type === 'collect') {
        Object.assign(point, orbPoint(event.orb, time));
        this.popups.push({ ...point, y: point.y - 17, label: '+' + event.value, color: '#fff2ae', age: 0 });
      }
      if (type === 'blast' || type === 'sweep') {
        this.shake = reduced.matches ? 0 : 0.4;
        this.particles.push({ x: point.x, y: point.y - 25, ring: true, age: 0, ttl: 0.48, color: '#ffe7a8', radius: type === 'blast' ? 128 : 74 });
      }
      if (!effects[type]) continue;
      const [count, color, speed] = effects[type];
      for (let i = 0; i < (reduced.matches ? 3 : count); i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const force = speed * (0.3 + Math.random() * 0.7);
        this.particles.push({ x: point.x, y: point.y - 18, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force - 26,
          age: 0, ttl: 0.24 + Math.random() * 0.48, color: event.color || color, radius: 1.6 + Math.random() * 3.8 });
      }
    }
  }

  update(dt) {
    this.shake = Math.max(0, this.shake - dt);
    for (const particle of this.particles) {
      particle.age += dt;
      if (particle.ring) continue;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 180;
    }
    for (const popup of this.popups) popup.age += dt;
    this.particles = this.particles.filter(particle => particle.age < particle.ttl);
    this.popups = this.popups.filter(popup => popup.age < 0.85);
  }

  board(ctx, fallback, hover, seed) {
    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col < COLS; col += 1) {
        const corners = [[row - 0.5, col], [row - 0.5, col + 1], [row + 0.5, col + 1], [row + 0.5, col]]
          .map(([r, c]) => {
            const p = at(r, c * TILE);
            return [p.x, p.y];
          });
        const active = hover?.row === row && hover.col === col;
        const tone = (row + col) % 2;
        const fill = active ? (seed === 'shovel' ? '#ff94724d' : '#ffecab55') : fallback ? P.grass[tone] : tone ? '#1b493330' : '#f3f8b517';
        polygon(ctx, corners, fill, active ? '#fff2ad' : '#e2f5bb52', active ? 2.5 : 1.15);
      }
      const point = at(row, EDGE + 28);
      box(ctx, point.x - 6, point.y - 23, 12, 5, 2, '#f6e3a2');
    }
  }

  draw(game, time, hover) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    const fallback = !this.background.complete || !this.background.naturalWidth;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (fallback) {
      ctx.fillStyle = gloss(ctx, '#85ced7', '#2c5e43', 0, HEIGHT);
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    } else {
      ctx.drawImage(this.background, 0, 0, WIDTH, HEIGHT);
    }
    ctx.fillStyle = gloss(ctx, '#163a3b9c', '#163a3b00', 0, 220);
    ctx.fillRect(0, 0, WIDTH, 220);
    if (game.stage >= 5) {
      ctx.fillStyle = gloss(ctx, game.stage === 5 ? '#a64d3c50' : '#32396f66', '#30476016', 20, HEIGHT);
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    ctx.save();
    if (this.shake > 0) ctx.translate(Math.sin(time * 95) * this.shake * 12, Math.cos(time * 70) * this.shake * 7);
    this.board(ctx, fallback, hover, game.selected);
    if (title) this.demo(ctx, time);
    else {
      for (let row = 0; row < ROWS; row += 1) {
        const sweeper = game.sweepers[row];
        if (sweeper.state !== 'spent') this.sprite(ctx, at(row, sweeper.x), drawSweeper, time, sweeper.state === 'running');
        const entities = [...game.plants.filter(entity => entity.row === row), ...game.enemies.filter(entity => entity.row === row)];
        entities.sort((a, b) => a.x - b.x);
        for (const entity of entities) {
          const point = at(row, entity.x);
          if (entity.seed) this.sprite(ctx, point, plantSprite, entity.seed, time + entity.x, entity.flinch, entity.age);
          else this.sprite(ctx, point, robotSprite, entity, entity.age);
        }
        if (hover?.row === row && SEEDS[game.selected] && !game.plants.some(p => p.row === row && p.col === hover.col)) {
          ctx.save();
          ctx.globalAlpha = 0.48;
          this.sprite(ctx, at(row, (hover.col + 0.5) * TILE), plantSprite, game.selected, time);
          ctx.restore();
        }
      }
      for (const shot of game.shots) {
        const { x, y, scale } = at(shot.row, shot.x);
        line(ctx, [[x - 18 * scale, y - 36 * scale], [x, y - 36 * scale]], shot.color + '88', 4 * scale);
        ellipse(ctx, x, y - 36 * scale, 6 * scale, 4 * scale, shot.color, '#f9ffe0', 1.3);
      }
      for (const orb of game.suns) {
        const { x, y } = orbPoint(orb, time);
        drawSun(ctx, x, y, time + orb.id, orb.ttl - orb.age < 2 ? 0.86 + Math.sin(time * 22) * 0.13 : 1);
      }
    }
    for (const particle of this.particles) {
      const t = particle.age / particle.ttl;
      ctx.globalAlpha = 1 - t;
      if (particle.ring) ellipse(ctx, particle.x, particle.y, 10 + t * particle.radius, 5 + t * particle.radius * 0.52, null, particle.color, 4 * (1 - t) + 1);
      else ellipse(ctx, particle.x, particle.y, particle.radius * (1 - t * 0.6), particle.radius * 0.62, particle.color);
    }
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, (0.85 - popup.age) * 4);
      ctx.textAlign = 'center';
      ctx.font = '800 19px system-ui';
      ctx.strokeStyle = '#22312b';
      ctx.lineWidth = 4;
      ctx.strokeText(popup.label, popup.x, popup.y - 39 * popup.age);
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.label, popup.x, popup.y - 39 * popup.age);
    }
    ctx.restore();
    ctx.fillStyle = gloss(ctx, '#132b2b00', '#132b2b7a', 643, 77);
    ctx.fillRect(0, 643, WIDTH, 77);
  }

  sprite(ctx, point, painter, ...args) {
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.scale(point.scale, point.scale);
    painter(ctx, ...args);
    ctx.restore();
  }

  demo(ctx, time) {
    const tint = STAGES[this.previewStage ?? 0].hue;
    const glow = ctx.createRadialGradient(918, 342, 4, 918, 342, 275);
    glow.addColorStop(0, tint + '48');
    glow.addColorStop(1, tint + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(560, 73, 720, 620);
    const tram = (offset, duration) => Math.sin(time / duration + offset) * 35;
    for (let row = 0; row < ROWS; row += 1) {
      const plant = ['lantern', 'mist', 'thorn', 'clover', 'bramble'][row];
      this.sprite(ctx, at(row, 280 + (row % 2) * 115), plantSprite, plant, time + row);
      if (row !== 0) this.sprite(ctx, at(row, 720 + (row % 3) * 72 + tram(row, 2)), robotSprite,
        { kind: ['scout', 'dash', 'beacon', 'visor', 'tank'][row] }, time + row);
    }
    this.sprite(ctx, at(4, 510), plantSprite, 'poppy', time + 2, 0, 0.5);
    for (const [x, y, phase] of [[775, 337, 0], [867, 250, 2], [1001, 419, 1], [676, 516, 3]]) {
      drawSun(ctx, x + Math.sin(time + phase) * 9, y + Math.sin(time * 1.6 + phase) * 10, time + phase, 0.85);
    }
    for (let i = 0; i < 20; i += 1) {
      const x = 523 + (i * 97 + time * (4 + i % 3)) % 737;
      const y = 167 + (i * 43) % 427 + Math.sin(time + i) * 10;
      ellipse(ctx, x, y, 1 + i % 3 * 0.55, 1 + i % 3 * 0.55, '#fff5b7' + (i % 2 ? 'a0' : '60'));
    }
  }
}

export function drawCardIcon(canvas, seed) {
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / 64, canvas.height / 64);
  ctx.translate(32, 58);
  if (seed === 'shovel') {
    ctx.rotate(0.45);
    box(ctx, -8, -54, 16, 12, 4, '#f6bd75', P.ink);
    line(ctx, [[0, -45], [0, -19]], P.ink, 8);
    line(ctx, [[0, -45], [0, -19]], '#e7a967', 4);
    polygon(ctx, [[-11, -23], [11, -23], [8, -8], [0, -2], [-8, -8]], '#a8ded0', P.ink, 2.5);
    line(ctx, [[0, -20], [0, -8]], '#e8ffeb', 2);
  } else {
    ctx.scale(0.76, 0.76);
    plantSprite(ctx, seed, 0);
  }
}
