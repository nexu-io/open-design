import { PALETTE, RULES, TAU, TRACK, trackPoint } from './config.js';
import { hazardLane } from './game.js';

const { width, height, x, y, rx, ry } = TRACK;
const background = new Image();
background.src = './assets/bg.jpg';

function ellipse(ctx, grow, color, weight, dash = []) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx + grow, ry + grow, 0, 0, TAU);
  if (weight) {
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.setLineDash(dash);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.fillStyle = color;
    ctx.fill();
  }
}

function box(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function text(ctx, value, x, y, font, color, tracking = '0px') {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.letterSpacing = tracking;
  ctx.fillText(value, x, y);
  ctx.letterSpacing = '0px';
}

function cover(ctx, image, w, h) {
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
  const wide = image.naturalWidth * scale;
  const tall = image.naturalHeight * scale;
  ctx.drawImage(image, (w - wide) / 2, (h - tall) / 2, wide, tall);
}

function landscape(ctx, w, h) {
  const dusk = ctx.createLinearGradient(0, 0, 0, h);
  PALETTE.sky.forEach((color, i) => dusk.addColorStop(i / (PALETTE.sky.length - 1), color));
  ctx.fillStyle = dusk;
  ctx.fillRect(0, 0, w, h);
  if (background.naturalWidth) cover(ctx, background, w, h);

  const tint = ctx.createLinearGradient(0, 0, 0, h);
  tint.addColorStop(0, '#0b102a55');
  tint.addColorStop(0.22, '#17172b35');
  tint.addColorStop(0.60, '#33203c9c');
  tint.addColorStop(0.82, '#14132ce8');
  tint.addColorStop(1, '#0b0e21');
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, w, h);
}

function gantry(ctx) {
  const start = trackPoint(0);
  ctx.save();
  ctx.translate(start.x, start.y);
  ctx.rotate(start.angle);
  box(ctx, -9, -32, 18, 64, 3, '#817090');
  for (let row = 0; row < 10; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      ctx.fillStyle = (row + col) % 2 ? '#453753' : '#e9dbe8';
      ctx.fillRect(col * 5 - 7.5, row * 6 - 30, 5, 6);
    }
  }
  ctx.restore();
}

function infield(ctx, accent) {
  const terrain = ctx.createLinearGradient(0, y - 120, 0, y + 120);
  terrain.addColorStop(0, '#36263f');
  terrain.addColorStop(0.54, '#25243a');
  terrain.addColorStop(1, '#161b32');
  ellipse(ctx, -35, terrain);
  ellipse(ctx, -40, '#f0bfd42d', 1);
  ellipse(ctx, -45, '#f0bfd41e', 0.8, [2, 5]);

  ctx.strokeStyle = '#fddeea21';
  ctx.lineWidth = 1;
  for (const direction of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x - 28, y + direction * 80);
    ctx.lineTo(x - 18, y + direction * 90);
    ctx.lineTo(x + 18, y + direction * 90);
    ctx.lineTo(x + 28, y + direction * 80);
    ctx.stroke();
    for (let i = -1; i <= 1; i += 1) {
      ctx.fillStyle = i === 0 ? accent + 'b0' : '#cbb3d645';
      ctx.fillRect(x + i * 9 - 2, y + direction * 79 - 1, 4, 2);
    }
  }
}

function roadbed(ctx, accent) {
  ctx.save();
  ctx.shadowColor = '#130d29e0';
  ctx.shadowBlur = 31;
  ctx.shadowOffsetY = 14;
  ellipse(ctx, 39, '#100f23e8');
  ctx.restore();

  ellipse(ctx, 39, '#55405b', 2);
  ellipse(ctx, 36, '#b79ab1', 1);
  ellipse(ctx, 34, accent + '5a', 1);
  const asphalt = ctx.createLinearGradient(55, 250, 340, 540);
  asphalt.addColorStop(0, '#353049');
  asphalt.addColorStop(0.55, PALETTE.road);
  asphalt.addColorStop(1, '#30273d');
  ellipse(ctx, 32.5, asphalt);
  ellipse(ctx, 30, '#e8c7d365', 1);
  ellipse(ctx, -30, '#e8c7d36b', 1);

  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  ellipse(ctx, 45, '#e3b5c12d', 1, [1, 5]);
  ctx.restore();

  infield(ctx, accent);
  ellipse(ctx, -34, accent + '8a', 1.4);
  ellipse(ctx, 0, '#eacbd675', 1.1, [5, 7]);
  ellipse(ctx, 28, accent + '94', 3, [8, 12]);
  ellipse(ctx, -27, accent + '73', 2.5, [8, 12]);
  gantry(ctx);

  for (const progress of [0.12, 0.36, 0.61, 0.85]) {
    const position = trackPoint(progress);
    ctx.save();
    ctx.translate(position.x, position.y);
    ctx.rotate(position.angle);
    ctx.strokeStyle = '#e4c9dd8c';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(-5, -3);
    ctx.lineTo(-1, 0);
    ctx.lineTo(-5, 3);
    ctx.moveTo(0, -3);
    ctx.lineTo(4, 0);
    ctx.lineTo(0, 3);
    ctx.stroke();
    ctx.restore();
  }
}

function gateArt(ctx, gate, time) {
  if (gate.kind !== '.' && !gate.hit) {
    const point = trackPoint(gate.at, hazardLane(gate, time));
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.rotate(point.angle);
    box(ctx, -8, -10, 20, 24, 4, '#0c0c1cbe');
    box(ctx, -8, -12, 15, 24, 3, '#923d55');
    const enamel = ctx.createLinearGradient(-8, 0, 7, 0);
    enamel.addColorStop(0, '#ffc39a');
    enamel.addColorStop(0.35, PALETTE.hazard);
    enamel.addColorStop(1, '#d14a56');
    box(ctx, -8, -12, 12, 24, 3, enamel);
    ctx.strokeStyle = '#632840';
    ctx.lineWidth = 2;
    for (const mark of [-6, 0, 6]) {
      ctx.beginPath();
      ctx.moveTo(-6, mark - 2);
      ctx.lineTo(2, mark + 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffecd0';
    ctx.fillRect(-7, -10, 2, 3);
    ctx.fillRect(-7, 7, 2, 3);
    ctx.restore();
  }

  if (gate.taken || gate.hit || gate.kind === 'S' || gate.kind === 'T') return;
  const pickup = trackPoint(gate.at, gate.pickup);
  const pulse = 0.8 + 0.2 * Math.sin(time * 6 + gate.at * 11);
  ctx.save();
  ctx.translate(pickup.x, pickup.y);
  ctx.shadowColor = PALETTE.pickup;
  ctx.shadowBlur = 11 * pulse;
  ctx.rotate(Math.PI / 4);
  box(ctx, -5, -5, 10, 10, 2, '#dd9f51');
  box(ctx, -3.2, -3.2, 6.4, 6.4, 1.5, PALETTE.pickup);
  ctx.restore();
}

function carArt(ctx, progress, lane, color, alpha = 1) {
  const car = trackPoint(progress, lane);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(car.x, car.y);
  ctx.rotate(car.angle);

  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  box(ctx, -14, -6, 25, 12, 5, color);
  ctx.shadowBlur = 0;
  box(ctx, -13, -9, 7, 4, 1.3, '#121324');
  box(ctx, -13, 5, 7, 4, 1.3, '#121324');
  box(ctx, 5, -8, 7, 3, 1.3, '#121324');
  box(ctx, 5, 5, 7, 3, 1.3, '#121324');

  const paint = ctx.createLinearGradient(0, -7, 0, 8);
  paint.addColorStop(0, '#fbffe6');
  paint.addColorStop(0.27, color);
  paint.addColorStop(0.85, color);
  paint.addColorStop(1, '#859e40');
  box(ctx, -14, -7, 28, 14, 4.5, paint);
  box(ctx, -6, -4.5, 11, 9, 2.5, '#222639');
  box(ctx, 0.5, -3.9, 3.4, 7.8, 1.1, '#77928e');
  box(ctx, -13, -8, 3, 16, 1.4, '#bdd94e');
  box(ctx, 10, -5.5, 4, 3, 1.3, '#fbffe0');
  box(ctx, 10, 2.5, 4, 3, 1.3, '#fbffe0');
  box(ctx, -14, -5, 2.5, 2.5, 0.6, '#ff726b');
  box(ctx, -14, 2.5, 2.5, 2.5, 0.6, '#ff726b');
  ctx.restore();
}

function trail(ctx, progress, lane, color, reduced) {
  if (reduced) return;
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 12; i > 0; i -= 1) {
    const from = trackPoint(progress - i * 0.0037, lane);
    const to = trackPoint(progress - (i - 1) * 0.0037, lane);
    ctx.globalAlpha = (1 - i / 13) * 0.48;
    ctx.lineWidth = 1 + (1 - i / 13) * 5;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  ctx.restore();
}

function sunsetMark(ctx, accent, time) {
  const centerY = y - 5;
  ctx.save();
  ctx.translate(x, centerY);
  ctx.rotate(-0.22);
  const sun = ctx.createLinearGradient(0, -35, 0, 33);
  sun.addColorStop(0, '#fff1ca');
  sun.addColorStop(0.44, accent);
  sun.addColorStop(1, '#dc6181');
  ctx.beginPath();
  ctx.arc(0, 0, 34, 0, TAU);
  ctx.clip();
  ctx.fillStyle = sun;
  ctx.fillRect(-34, -34, 68, 35);
  for (let line = 0; line < 7; line += 1) {
    ctx.fillRect(-34, 3 + line * 5.2, 68, 3.9 - line * 0.38);
  }
  ctx.restore();
  const satellite = { x: x + Math.cos(time * 0.55) * 48, y: centerY + Math.sin(time * 0.55) * 47 };
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(satellite.x, satellite.y, 2, 0, TAU);
  ctx.fill();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.trackLayer = document.createElement('canvas');
    this.trackLayer.width = width * 2;
    this.trackLayer.height = height * 2;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.reset();
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(clientWidth * dpr);
    this.canvas.height = Math.round(clientHeight * dpr);
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
  }

  react(event, race) {
    const car = trackPoint(race.progress, race.lane);
    const hit = event.type === 'hit';
    const win = event.type === 'victory';
    if (!hit && !win && event.type !== 'pickup' && event.type !== 'dodge') return;

    const color = hit ? PALETTE.hazard : event.type === 'pickup' ? PALETTE.pickup : PALETTE.driver;
    const count = this.reduced.matches ? 0 : hit ? 27 : win ? 56 : 10;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 22 + Math.random() * (hit ? 145 : 86);
      const life = 0.26 + Math.random() * 0.42;
      this.particles.push({
        x: car.x, y: car.y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
        life, duration: life, size: 1.4 + Math.random() * 3.3, color,
      });
    }
    if (hit) {
      this.shake = this.reduced.matches ? 0 : 7;
      this.flash = 0.28;
    }
    if (!win) {
      this.popups.push({
        x: Math.max(54, Math.min(width - 54, car.x)), y: car.y - (hit ? 22 : 13),
        text: hit ? 'IMPACT' : event.combo > 1 ? '+' + event.points + '  /  ×' + event.combo : '+' + event.points,
        life: 0.8, color,
      });
    }
  }

  effects(ctx, dt) {
    this.particles = this.particles.filter((particle) => particle.life > dt);
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.dx * dt;
      particle.y += particle.dy * dt;
      particle.dy += 85 * dt;
      ctx.globalAlpha = particle.life / particle.duration;
      ctx.fillStyle = particle.color;
      ctx.fillRect(particle.x, particle.y, particle.size, particle.size * 0.66);
    }
    this.popups = this.popups.filter((popup) => popup.life > dt);
    for (const popup of this.popups) {
      popup.life -= dt;
      if (!this.reduced.matches) popup.y -= 25 * dt;
      ctx.globalAlpha = Math.min(1, popup.life * 4);
      ctx.shadowColor = '#0a0a19';
      ctx.shadowBlur = 6;
      text(ctx, popup.text, popup.x, popup.y, '800 14px system-ui', popup.color, '0.7px');
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }

  draw(race, clock, dt) {
    const { ctx, canvas } = this;
    const scale = Math.min(canvas.width / width, canvas.height / height);
    if (!scale) return;
    const offsetX = (canvas.width - width * scale) / 2;
    const offsetY = (canvas.height - height * scale) / 2;
    const title = race.phase === 'title';
    const accent = race.stage.accent;

    if (accent !== this.accent) {
      const layer = this.trackLayer.getContext('2d');
      layer.setTransform(2, 0, 0, 2, 0, 0);
      layer.clearRect(0, 0, width, height);
      roadbed(layer, accent);
      this.accent = accent;
    }

    const hasPhoto = Boolean(background.naturalWidth);
    const backdrop = this.backdrop;
    if (backdrop.width !== canvas.width || backdrop.height !== canvas.height || this.hasPhoto !== hasPhoto) {
      backdrop.width = canvas.width;
      backdrop.height = canvas.height;
      landscape(backdrop.getContext('2d', { alpha: false }), backdrop.width, backdrop.height);
      this.hasPhoto = hasPhoto;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(backdrop, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);

    this.shake = Math.max(0, this.shake - dt * 35);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(clock * 91) * this.shake, Math.cos(clock * 113) * this.shake * 0.5);
    ctx.drawImage(this.trackLayer, 0, 0, width, height);

    const stageTime = title ? clock : race.time;
    if (title) {
      sunsetMark(ctx, accent, this.reduced.matches ? 0 : clock);
    } else {
      const lap = Math.min(race.stage.laps.length, Math.floor(race.progress) + 1);
      text(ctx, 'LAP', x, y - 28, '800 10px system-ui', accent, '4px');
      text(ctx, lap + ' / ' + race.stage.laps.length, x, y + 13, '800 35px system-ui', PALETTE.text);
      const laneLabel = race.lane > 0.2 ? 'OUTER LANE' : race.lane < -0.2 ? 'INNER LANE' : 'CHANGING';
      text(ctx, laneLabel, x, y + 42, '700 9px system-ui', PALETTE.muted, '1.5px');
    }

    const lapIndex = title ? 0 : Math.min(race.stage.laps.length - 1, Math.floor(race.progress + RULES.collisionReach));
    const progress = title ? 0.031 + (this.reduced.matches ? 0 : clock * 0.108) : race.progress;
    const lane = title ? Math.cos(stageTime * 1.28) * 0.88 : race.lane;
    for (const gate of race.gates) {
      if (Math.floor(gate.at) === lapIndex) gateArt(ctx, gate, stageTime);
    }
    trail(ctx, progress, lane, PALETTE.driver, this.reduced.matches);
    const alpha = race.grace > 0 && !this.reduced.matches && Math.floor(race.grace * 16) % 2 ? 0.6 : 1;
    carArt(ctx, progress, lane, PALETTE.driver, alpha);
    this.effects(ctx, dt);
    ctx.restore();

    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 1.8);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = PALETTE.hazard;
      ctx.globalAlpha = this.flash * 0.31;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    }
  }
}
