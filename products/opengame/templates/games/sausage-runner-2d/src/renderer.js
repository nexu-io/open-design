import { HAZARDS, PALETTE, PLAYER_X, RULES, VIEW_WIDTH } from './config.js';
import { clamp } from './game.js';

const TAU = Math.PI * 2;
const { cream, gold, mint } = PALETTE;

function gradient(ctx, y, height, colors) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function box(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function path(ctx, fill, outline, width = 1) {
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (outline) {
    ctx.lineWidth = width;
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function text(ctx, value, x, y, size, fill, weight = 800, align = 'center') {
  ctx.fillStyle = fill;
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.fillText(value, x, y);
}

function background(ctx, image, h, accent, time, floor) {
  ctx.fillStyle = gradient(ctx, 0, h, ['#6ba5ac', '#f6d6a2', '#395e4c']);
  ctx.fillRect(0, 0, VIEW_WIDTH, h);
  if (image.naturalWidth) {
    const scale = Math.max(VIEW_WIDTH / image.naturalWidth, h / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    ctx.drawImage(image, (VIEW_WIDTH - w) / 2, (h - height) / 2, w, height);
  }
  ctx.fillStyle = gradient(ctx, 0, h, ['#163a3a22', '#183b3310', '#1a302fbb']);
  ctx.fillRect(0, 0, VIEW_WIDTH, h);

  const awning = Math.min(h * 0.103, 79);
  box(ctx, -8, awning - 13, VIEW_WIDTH + 16, 24, 10, '#142f302e');
  for (let i = 0; i < 12; i++) {
    const x = i * 34 - 8;
    box(ctx, x, -13, 35, awning + 15, 11, gradient(ctx, 0, awning,
      i % 2 ? ['#fff0cc', '#d6a976'] : [accent, '#2f5551']));
    box(ctx, x + 3, 0, 2, awning - 4, 1, '#ffffff30');
  }
  for (let i = 0; i < 23; i++) {
    const x = ((i * 59.37 + Math.sin(time * 0.38 + i) * 15) % 404 + 404) % 404;
    const y = h * (0.17 + ((i * 31) % 73) / 100) + Math.cos(time * 0.9 + i) * 7;
    ellipse(ctx, x, y, i % 3 ? 1.5 : 2.6, i % 3 ? 1.5 : 2.6, '#fff1b872');
  }
  // The window view sits behind a worktop at the outdoor cook station.
  const rim = floor - 49;
  box(ctx, -10, rim - 6, VIEW_WIDTH + 20, 10, 5, '#ffe4ac65');
  for (const x of [12, 369]) {
    box(ctx, x, awning - 3, 9, rim - awning + 3, 4, '#4c4c3669');
    box(ctx, x + 1, awning, 2, rim - awning, 1, '#ffe0a858');
  }
}

function worktop(ctx, h, y, distance) {
  const offset = distance % 130;
  ctx.fillStyle = gradient(ctx, y - 47, 96, PALETTE.wood);
  ctx.fillRect(-8, y - 47, VIEW_WIDTH + 16, 96);
  ctx.fillStyle = '#fff1bd4a';
  ctx.fillRect(0, y - 43, VIEW_WIDTH, 2);
  for (let i = -1; i < 5; i++) {
    const x = i * 130 - offset;
    ctx.beginPath();
    ctx.moveTo(x + 29, y - 45);
    ctx.lineTo(x - 17, y + 14);
    path(ctx, null, '#683a2e51', 1.6);
    for (let j = 0; j < 3; j++) {
      const gy = y - 34 + j * 16;
      ctx.beginPath();
      ctx.moveTo(x + 38 + j * 7, gy);
      ctx.bezierCurveTo(x + 64, gy + 3, x + 83, gy - 4, x + 118 - j * 3, gy);
      path(ctx, null, j % 2 ? '#713a3234' : '#ffe1a43a', 1.3);
    }
  }
  ctx.fillStyle = gradient(ctx, y + 15, h - y, ['#5e3731', '#283b37', '#182e2c']);
  ctx.fillRect(0, y + 15, VIEW_WIDTH, h - y);
  box(ctx, -9, y + 13, VIEW_WIDTH + 18, 20, 5, gradient(ctx, y + 13, 20, ['#edab69', '#7e4736', '#503330']));
  const front = (distance * 0.46) % 156;
  for (let i = -1; i < 4; i++) {
    const x = i * 156 - front;
    box(ctx, x, y + 42, 149, Math.max(h - y, 30), 8, '#78917c18');
    box(ctx, x + 53, y + 54, 42, 5, 3, '#e9bb7d48');
  }
}

function runner(ctx, x, floor, state, time, hero) {
  const { lean, z } = state;
  const bob = Math.sin(time * (hero ? 6 : 21));
  const stride = lean > 0.45 || z > 3 ? 0.18 : bob;
  const size = hero ? 2.24 : 1;
  ellipse(ctx, x, floor + 3, (35 + lean * 12) * size, 6, '#44262c55');
  ctx.save();
  ctx.translate(x, floor - z);
  ctx.scale(size, size);
  for (const side of [-1, 1]) {
    const step = side * stride;
    const foot = side * 11 + step * 12 - lean * 14;
    const ankle = -5 - Math.max(0, step) * 11;
    ctx.beginPath();
    ctx.moveTo(side * 7, -16);
    ctx.quadraticCurveTo(foot - 5, ankle - 7, foot, ankle);
    path(ctx, null, '#633433', 5);
    ellipse(ctx, foot + 4, ankle, 10, 5, side < 0 ? '#d35545' : '#fff0d2', -0.16);
    ellipse(ctx, foot + 8, ankle + 1, 5, 2.4, '#f6a580');
  }
  ctx.translate(lean * -3, -35 + lean * 18 + bob * (hero ? 1 : 1.8));
  ctx.rotate(0.29 + lean * 1.14 + (z ? -0.26 : 0));
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-12, 4);
  ctx.quadraticCurveTo(-28, 5 + bob * 4, -24, -4);
  path(ctx, null, '#953b32', 5.6);
  ellipse(ctx, -25, -5, 4.5, 4.4, '#ffb987');

  ctx.beginPath();
  ctx.moveTo(-11, 24);
  ctx.bezierCurveTo(-27, 14, -17, 2, -18, -12);
  ctx.bezierCurveTo(-19, -33, 8, -39, 17, -23);
  ctx.bezierCurveTo(27, -6, 9, 3, 15, 15);
  ctx.bezierCurveTo(21, 27, 2, 35, -11, 24);
  path(ctx, gradient(ctx, -33, 64, ['#ffb477', '#f77d53', '#d04b3c', '#963c37']), '#772d30', 2);
  ellipse(ctx, -10, -17, 4, 11, '#ffe2ad9f', 0.28);
  ellipse(ctx, 6, 18, 7, 3.6, '#ff976a9f', -0.43);
  for (const [sx, sy] of [[-9, 7], [-6, 13], [-12, 14], [6, -26]]) {
    ellipse(ctx, sx, sy, 1.15, 1.4, '#ab473b98');
  }

  ctx.save();
  ctx.translate(6, -11);
  ctx.rotate(-lean * 0.78);
  const eye = Math.sin(time * 2.4) > 0.985 ? 1 : 5.4;
  for (const dx of [-4, 7]) {
    ellipse(ctx, dx, 0, 4.3, eye, '#fff5d5');
    ellipse(ctx, dx + 1.7, 0.4, 2, Math.min(3, eye), '#311f27');
    if (eye > 2) ellipse(ctx, dx + 2.1, -0.7, 0.7, 0.8, '#fff7d3');
  }
  ellipse(ctx, 11, 5, 4.5, 2.2, '#d94c47');
  ctx.beginPath();
  ctx.moveTo(0, 7);
  ctx.quadraticCurveTo(4, 14, 10, 8);
  path(ctx, '#672932', '#672932', 1.5);
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(11, 8);
  ctx.quadraticCurveTo(24, 13 + stride * 4, 25, 3);
  path(ctx, null, '#9b3e36', 5.4);
  ellipse(ctx, 26, 2, 4.7, 4.3, '#ffbb87');
  ctx.restore();
}

function knife(ctx, x, y, time) {
  ctx.save();
  ctx.translate(x, y);
  box(ctx, -33, -121, 66, 7, 3, '#384644');
  for (const sx of [-31, 26]) {
    box(ctx, sx, -119, 6, 121, 3, gradient(ctx, -119, 122, ['#e1ad75', '#995740', '#713331']));
    box(ctx, sx + 1, -114, 1, 107, 1, '#ffe3a452');
  }
  const chatter = Math.sin(time * 13 + x) * 1.6;
  ctx.translate(0, chatter);
  box(ctx, -8, -117, 16, 47, 7, gradient(ctx, -117, 47, ['#4d474a', '#272d33']));
  [0, 1].forEach(i => ellipse(ctx, 0, -106 + i * 11, 2.2, 2.2, '#dbbb90'));
  ctx.beginPath();
  ctx.moveTo(-30, -76);
  ctx.lineTo(24, -76);
  ctx.quadraticCurveTo(29, -57, 24, -41);
  ctx.quadraticCurveTo(7, -30, -26, -34);
  ctx.lineTo(-30, -42);
  ctx.closePath();
  path(ctx, gradient(ctx, -76, 44, ['#e8f0eb', '#78959d', '#cfeae3', '#f9f8e6']), '#46595e', 1.8);
  ctx.beginPath();
  ctx.moveTo(-24, -39);
  ctx.quadraticCurveTo(6, -36, 23, -45);
  path(ctx, null, '#fff7d4', 2.2);
  ellipse(ctx, -21, -68, 3, 3, '#60777c');
  ctx.restore();
}

function pan(ctx, x, y, time) {
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 0, 2, 37, 5, '#47272859');
  box(ctx, 18, -15, 49, 6, 3, '#42353a');
  box(ctx, 38, -16, 31, 8, 4, '#71413c');
  ellipse(ctx, 0, -7, 32, 10, '#3e4145');
  ellipse(ctx, 0, -13, 33, 10, '#d4d6c9');
  ellipse(ctx, 0, -13, 29, 7, '#38444b');
  ellipse(ctx, -2, -12, 22, 5, '#f7a64a');
  for (let i = 0; i < 8; i++) {
    const life = (time * (1.1 + i * 0.05) + i / 8) % 1;
    ctx.globalAlpha = 1 - life;
    ellipse(ctx, i * 6.1 - 22 + Math.sin(life * 6 + i) * 5, -14 - life * 32,
      1.1 + life * 2, 1.2 + life * 3, i % 2 ? '#ffedac' : '#ff9b56');
  }
  ctx.restore();
}

function burner(ctx, x, y, time) {
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 0, 2, 38, 6, '#47272855');
  box(ctx, -33, -15, 66, 16, 5, gradient(ctx, -15, 16, ['#bdc9bd', '#466067', '#293e42']));
  ellipse(ctx, 0, -14, 26, 6, '#22363b');
  for (let i = -3; i <= 3; i++) {
    const height = 10 + Math.sin(time * 17 + i * 2) * 6;
    ctx.beginPath();
    ctx.moveTo(i * 7 - 4, -14);
    ctx.quadraticCurveTo(i * 7 - 3, -18 - height * 0.5, i * 7 + 1, -17 - height);
    ctx.quadraticCurveTo(i * 7 + 7, -16 - height * 0.34, i * 7 + 4, -14);
    path(ctx, gradient(ctx, -17 - height, height + 4, ['#ffdd8b', '#97f4de', '#4393ad']));
  }
  ellipse(ctx, 22, -4, 2.6, 2.6, '#b9ffe4');
  ctx.restore();
}

const drawHazard = { knife, pan, burner };

function showcase(ctx, floor, time) {
  const glow = ctx.createRadialGradient(195, floor - 89, 8, 195, floor - 89, 110);
  glow.addColorStop(0, '#fff1abc2');
  glow.addColorStop(1, '#fff1ab00');
  ellipse(ctx, 195, floor - 89, 110, 110, glow);
  // A folded picnic towel anchors the camp stove props to the worktop.
  ctx.save();
  ctx.translate(255, floor - 4);
  ctx.transform(1, 0, -0.46, 1, 0, 0);
  box(ctx, 0, -15, 66, 29, 4, '#fff0c2');
  ctx.beginPath();
  ctx.roundRect(0, -15, 66, 29, 4);
  ctx.clip();
  for (let i = 0; i < 66; i += 14) box(ctx, i, -15, 7, 29, 0, '#b64f4c56');
  for (let i = -13; i < 14; i += 9) box(ctx, 0, i, 66, 4, 0, '#b64f4c56');
  ctx.restore();
  burner(ctx, 58, floor - 17, time);
  pan(ctx, 316, floor - 16, time);
  runner(ctx, 190, floor - 1, { lean: 0.07, z: 0 }, time, true);
  for (let i = 0; i < 9; i++) {
    const theta = i * 2.4 + time * 0.8;
    const x = 192 + Math.cos(theta) * (67 + i * 3.5);
    const y = floor - 96 + Math.sin(theta) * (32 + i * 3.5);
    ellipse(ctx, x, y, 1.6 + i % 3 * 0.55, 1.5, '#fff2b7ba', theta);
  }
}

function slideTrail(ctx, y, time) {
  for (let i = 0; i < 5; i++) {
    const span = (time * 72 + i * 17) % 65;
    const x = PLAYER_X - 20 - span;
    box(ctx, x, y - 1 - i * 2, 5 + span * 0.12, 1.7, 1, i % 2 ? '#ffd68196' : '#fff3ba86');
  }
}

function finish(ctx, x, y, time) {
  const left = x - 46;
  box(ctx, left, y - 123, 92, 31, 8, '#234b46');
  for (const post of [left + 4, x + 34]) {
    box(ctx, post, y - 102, 8, 104, 4, '#e5c695');
    box(ctx, post + 1, y - 98, 2, 95, 1, '#fff4cb');
  }
  text(ctx, 'FINISH', x, y - 103, 15, cream, 900);
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 2; j++) {
      const dx = left + i * 9.2;
      const dy = y + j * 5 + Math.sin(time * 2 + i * 0.2) * 0.3;
      ctx.fillStyle = (i + j) % 2 ? '#fcdf9b' : '#35524b';
      ctx.fillRect(dx, dy, 9.2, 5);
    }
  }
}

function telegraph(ctx, hazard, distance, x, y, time, held) {
  if (distance > 290 || distance < -35) return;
  const labelX = clamp(x, 74, VIEW_WIDTH - 74);
  const labelY = y - (hazard.type === 'knife' ? 153 : 84);
  const active = hazard.type === 'pan' && distance <= RULES.jumpFar && distance >= RULES.jumpNear;
  const prompt = hazard.type === 'pan' && distance > RULES.jumpFar && !held ? 'HOLD TO LOAD JUMP' : hazard.instruction;
  const primary = active ? 'RELEASE NOW' : hazard.label;
  box(ctx, labelX - 67, labelY, 134, 40, 11, active ? '#ffcf72' : '#182e2bea');
  text(ctx, primary, labelX, labelY + 16, 12, active ? PALETTE.ink : hazard.color, 900);
  text(ctx, active ? 'JUMP' : prompt, labelX, labelY + 30, 9, active ? PALETTE.ink : cream, 750);
  if (hazard.type === 'pan') {
    const from = x - RULES.jumpFar;
    const to = x - RULES.jumpNear;
    box(ctx, from, y - 2, to - from, 5, 2, active ? '#fff5b0' : '#f5aa53');
    ctx.globalAlpha = active ? 0.78 : 0.42;
    for (let i = from + 6; i < to; i += 10) {
      ctx.beginPath();
      ctx.moveTo(i - 3, y - 8);
      ctx.lineTo(i + 1, y - 12 - (held ? Math.sin(time * 10) * 2 : 0));
      ctx.lineTo(i + 5, y - 8);
      path(ctx, null, '#ffe8a0', 1.5);
    }
    ctx.globalAlpha = 1;
  }
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.reducedMotion = reducedMotion;
    this.height = 704;
    this.clock = 0;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
  }

  resize(width, height, dpr) {
    this.height = VIEW_WIDTH * height / width;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  event(event, game) {
    if (event.type === 'clear') {
      this.popups.push({
        text: `+${event.points}`, combo: event.combo > 1 ? `${event.combo} IN A ROW` : 'CLEAN!',
        x: PLAYER_X + 48, y: this.floor - 113, life: 0.95, color: HAZARDS[event.hazard].color,
      });
    }
    const impact = event.type === 'hit';
    const win = event.type === 'win';
    const count = { jump: 12, land: 8, clear: 14, hit: 35, win: 65 }[event.type] || 0;
    if (impact) this.shake = 0.38;
    if (win) this.shake = 0.16;
    const colors = win ? [gold, mint, '#ff826b', cream] : [gold, cream, impact ? '#ff7660' : mint];
    const total = this.reducedMotion.matches ? Math.min(count, 6) : count;
    for (let i = 0; i < total; i++) {
      const angle = -Math.random() * Math.PI;
      const speed = 40 + Math.random() * (impact || win ? 220 : 95);
      this.particles.push({
        x: PLAYER_X + (win ? Math.random() * 218 : 0), y: this.floor - game.z - (impact ? 22 : 5),
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        life: 0.3 + Math.random() * 0.55, size: 1.6 + Math.random() * 3.4,
        spin: Math.random() * TAU, color: colors[i % colors.length],
      });
    }
  }

  get floor() { return this.height * 0.715; }

  draw(game, dt) {
    if (game.phase !== 'paused') this.clock += dt;
    else dt = 0;
    const { ctx, canvas, height: h, floor, clock } = this;
    const title = game.phase === 'title';
    const moving = game.phase === 'playing';
    const world = title ? (this.reducedMotion.matches ? 0 : clock * 34) : game.x;
    const time = this.reducedMotion.matches ? 0 : clock;
    const shake = this.reducedMotion.matches ? 0 : this.shake * 19;
    this.shake = Math.max(0, this.shake - dt);
    ctx.setTransform(canvas.width / VIEW_WIDTH, 0, 0, canvas.height / h, 0, 0);
    background(ctx, this.image, h, game.level.accent, time, floor);
    ctx.save();
    ctx.translate(Math.sin(clock * 116) * shake, Math.cos(clock * 93) * shake * 0.5);
    worktop(ctx, h, floor, world);
    if (title) {
      showcase(ctx, floor, time);
    } else {
      for (const hazard of game.level.hazards) {
        const x = hazard.x - world + PLAYER_X;
        if (x > -86 && x < VIEW_WIDTH + 86) drawHazard[hazard.type](ctx, x, floor, time);
      }
      const goal = game.level.length - world + PLAYER_X;
      if (goal < VIEW_WIDTH + 60) finish(ctx, goal, floor, time);
      if (moving && game.hazard) {
        const distance = game.hazard.x - world;
        telegraph(ctx, game.hazard, distance, PLAYER_X + distance, floor, time, game.held);
      }
      if (moving && game.lean > 0.7 && !this.reducedMotion.matches) slideTrail(ctx, floor, time);
      if (game.phase !== 'gameover' || Math.floor(this.shake * 32) % 2 === 0) {
        runner(ctx, PLAYER_X, floor, game, this.reducedMotion.matches ? 0 : game.elapsed, false);
      }
    }
    this.effects(dt);
    ctx.restore();
  }

  effects(dt) {
    const { ctx } = this;
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 260 * dt;
      ctx.save();
      ctx.globalAlpha = clamp(p.life * 4, 0, 1);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin + p.life * 9);
      box(ctx, -p.size, -p.size / 2, p.size * 2, p.size, 1.5, p.color);
      ctx.restore();
    }
    for (const popup of this.popups) {
      popup.life -= dt;
      if (popup.life <= 0) continue;
      if (!this.reducedMotion.matches) popup.y -= dt * 45;
      ctx.save();
      ctx.globalAlpha = clamp(popup.life * 4, 0, 1);
      ctx.shadowColor = '#213434';
      ctx.shadowBlur = 7;
      text(ctx, popup.text, popup.x, popup.y, 26, cream, 950);
      text(ctx, popup.combo, popup.x, popup.y + 19, 10, popup.color, 900);
      ctx.restore();
    }
    if (dt) {
      this.particles = this.particles.filter(p => p.life > 0);
      this.popups = this.popups.filter(p => p.life > 0);
    }
  }
}
