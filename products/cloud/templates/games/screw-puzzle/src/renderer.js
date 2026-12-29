import {
  WIDTH, HEIGHT, COLORS, BOLT_RADIUS, BOX_X, BOX_Y, BOX_WIDTH, BOX_HEIGHT, boxSlot, bufferSlot,
} from './config.js';

const TAU = Math.PI * 2;
const clamp = (value) => Math.min(1, Math.max(0, value));
const smooth = (v) => v * v * (3 - 2 * v);
const mix = (a, b, t) => a + (b - a) * t;
const MOTION = { flight: 0.39, impact: 0.32, seal: 0.54 };
const texture = new URL('../assets/bg.jpg', import.meta.url);

function rounded(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function gradient(ctx, y0, y1, ...colors) {
  const fill = ctx.createLinearGradient(0, y0, 0, y1);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function lettering(ctx, text, x, y, color = '#68503a', size = 10, center = false) {
  ctx.font = '700 ' + size + 'px ui-monospace, Menlo, Consolas, monospace';
  ctx.textAlign = center ? 'center' : 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function recess(ctx, x, y, radius, dark) {
  circle(ctx, x, y + 1, radius + 1);
  ctx.fillStyle = '#fff8';
  ctx.fill();
  circle(ctx, x, y, radius);
  ctx.fillStyle = gradient(ctx, y - radius, y + radius, dark, '#382321', '#624943');
  ctx.fill();
  circle(ctx, x, y + 1, radius * 0.43);
  ctx.fillStyle = '#251814a6';
  ctx.fill();
}

function bolt(ctx, x, y, color, radius, turn = 0, highlight = false) {
  const metal = COLORS[color];
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  const size = radius / BOLT_RADIUS;
  ctx.scale(size, size);
  if (highlight) {
    circle(ctx, 0, 0, 15);
    ctx.fillStyle = '#fff7d580';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff4ce';
    ctx.stroke();
  }
  circle(ctx, 0, 1.5, 11.3);
  ctx.shadowColor = '#342015a8';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = metal.ink;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  circle(ctx, 0, 0, 10.9);
  ctx.fillStyle = gradient(ctx, -11, 11, metal.light, metal.base, metal.ink);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#fff8';
  ctx.stroke();
  circle(ctx, 0, 0, 8.2);
  ctx.fillStyle = gradient(ctx, -8, 8, metal.base, metal.light, metal.base);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 9.5, -2.65, -1.1);
  ctx.lineWidth = 1.25;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#fffbd7ce';
  ctx.stroke();
  rounded(ctx, -5.5, -1.55, 11, 3.1, 1);
  ctx.fillStyle = '#fff7';
  ctx.fill();
  rounded(ctx, -5.4, -2.15, 10.8, 3.2, 1);
  ctx.fillStyle = metal.ink;
  ctx.fill();
  rounded(ctx, -1.6, -5, 3.2, 9.6, 0.85);
  ctx.fill();
  ctx.restore();
}

function outline(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
  ctx.closePath();
}

function acrylic(ctx, plate, game, pointer, demo) {
  if (plate.y > HEIGHT + 200) return;
  const { width, height, tint } = plate;
  const color = COLORS[tint];
  const w = width / 2;
  const h = height / 2;
  ctx.save();
  ctx.translate(plate.x, plate.y);
  ctx.rotate(plate.angle);
  ctx.lineJoin = 'round';
  ctx.save();
  ctx.translate(0, 4);
  outline(ctx, plate.outline);
  ctx.shadowColor = '#34211988';
  ctx.shadowBlur = 13;
  ctx.shadowOffsetY = 9;
  ctx.fillStyle = color.ink + 'a3';
  ctx.fill();
  ctx.restore();

  outline(ctx, plate.outline);
  ctx.fillStyle = gradient(ctx, -h, h, color.light + 'cc', color.glass + 'a8', color.base + 'c2');
  ctx.fill();
  ctx.strokeStyle = '#fff2ddc4';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = gradient(ctx, -h, h, '#fff9', '#ffffff08', '#0000');
  ctx.fillRect(-w, -h, width, height);
  ctx.save();
  ctx.rotate(0.38);
  ctx.fillStyle = '#fff4';
  ctx.fillRect(-w * 0.53, -h * 3, width * 0.21, height * 3);
  ctx.fillStyle = '#fff2';
  ctx.fillRect(-w * 0.01, -h * 3, width * 0.06, height * 3);
  ctx.restore();
  ctx.strokeStyle = '#fff4';
  ctx.lineWidth = 1;
  ctx.strokeRect(-w + 4, -h + 4, width - 8, height - 8);
  ctx.restore();

  for (const pin of plate.pins) {
    const exposed = !pin.removed && game.exposed(plate, pin);
    recess(ctx, pin.x, pin.y, 9, color.ink);
    if (pin.removed) continue;
    const hover = pointer && Math.hypot(pin.x - pointer.x, pin.y - pointer.y) < 18;
    if (!demo && !exposed && !game.armed) ctx.globalAlpha = 0.65;
    bolt(ctx, pin.x, pin.y, pin.color, BOLT_RADIUS, pin.id * 0.91, Boolean(hover && (exposed || game.armed)));
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = texture.href;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
  }

  reset() {
    this.flights = [];
    this.seals = [];
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.pointer = null;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(bounds.width * scale));
    this.canvas.height = Math.max(1, Math.round(bounds.height * scale));
  }

  burst(x, y, color, quantity, now, power = 115) {
    if (this.reduced) return;
    for (let i = 0; i < quantity; i++) {
      const angle = (i / quantity + Math.random() * 0.13) * TAU;
      const speed = power * (0.4 + Math.random() * 0.65);
      this.particles.push({
        x, y, color, start: now, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 41,
        life: 0.35 + Math.random() * 0.6, angle, size: 1.6 + Math.random() * 3.4,
      });
    }
  }

  event(event, now) {
    const start = now + (event.delay || 0);
    switch (event.type) {
      case 'flight':
        this.flights.push({ ...event, start });
        this.burst(event.from.x, event.from.y, COLORS[event.color].light, 7, start);
        break;
      case 'seal': {
        const x = BOX_X[event.column] + BOX_WIDTH / 2;
        this.seals.push({ ...event, start: start + MOTION.impact });
        this.burst(x, BOX_Y + 40, COLORS[event.box.color].light, 19, start + MOTION.impact, 155);
        this.popup('+100', x, BOX_Y + 22, start + MOTION.impact);
        break;
      }
      case 'drop':
        this.burst(event.x, event.y + 26, COLORS[event.color].light, 13, start + 0.12);
        this.shake = Math.max(this.shake, 0.16);
        break;
      case 'blocked':
        this.burst(event.x, event.y, '#fff3c8', 4, start);
        this.popup('Covered', event.x, event.y - 21, start);
        break;
      case 'hammer':
        this.burst(event.x, event.y, '#fff2ac', 18, start, 180);
        this.shake = 0.25;
        break;
      case 'full':
        this.popup('Buffer full', WIDTH / 2, 232, start);
        this.shake = 0.2;
        break;
      case 'no_magnet':
        this.popup('No exposed match', WIDTH / 2, 232, start);
        break;
      case 'jam':
        this.shake = 0.36;
        break;
      case 'victory':
        for (const [index, color] of Object.values(COLORS).entries()) {
          this.burst(53 + index * 71, 397 + index % 2 * 90, color.base, 18, start + 0.33 + index * 0.06, 229);
        }
        break;
    }
  }

  popup(text, x, y, start) {
    this.popups = this.popups.filter(popup => popup.text !== text || text === '+100');
    this.popups.push({ text, x, y, start });
  }

  backdrop() {
    const ctx = this.ctx;
    ctx.fillStyle = gradient(ctx, 0, HEIGHT, '#8b6c51', '#f0cd96', '#d7a873', '#7b5945');
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.background.complete && this.background.naturalWidth) {
      const scale = Math.max(WIDTH / this.background.width, HEIGHT / this.background.height);
      const w = this.background.width * scale;
      const h = this.background.height * scale;
      ctx.drawImage(this.background, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    }
    const shade = ctx.createRadialGradient(188, 337, 90, 195, 345, 372);
    shade.addColorStop(0, '#2d181500');
    shade.addColorStop(1, '#37201854');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  drawBox(column, box, now, hiddenCount = 0) {
    const ctx = this.ctx;
    const x = BOX_X[column];
    const metal = box && COLORS[box.color];
    rounded(ctx, x, BOX_Y + 4, BOX_WIDTH, BOX_HEIGHT, 12);
    ctx.shadowColor = '#492f25a6';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = metal ? metal.ink : '#795b498c';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    rounded(ctx, x, BOX_Y, BOX_WIDTH, BOX_HEIGHT, 12);
    ctx.fillStyle = metal
      ? gradient(ctx, BOX_Y, BOX_Y + BOX_HEIGHT, metal.light, metal.base, metal.ink)
      : '#b7927082';
    ctx.fill();
    ctx.strokeStyle = '#fff9';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    rounded(ctx, x + 5, BOX_Y + 26, BOX_WIDTH - 10, BOX_HEIGHT - 31, 8);
    ctx.fillStyle = metal ? metal.ink + 'a3' : '#70534561';
    ctx.fill();
    lettering(ctx, metal ? metal.label.toUpperCase() : 'PACKED', x + 13, BOX_Y + 15, metal ? '#281b23' : '#573b2d');
    for (let i = 0; i < 3; i++) {
      const slot = boxSlot(column, i);
      recess(ctx, slot.x, slot.y, 10.5, metal ? metal.ink : '#83644e');
      if (box && i < box.count - hiddenCount) bolt(ctx, slot.x, slot.y, box.color, 9.1, i * 0.91);
    }
  }

  trays(game, now) {
    const ctx = this.ctx;
    for (let column = 0; column < BOX_X.length; column++) {
      const seal = this.seals.find(value => value.column === column && now < value.start + MOTION.seal);
      const box = game.boxes[column];
      const elapsed = seal ? now - seal.start : 0;
      if (seal && elapsed >= 0) {
        const t = clamp(elapsed / MOTION.seal);
        ctx.save();
        ctx.translate((column === 0 ? -1 : 1) * 212 * t ** 2, -83 * t ** 2);
        ctx.rotate((column === 0 ? -1 : 1) * 0.14 * t);
        ctx.globalAlpha = 1 - smooth(t);
        this.drawBox(column, seal.box, now);
        ctx.restore();
        if (t < 0.2) continue;
      }
      const shown = seal && elapsed < 0 ? seal.box : box;
      const incoming = seal && elapsed >= 0;
      if (incoming) {
        const t = smooth(clamp((elapsed / MOTION.seal - 0.2) / 0.8));
        ctx.save();
        ctx.translate(0, -11 * (1 - t));
        ctx.globalAlpha = t;
      }
      const pending = this.flights.filter(flight => shown && flight.box === shown.id && now < flight.start + MOTION.impact);
      this.drawBox(column, shown, now, pending.length);
      if (incoming) ctx.restore();
    }

    const bufferCount = game.buffer.filter(Boolean).length;
    rounded(ctx, 33, 162, 324, 63, 14);
    ctx.fillStyle = gradient(ctx, 162, 225, '#ffebcbdf', '#b5825ad1');
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fce6cdbb';
    ctx.stroke();
    lettering(ctx, 'BUFFER', 47, 175, '#61432d');
    ctx.textAlign = 'right';
    ctx.fillText(bufferCount + ' / ' + game.capacity, 342, 175);
    for (let i = 0; i < game.capacity; i++) {
      const slot = bufferSlot(i);
      recess(ctx, slot.x, slot.y, 12, '#5f4437');
      const pending = this.flights.some(flight => flight.hole === i && now < flight.start + MOTION.impact);
      if (game.buffer[i] && !pending) bolt(ctx, slot.x, slot.y, game.buffer[i], 10, i);
    }
  }

  effects(now) {
    const ctx = this.ctx;
    for (const flight of this.flights) {
      const age = now - flight.start;
      if (age < 0 || age >= MOTION.impact) continue;
      const t = clamp(age / MOTION.impact);
      const travel = smooth(clamp((t - 0.24) / 0.76));
      const lift = this.reduced ? 0 : Math.sin(travel * Math.PI) * 39 + Math.sin(t * Math.PI) * 9;
      const x = mix(flight.from.x, flight.to.x, travel);
      const y = mix(flight.from.y, flight.to.y, travel) - lift;
      const radius = mix(11.1, 9.1, t) + Math.sin(t * Math.PI) * 3.8;
      if (!this.reduced && travel > 0 && travel < 0.94) {
        ctx.beginPath();
        ctx.moveTo(mix(flight.from.x, x, 0.86), mix(flight.from.y, y, 0.85));
        ctx.lineTo(x, y);
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.strokeStyle = COLORS[flight.color].light + 'b2';
        ctx.stroke();
      }
      bolt(ctx, x, y, flight.color, radius, this.reduced ? 0 : t * TAU * 2.15, t < 0.3);
    }
    for (const part of this.particles) {
      const age = now - part.start;
      if (age < 0 || age > part.life) continue;
      ctx.save();
      ctx.translate(part.x + age * part.vx, part.y + age * part.vy + 106 * age ** 2);
      ctx.rotate(part.angle + age * 7);
      ctx.globalAlpha = 1 - age / part.life;
      ctx.fillStyle = part.color;
      ctx.fillRect(-part.size / 2, -part.size / 2, part.size, part.size * 0.64);
      ctx.restore();
    }
    for (const popup of this.popups) {
      const age = now - popup.start;
      if (age < 0 || age > 0.82) continue;
      ctx.save();
      ctx.globalAlpha = clamp((0.82 - age) * 4);
      ctx.shadowColor = '#ffedca';
      ctx.shadowBlur = 8;
      const x = Math.min(WIDTH - 70, Math.max(70, popup.x));
      lettering(ctx, popup.text, x, popup.y - (this.reduced ? 0 : age * 23), '#473128', 12, true);
      ctx.restore();
    }
  }

  draw(game, dt) {
    const ctx = this.ctx;
    const now = game.clock;
    const demo = game.state === 'title';
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    this.backdrop();
    this.shake = Math.max(0, this.shake - dt);
    ctx.save();
    if (!this.reduced && this.shake) ctx.translate(Math.sin(now * 135) * this.shake * 16, Math.cos(now * 110) * this.shake * 9);
    if (demo) {
      ctx.translate(195, 251 + (this.reduced ? 0 : Math.sin(now * 1.9) * 4));
      ctx.rotate(this.reduced ? 0 : Math.sin(now * 1.27) * 0.021);
      ctx.scale(0.9, 0.9);
      ctx.translate(-195, -414);
    }
    const pointer = !demo && this.pointer;
    for (const plate of game.plates) {
      ctx.save();
      const matrix = ctx.getTransform();
      if (!demo) {
        // Falling acrylic slides behind the tray rather than over its controls.
        ctx.beginPath();
        ctx.rect(23, 240, WIDTH - 46, HEIGHT - 338);
        ctx.clip();
      }
      ctx.setTransform(matrix);
      if (plate.loose) ctx.globalAlpha = clamp((640 - plate.y) / 65);
      const c = Math.cos(plate.angle);
      const s = Math.sin(plate.angle);
      const local = pointer && { x: (pointer.x - plate.x) * c + (pointer.y - plate.y) * s,
        y: -(pointer.x - plate.x) * s + (pointer.y - plate.y) * c };
      acrylic(ctx, plate, game, local, demo);
      ctx.restore();
    }
    ctx.restore();
    if (!demo) this.trays(game, now);
    this.effects(now);
    this.flights = this.flights.filter(flight => now < flight.start + MOTION.flight);
    this.seals = this.seals.filter(seal => now < seal.start + MOTION.seal);
    this.particles = this.particles.filter(part => now < part.start + part.life);
    this.popups = this.popups.filter(popup => now < popup.start + 0.82);
  }
}
