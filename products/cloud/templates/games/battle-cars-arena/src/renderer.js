import { ARENA, HEIGHT, PALETTE, TUNING, WIDTH } from './config.js';

const TAU = Math.PI * 2;
const wrap = (a, b, t) => a + (b - a) * t;

function rounded(ctx, x, y, w, h, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function circle(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }
}

function gear(ctx, radius, color, center) {
  const edge = Array.from({ length: 32 }, (_, i) => {
    const angle = i * TAU / 32;
    const r = i % 4 < 2 ? radius : radius * 0.77;
    return [Math.cos(angle) * r, Math.sin(angle) * r];
  });
  polygon(ctx, edge, color, '#242026');
  circle(ctx, 0, 0, radius * 0.33, center);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.backdrop = null;
    this.particles = [];
    this.rings = [];
    this.labels = [];
    this.tracks = [];
    this.wrecks = [];
    this.lastTracks = new WeakMap();
    this.kick = 0;
    this.flash = 0;
    this.time = 0;
    this.smokeClock = 0;
  }

  clear() {
    this.particles.length = this.rings.length = this.labels.length = this.tracks.length = this.wrecks.length = 0;
    this.lastTracks = new WeakMap();
    this.kick = this.flash = 0;
  }

  spark(x, y, color, count, speed, smoke = false) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const force = speed * (0.28 + Math.random() * 0.72);
      const life = smoke ? 0.35 + Math.random() * 0.45 : 0.14 + Math.random() * 0.37;
      this.particles.push({ x, y, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force, life, max: life,
        color, radius: smoke ? 3 + Math.random() * 5 : 0.8 + Math.random() * 1.8, smoke });
    }
    if (this.particles.length > 300) this.particles.splice(0, this.particles.length - 300);
  }

  event(type, { x, y, color, kind, angle = 0 }, value) {
    const ring = (color, size, life) => this.rings.push({ x, y, color, size, life, max: life });
    const label = (text, color) => this.labels.push({ x, y, text, color, life: 0.72 });
    switch (type) {
      case 'spawn':
        ring(color, 40, 0.46);
        break;
      case 'fire':
      case 'enemyFire':
      case 'rocket':
        this.spark(x + Math.cos(angle) * 8, y + Math.sin(angle) * 8,
          type === 'enemyFire' ? PALETTE.danger : '#fff7ac', type === 'rocket' ? 11 : 4, 65);
        break;
      case 'boost':
        ring(PALETTE.player, 75, 0.4);
        this.kick = 4;
        break;
      case 'slam':
      case 'ram':
      case 'blast':
      case 'wreck':
        this.spark(x, y, '#fff4a1', 20, 165);
        this.spark(x, y, '#ee7d36', 14, 125);
        this.spark(x, y, '#544137', 10, 57, true);
        const size = type === 'slam' ? TUNING.shockRadius : type === 'blast' ? 79 : 48;
        ring(type === 'slam' ? PALETTE.player : PALETTE.ember, size, 0.36);
        this.kick = type === 'wreck' && kind === 'monster' ? 11 : 6;
        if (type === 'wreck') {
          this.wrecks.push({ x, y, angle, kind, color: '#554644', radius: kind === 'monster' ? 30 : 16, aim: angle });
          label(kind === 'monster' ? 'MONSTER WRECKED' : 'WRECKED', PALETTE.ember);
        }
        break;
      case 'hurt':
        this.flash = 0.28;
        this.kick = 5;
        this.spark(x, y, PALETTE.danger, 10, 89);
        break;
      case 'hit':
        this.spark(x, y, '#ffe6a0', 5, 81);
        label(String(value), '#fff4c2');
        break;
      case 'scrap':
        label('+' + value + ' SCRAP', PALETTE.scrap);
        break;
    }
  }

  car(ctx, car, { player = false, saw = 0, twins = 0, boosting = false, wreck = false } = {}) {
    const scale = car.radius / 16;
    const accent = car.hit > 0 ? '#fff0bb' : car.color;
    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(car.angle);
    ctx.scale(scale, scale);
    if (car.stun > 0) ctx.scale(1, 0.76 + 0.24 * Math.abs(Math.cos(car.stun * 20)));
    ctx.fillStyle = '#25171265';
    ctx.beginPath();
    ctx.ellipse(-2, 5, 25, 16, 0, 0, TAU);
    ctx.fill();

    if (boosting) {
      for (const y of [-7.5, 7.5]) {
        const trail = 27 + 8 * Math.sin(this.time * 49 + y);
        polygon(ctx, [[-18, y - 4], [-trail - 12, y], [-18, y + 4]], '#25ffe299');
        polygon(ctx, [[-18, y - 2], [-trail, y], [-18, y + 2]], '#ecffbe');
      }
    }
    for (const x of [-12, 11]) {
      for (const y of [-12, 12]) {
        rounded(ctx, x - 6, y - 4.6, 12, 9.2, 2.4, '#171617');
        for (let k = -3; k <= 3; k += 3) rounded(ctx, x + k - 0.5, y - 3.5, 1.2, 7, 0.4, '#514641');
        rounded(ctx, x - 3.5, y - 1, 7, 2, 1, '#77706a');
      }
    }
    const body = ctx.createLinearGradient(0, -13, 0, 13);
    body.addColorStop(0, wreck ? '#473938' : '#a7aa98');
    body.addColorStop(0.38, wreck ? '#493934' : '#586069');
    body.addColorStop(1, '#26252a');
    polygon(ctx, [[-19, -10], [-10, -13], [12, -12], [20, -8], [22, 0], [20, 8], [12, 12], [-10, 13], [-19, 10]], body, '#19171b');
    polygon(ctx, [[-17, -9], [13, -9], [19, -5], [17, -3], [-14, -5]], accent);
    polygon(ctx, [[-17, 9], [13, 9], [19, 5], [17, 3], [-14, 5]], accent);
    polygon(ctx, [[1, -6], [9, -6], [14, -3], [14, 3], [9, 6], [1, 6], [4, 0]], wreck ? '#302422' : player ? '#17474e' : '#412d35', '#19171b');
    rounded(ctx, -17, -5, 4, 10, 1, '#232327');
    rounded(ctx, 18, -10, 4, 20, 1.4, wreck ? '#51413a' : '#bbb29e');
    if (!wreck) {
      rounded(ctx, 16, -9, 4, 2.7, 1, '#fffabb');
      rounded(ctx, 16, 6.3, 4, 2.7, 1, '#fffabb');
      rounded(ctx, -19, -8, 2, 3, 0.8, '#ff673f');
      rounded(ctx, -19, 5, 2, 3, 0.8, '#ff673f');
    }
    for (const y of [-9, 9]) {
      circle(ctx, 20, y, 1, '#362f31');
      circle(ctx, -12, y, 1, '#e4d9c8');
    }
    if (saw) {
      ctx.save();
      ctx.translate(23, 0);
      ctx.rotate(this.time * (8 + saw * 2));
      gear(ctx, 7 + saw, '#d7d9c8', '#66564a');
      ctx.restore();
    }
    ctx.rotate(car.aim - car.angle);
    circle(ctx, 0, 0, 6.5, '#171d23');
    circle(ctx, 0, 0, 5.2, accent);
    for (const y of twins || car.kind === 'monster' ? [-3, 3] : [0]) {
      rounded(ctx, -2, y - 2, 15, 4, 1.1, '#23272a');
      rounded(ctx, 2, y - 1.3, 11, 1.5, 0.6, wreck ? '#655246' : '#a6a69c');
      rounded(ctx, 11, y - 2.3, 3, 4.6, 0.75, accent);
    }
    ctx.restore();

    if (!wreck && !player) {
      const w = car.radius * 1.7;
      rounded(ctx, car.x - w / 2, car.y - car.radius - 8, w, 4, 2, '#282023d9');
      rounded(ctx, car.x - w / 2, car.y - car.radius - 8, w * car.hp / car.maxHp, 4, 2, accent);
      if (car.kind === 'monster') {
        ctx.font = '800 8px system-ui';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#38191d';
        ctx.fillText('MONSTER', car.x, car.y - car.radius - 12);
      }
    }
  }

  tireMarks(car) {
    const previous = this.lastTracks.get(car);
    const point = { x: car.x, y: car.y, angle: car.angle };
    if (previous && Math.hypot(point.x - previous.x, point.y - previous.y) < 7) return;
    this.lastTracks.set(car, point);
    if (!previous) return;
    this.tracks.push({ previous, point, width: car.radius * 0.65, life: 4 });
    if (this.tracks.length > 190) this.tracks.shift();
  }

  update(dt, game) {
    this.time += dt;
    this.kick *= Math.exp(-13 * dt);
    this.flash = Math.max(0, this.flash - dt);
    this.smokeClock -= dt;
    if (game.state === 'playing') {
      for (const car of [game.player, ...game.enemies]) this.tireMarks(car);
      if (this.smokeClock <= 0 && Math.hypot(game.player.vx, game.player.vy) > 82) {
        const p = game.player;
        this.spark(p.x - Math.cos(p.angle) * 17, p.y - Math.sin(p.angle) * 17,
          game.boost > 0 ? '#e7cc80' : '#846347', 2, 32, true);
        this.smokeClock = 0.044;
      }
      if (this.smokeClock <= 0) this.smokeClock = 0;
    }
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.exp(-3 * dt);
      p.vy *= Math.exp(-3 * dt);
    }
    for (const key of ['particles', 'rings', 'labels', 'tracks']) {
      this[key] = this[key].filter(item => (item.life -= dt) > 0);
    }
  }

  arena(ctx) {
    if (!this.backdrop || (!this.backdropHasImage && this.bg.complete && this.bg.naturalWidth)) {
      this.backdrop = document.createElement('canvas');
      this.backdrop.width = WIDTH * 2;
      this.backdrop.height = HEIGHT * 2;
      const art = this.backdrop.getContext('2d');
      art.scale(2, 2);
      const fade = art.createLinearGradient(0, 0, WIDTH, HEIGHT);
      fade.addColorStop(0, '#744730');
      fade.addColorStop(0.5, '#eed09a');
      fade.addColorStop(1, '#51332a');
      art.fillStyle = fade;
      art.fillRect(0, 0, WIDTH, HEIGHT);
      this.backdropHasImage = Boolean(this.bg.complete && this.bg.naturalWidth);
      if (this.backdropHasImage) art.drawImage(this.bg, 0, 0, WIDTH, HEIGHT);
      else {
        art.strokeStyle = '#443538';
        art.lineWidth = 22;
        art.beginPath();
        art.roundRect(ARENA.left - 10, ARENA.top - 14, ARENA.right - ARENA.left + 20, ARENA.bottom - ARENA.top + 28, 65);
        art.stroke();
        art.setLineDash([11, 8]);
        art.lineWidth = 5;
        art.strokeStyle = '#d99853';
        art.stroke();
      }
      const shade = art.createLinearGradient(0, 0, 0, HEIGHT);
      shade.addColorStop(0, '#181114ac');
      shade.addColorStop(0.21, '#3c20200a');
      shade.addColorStop(0.78, '#2b1b1700');
      shade.addColorStop(1, '#1a1116e0');
      art.fillStyle = shade;
      art.fillRect(0, 0, WIDTH, HEIGHT);
    }
    ctx.drawImage(this.backdrop, 0, 0, WIDTH, HEIGHT);
  }

  draw(game, joystick) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    this.arena(ctx);
    ctx.save();
    ctx.translate(Math.sin(this.time * 130) * this.kick, Math.cos(this.time * 109) * this.kick);

    for (const { point, previous, width, life } of this.tracks) {
      ctx.globalAlpha = Math.min(0.24, life * 0.12);
      ctx.strokeStyle = '#36231e';
      ctx.lineWidth = 2.2;
      for (const sign of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(previous.x - Math.sin(previous.angle) * width * sign, previous.y + Math.cos(previous.angle) * width * sign);
        ctx.lineTo(point.x - Math.sin(point.angle) * width * sign, point.y + Math.cos(point.angle) * width * sign);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (game.state === 'title') this.demo(ctx);
    else {
      for (const car of this.wrecks) this.car(ctx, car, { wreck: true });
      for (const item of game.loot) {
        const pulse = Math.sin(this.time * 5 + item.x) * 2;
        circle(ctx, item.x, item.y, 11 + pulse, '#ffe49345');
        ctx.save();
        ctx.translate(item.x, item.y - 2 - pulse);
        ctx.rotate(this.time * 1.5 + item.y);
        gear(ctx, item.value > 1 ? 8 : 6.5, PALETTE.scrap, '#956744');
        ctx.restore();
      }
      for (const enemy of game.enemies) this.car(ctx, enemy);
      if (game.player.hp > 0) {
        const p = game.player;
        ctx.strokeStyle = '#37eedaa7';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 25 + Math.sin(this.time * 6), 0, TAU);
        ctx.stroke();
        this.car(ctx, p, { player: true, saw: game.upgrades.saw, twins: game.upgrades.turrets, boosting: game.boost > 0 });
      }
      for (const shot of game.shots) {
        const length = Math.hypot(shot.vx, shot.vy);
        const span = shot.rocket ? 17 : 10;
        ctx.strokeStyle = shot.hostile ? '#ff674a' : '#fff3a3';
        ctx.lineWidth = shot.rocket ? 5 : 2.8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(shot.x - shot.vx / length * span, shot.y - shot.vy / length * span);
        ctx.lineTo(shot.x, shot.y);
        ctx.stroke();
        circle(ctx, shot.x, shot.y, shot.rocket ? 4.2 : 2, '#fffbe1');
      }
    }
    for (const p of this.particles) {
      ctx.globalAlpha = p.life / p.max * (p.smoke ? 0.36 : 1);
      circle(ctx, p.x, p.y, p.radius * (p.smoke ? 1.6 - p.life / p.max : 1), p.color);
    }
    for (const ring of this.rings) {
      ctx.globalAlpha = ring.life / ring.max * 0.86;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, wrap(6, ring.size, 1 - ring.life / ring.max), 0, TAU);
      ctx.stroke();
    }
    for (const label of this.labels) {
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.fillStyle = label.color;
      ctx.strokeStyle = '#392321';
      ctx.lineWidth = 2.8;
      ctx.font = '900 12px system-ui';
      ctx.textAlign = 'center';
      const y = label.y - 22 - (0.72 - label.life) * 37;
      ctx.strokeText(label.text, label.x, y);
      ctx.fillText(label.text, label.x, y);
    }
    ctx.restore();

    if (this.flash > 0) {
      ctx.fillStyle = 'rgba(236, 53, 37, ' + this.flash * 0.48 + ')';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    if (joystick && game.state === 'playing') {
      const { x, y, dx, dy } = joystick;
      circle(ctx, x, y, 33, '#161b235c');
      ctx.strokeStyle = '#ffe2bb80';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, 33, 0, TAU);
      ctx.stroke();
      circle(ctx, x + dx * 29, y + dy * 29, 13, '#6ff9e5bf');
    }
  }

  demo(ctx) {
    const t = this.time * 0.72;
    for (const [i, color] of [PALETTE.player, '#ff7053', '#efbc69'].entries()) {
      const a = t + i * TAU / 3;
      const x = 200 + Math.cos(a) * 105;
      const y = 358 + Math.sin(a) * 177;
      const angle = Math.atan2(Math.cos(a) * 177, -Math.sin(a) * 105);
      this.car(ctx, { x, y, angle, aim: angle + 0.3, radius: i === 2 ? 24 : 19, color },
        { player: true, saw: i === 1 ? 1 : 0, twins: i === 2, boosting: i === 0 });
    }
    for (let i = 0; i < 19; i++) {
      const x = ((i * 89 + this.time * (7 + i % 4)) % 400);
      const y = 138 + ((i * 71 - this.time * 9) % 440 + 440) % 440;
      circle(ctx, x, y, 0.8 + (i % 3) * 0.42, '#ffeec183');
    }
  }
}
