import { CAPACITY, HEIGHT, PALETTE, WIDTH, trayBox } from './config.js';
import { transferCount } from './game.js';

const GRID = 171;
const TAU = Math.PI * 2;
const INK = '#f8dfbb';
const GOLD = '#ffc978';
const MUTED = '#d0aeb0';
const FONT = 'system-ui, sans-serif';

function round(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function ellipse(ctx, x, y, w, h, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, coords, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(coords[0], coords[1]);
  for (let i = 2; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function gradient(ctx, x, y, endX, endY, stops) {
  const paint = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function label(ctx, value, x, y, size, color = INK, weight = 600, align = 'center') {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function wool(ctx, x, y, radius, color, tilt = 0, tail = false) {
  const { light, mid, dark } = PALETTE[color];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ellipse(ctx, 0, radius * .71, radius * 1.05, radius * .34, '#130a21a8');
  if (tail) {
    ctx.beginPath();
    ctx.moveTo(radius * .5, radius * .53);
    ctx.bezierCurveTo(radius * 1.92, radius * 1.33, radius * .15, radius * 1.48, radius * 1.74, radius * 1.74);
    ctx.lineCap = 'round';
    ctx.strokeStyle = dark;
    ctx.lineWidth = radius * .13;
    ctx.stroke();
    ctx.strokeStyle = mid;
    ctx.lineWidth = radius * .055;
    ctx.stroke();
  }
  const body = ctx.createRadialGradient(-radius * .38, -radius * .5, 0, 0, radius * .18, radius * 1.15);
  body.addColorStop(0, light);
  body.addColorStop(.42, mid);
  body.addColorStop(1, dark);
  ellipse(ctx, 0, 0, radius, radius * .84, body);
  ctx.clip();
  ctx.lineCap = 'round';
  for (let strand = -3; strand <= 3; strand++) {
    const dy = strand * radius * .225;
    ctx.beginPath();
    ctx.moveTo(-radius * 1.04, dy + radius * .4);
    ctx.bezierCurveTo(-radius * .4, dy - radius * .24, radius * .3, dy - radius * .6, radius * 1.06, dy - radius * .32);
    ctx.strokeStyle = dark;
    ctx.lineWidth = radius * .19;
    ctx.globalAlpha = .47;
    ctx.stroke();
    ctx.translate(0, -radius * .07);
    ctx.strokeStyle = light;
    ctx.lineWidth = radius * .075;
    ctx.globalAlpha = .64;
    ctx.stroke();
    ctx.translate(0, radius * .07);
  }
  ctx.globalAlpha = .3;
  for (let fiber = -2; fiber <= 2; fiber++) {
    const dx = fiber * radius * .13;
    ctx.beginPath();
    ctx.moveTo(dx - radius * .55, -radius);
    ctx.quadraticCurveTo(dx + radius * .55, -radius * .45, dx + radius * .83, radius);
    ctx.strokeStyle = fiber % 2 ? light : dark;
    ctx.lineWidth = radius * .05;
    ctx.stroke();
  }
  ctx.restore();
}

function stitch(ctx, x, y, size, color, glow = 0) {
  const { light, mid, dark } = PALETTE[color];
  round(ctx, x + 1, y + 1.4, size - 1, size - 1, 3, dark);
  round(ctx, x + 1, y + .4, size - 2, size - 2.1, 3, mid);
  ctx.lineCap = 'round';
  ctx.globalAlpha = .96;
  for (let strand = 0; strand < 3; strand++) {
    const offset = strand * size * .17;
    line(ctx, [x + size * .2 + offset, y + size * .64, x + size * .53 + offset, y + size * .23], light, size * .078);
    line(ctx, [x + size * .25 + offset, y + size * .78, x + size * .52 + offset, y + size * .42], dark, size * .05);
  }
  ctx.globalAlpha = 1;
  if (glow > 0) round(ctx, x + 1, y + 1, size - 2, size - 2, 3, `rgba(255,242,197,${glow})`);
}

function clothPattern(ctx) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 6;
  const fiber = tile.getContext('2d');
  line(fiber, [0, 1, 6, 1], '#fff0d115');
  line(fiber, [1, 0, 1, 6], '#25152c32');
  line(fiber, [4, 0, 4, 6], '#fff0d112');
  line(fiber, [0, 4, 6, 4], '#25152c28');
  return ctx.createPattern(tile, 'repeat');
}

function slotPosition(box, slot) {
  return { x: box.x + box.width / 2 + (slot - 1) * (box.width / 3.6), y: box.y + 24 };
}

export class YarnRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.cloth = clothPattern(this.ctx);
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.clear();
  }

  clear() {
    this.sparks = [];
    this.popups = [];
    this.reveals = new Map();
    this.flight = null;
    this.shake = null;
    this.blocked = null;
  }

  event(event, game, now) {
    if (!event) return;
    if (event.type === 'undo') this.clear();
    if (event.type === 'blocked') this.blocked = { index: event.index, now };
    if (event.type !== 'move' && event.type !== 'stitch') return;
    const fromBox = trayBox(event.from, game.trays.length);
    const toBox = trayBox(event.to, game.trays.length);
    this.flight = { ...event, now, fromBox, toBox, remaining: game.trays[event.from].length };
    if (event.type !== 'stitch') return;

    if (this.reduceMotion.matches) return;
    const launch = slotPosition(toBox, 1);
    const delay = .22;
    event.cells.forEach((cell, index) => {
      const arrival = now + delay + index * .012;
      this.sparks.push({
        x: launch.x, y: launch.y,
        endX: 195 - GRID / 2 + (cell % 9 + .5) * (GRID / 9),
        endY: 283 - GRID / 2 + (Math.floor(cell / 9) + .5) * (GRID / 9),
        color: event.color, start: arrival, duration: .39,
      });
      this.reveals.set(cell, arrival + .39);
    });
    this.popups.push({ x: launch.x, y: launch.y, points: event.points, combo: event.combo, start: now });
    this.shake = { now, power: Math.min(3.6, 1.4 + event.combo * .5) };
  }

  draw(game, now, focus) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    this.background(now);
    const quiet = this.reduceMotion.matches;
    const title = game.phase === 'ready';
    ctx.save();
    const impulse = this.shake ? Math.max(0, 1 - (now - this.shake.now) * 4) : 0;
    if (!quiet && impulse) ctx.translate(Math.sin(now * 110) * impulse * this.shake.power, Math.cos(now * 97) * impulse * this.shake.power * .4);
    if (title) {
      this.titleArt(game, quiet ? 0 : now);
    } else {
      this.hoop(game, 195, 283, 139, false, now);
      this.drawProgress(game);
      game.trays.forEach((tray, index) => this.drawTray(game, tray, index, now, focus));
      if (!quiet) this.drawEffects(now);
    }
    ctx.restore();
  }

  background(now) {
    const ctx = this.ctx;
    ctx.fillStyle = gradient(ctx, 0, 0, 120, HEIGHT, [[0, '#302039'], [.52, '#4c2a43'], [1, '#21172f']]);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.backdrop.naturalWidth) {
      const scale = Math.max(WIDTH / this.backdrop.naturalWidth, HEIGHT / this.backdrop.naturalHeight);
      const w = this.backdrop.naturalWidth * scale;
      const h = this.backdrop.naturalHeight * scale;
      ctx.globalAlpha = .24;
      ctx.drawImage(this.backdrop, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const glimmer = ctx.createRadialGradient(197, 340, 20, 195, 366, 370);
    glimmer.addColorStop(0, '#e4856155');
    glimmer.addColorStop(.56, '#995d5033');
    glimmer.addColorStop(1, '#22152ba2');
    ctx.fillStyle = glimmer;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = this.cloth;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const dustTime = this.reduceMotion.matches ? 0 : now;
    for (let mote = 0; mote < 24; mote++) {
      const x = 14 + (mote * 107) % 362 + Math.sin(dustTime * .43 + mote) * 6;
      const y = 91 + (mote * 61) % 562 + Math.cos(dustTime * .6 + mote) * 8;
      const alpha = .13 + (1 + Math.sin(mote + dustTime)) * .12;
      ellipse(ctx, x, y, mote % 5 === 0 ? 1.5 : .7, mote % 5 === 0 ? 1.5 : .7, `rgba(255,204,145,${alpha})`);
    }
  }

  titleArt(game, time) {
    const ctx = this.ctx;
    const hover = Math.sin(time * 1.6) * 3.5;
    const colors = Object.keys(game.patches);
    ellipse(ctx, 196, 493, 158, 23, '#1b10256e');
    ctx.save();
    ctx.translate(195, 361 + hover);
    ctx.rotate(-.064);
    this.hoop(game, 0, 0, 135, true, time);
    ctx.restore();
    wool(ctx, 77, 459, 43, colors[1], -.38, true);
    wool(ctx, 309, 452, 35, colors[2], .45, true);
    wool(ctx, 278, 486, 23, colors[0], -.38, true);
    wool(ctx, 104, 487, 21, colors.at(-1), .35);
    ctx.save();
    ctx.translate(319, 282);
    ctx.rotate(.37);
    round(ctx, 0, -47, 4, 102, 2, gradient(ctx, 0, 0, 4, 0, [[0, '#94554b'], [.5, '#ffe8b5'], [1, '#be7951']]));
    round(ctx, 1.15, -43, 1.7, 9, 1, '#5e3948');
    ctx.restore();
  }

  hoop(game, x, y, radius, preview, now) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.shadowColor = '#1b1025bb';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 14;
    ellipse(ctx, 0, 0, radius, radius, '#58313a');
    ctx.shadowColor = 'transparent';

    const maple = gradient(ctx, -radius, -radius, radius * .65, radius, [
      [0, '#ffe4ae'], [.21, '#e5ad69'], [.53, '#a75b41'], [.72, '#d89356'], [1, '#573245'],
    ]);
    ellipse(ctx, 0, -2, radius, radius - 2, maple);
    ellipse(ctx, 0, -2, radius - 4, radius - 6, '#6c413d');
    ellipse(ctx, 0, -1, radius - 6, radius - 8, maple);
    ellipse(ctx, 0, 0, radius - 12, radius - 12, '#633c41');
    const cloth = gradient(ctx, 0, -radius, 0, radius, [[0, '#f1cfad'], [.45, '#deb192'], [1, '#ab766c']]);
    ellipse(ctx, 0, 0, radius - 15, radius - 15, cloth);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = this.cloth;
    ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
    const inset = radius - 21;
    ctx.beginPath();
    ctx.arc(0, 0, inset, 0, TAU);
    ctx.setLineDash([2, 3]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#76474776';
    ctx.stroke();
    ctx.setLineDash([]);

    const size = preview ? 18.6 : GRID / 9;
    const edge = -size * 4.5;
    game.level.art.forEach((row, rowIndex) => [...row].forEach((color, column) => {
      const cell = rowIndex * row.length + column;
      if (color === '.') return;
      const px = edge + column * size;
      const py = edge + rowIndex * size;
      const at = this.reveals.get(cell) ?? -Infinity;
      if (preview || (game.cells.has(cell) && (at <= now || this.reduceMotion.matches))) {
        stitch(ctx, px, py, size, color, this.reduceMotion.matches ? 0 : Math.max(0, .62 - (now - at) * 1.4));
      } else {
        round(ctx, px + 1, py + 1, size - 2, size - 2, 3, '#75495632');
        line(ctx, [px + size * .39, py + size * .59, px + size * .61, py + size * .39], '#f1c8a288', 1.5);
      }
    }));
    ctx.restore();

    const brass = gradient(ctx, 0, -radius - 18, 0, -radius + 4, [[0, '#fff0b7'], [.4, '#e7ab70'], [1, '#794747']]);
    round(ctx, -19, -radius - 9, 38, 7, 3, '#623645');
    round(ctx, -12, -radius - 13, 8, 17, 2, brass);
    round(ctx, 4, -radius - 13, 8, 17, 2, brass);
    round(ctx, -23, -radius - 12, 47, 5, 2, brass);
    line(ctx, [-19, -radius - 10, 19, -radius - 10], '#fff0b58c');
    ctx.restore();
  }

  drawProgress(game) {
    const ctx = this.ctx;
    label(ctx, 'TAPESTRY', 28, 446, 10, INK, 750, 'left');
    label(ctx, `${game.stitches} / ${game.total} patches`, 362, 446, 11, MUTED, 650, 'right');
    round(ctx, 28, 458, 334, 5, 3, '#241729a0');
    const width = 334 * game.stitches / game.total;
    if (width) round(ctx, 28, 458, width, 5, 3, gradient(ctx, 28, 0, 362, 0, [[0, '#ec8d7b'], [1, '#ffd489']]));
  }

  drawTray(game, tray, index, now, focus) {
    const ctx = this.ctx;
    const box = trayBox(index, game.trays.length);
    const { x, y, width, height } = box;
    const selected = game.selected === index;
    const eligible = game.selected !== null && transferCount(game.trays, game.selected, index);
    const blockAge = this.blocked?.index === index ? now - this.blocked.now : 1;
    const warning = blockAge < .25 && !this.reduceMotion.matches;
    ctx.save();
    if (warning) ctx.translate(Math.sin(blockAge * 65) * 3 * (1 - blockAge * 4), 0);
    ctx.shadowColor = '#180f23a6';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 4;
    round(ctx, x, y, width, height, 13, selected ? '#ffd485' : warning ? '#d48786' : eligible ? '#c88873' : '#a37a7b');
    ctx.shadowColor = 'transparent';
    round(ctx, x + 1, y + 1, width - 2, height - 3, 12, gradient(ctx, x, y, x, y + height, [
      [0, selected ? '#9c605d' : eligible ? '#805362' : '#684958'],
      [1, selected ? '#523647' : '#3c2a42'],
    ]));
    round(ctx, x + 6, y + 9, width - 12, 30, 10, '#2f203481');
    if (focus === index) {
      ctx.strokeStyle = '#fff1c4';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x - 3, y - 3, width + 6, height + 6, 15);
      ctx.stroke();
    }
    const flight = this.flight;
    const hide = !this.reduceMotion.matches && flight?.to === index && flight.type === 'move' && now - flight.now < .22;
    for (let slot = 0; slot < CAPACITY; slot++) {
      const pos = slotPosition(box, slot);
      const color = hide && slot >= flight.start ? null : tray[slot];
      const top = slot === tray.length - 1;
      if (color) wool(ctx, pos.x, pos.y - (selected && top ? 5 : 0), width < 85 ? 10.3 : 12.2, color, (slot - 1) * -.18);
      else ellipse(ctx, pos.x, pos.y, 2.15, 2.15, eligible ? '#edb6a0ba' : '#bd8f9980');
    }
    ctx.restore();
  }

  drawEffects(now) {
    const ctx = this.ctx;
    const f = this.flight;
    if (f && now - f.now < .22) {
      const progress = (now - f.now) / .22;
      for (let n = 0; n < f.count; n++) {
        const from = slotPosition(f.fromBox, f.remaining + n);
        const to = slotPosition(f.toBox, f.start + n);
        wool(ctx, from.x + (to.x - from.x) * progress, from.y + (to.y - from.y) * progress - Math.sin(progress * Math.PI) * 28,
          f.toBox.width < 85 ? 10.3 : 12.2, f.color, progress * 1.1);
      }
    }
    this.sparks = this.sparks.filter(spark => now - spark.start < spark.duration + .35);
    this.sparks.forEach(spark => {
      const progress = (now - spark.start) / spark.duration;
      if (progress < 0) return;
      const color = PALETTE[spark.color];
      if (progress <= 1) {
        const x = spark.x + (spark.endX - spark.x) * progress + Math.sin(progress * Math.PI) * 31;
        const y = spark.y + (spark.endY - spark.y) * progress;
        line(ctx, [x - 8, y + 14, x - 3, y + 8, x, y], color.mid, 1.8);
        ellipse(ctx, x, y, 2.8, 2.8, color.light);
      } else {
        const age = (progress - 1) * spark.duration / .35;
        ctx.globalAlpha = 1 - age;
        for (let n = 0; n < 4; n++) {
          const angle = n * TAU / 4 + spark.endX;
          ellipse(ctx, spark.endX + Math.cos(angle) * age * 18, spark.endY + Math.sin(angle) * age * 18, 1.8, 1.8, color.light);
        }
        ctx.globalAlpha = 1;
      }
    });
    this.popups = this.popups.filter(popup => now - popup.start < .9);
    this.popups.forEach(popup => {
      const age = now - popup.start;
      ctx.globalAlpha = Math.min(1, (1 - age / .9) * 1.7);
      ctx.shadowColor = '#25152c';
      ctx.shadowBlur = 6;
      label(ctx, `+${popup.points}${popup.combo > 1 ? `  ×${popup.combo}` : ''}`, popup.x, popup.y - 14 - 58 * age, 17, GOLD, 850);
      ctx.shadowColor = 'transparent';
      ctx.globalAlpha = 1;
    });
  }
}
