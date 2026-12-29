import { FIELD, HEIGHT, LOOT, PALETTE as P, WEAPONS, WIDTH } from './config.js';
import { clamp, randomFrom } from './game.js';

const TAU = Math.PI * 2;
const circle = (ctx, x, y, r) => {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
};
const line = (ctx, x, y, endX, endY) => {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.stroke();
};

function round(ctx, x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function gradient(ctx, x, y, endY, top, bottom) {
  const paint = ctx.createLinearGradient(x, y, x, endY);
  paint.addColorStop(0, top);
  paint.addColorStop(1, bottom);
  return paint;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.terrain = document.createElement('canvas');
    this.terrain.width = WIDTH * 2;
    this.terrain.height = HEIGHT * 2;
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.random = randomFrom(386);
    this.stage = null;
    this.clear();
  }

  clear() {
    this.effects = [];
    this.labels = [];
    this.shake = 0;
    this.red = 0;
    this.lootFlash = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (width === this.canvas.width && height === this.canvas.height) return;
    this.canvas.width = width;
    this.canvas.height = height;
  }

  buildTerrain(stage) {
    this.stage = stage;
    const ctx = this.terrain.getContext('2d');
    const random = randomFrom(151 + stage.threat * 53);
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, WIDTH, HEIGHT);

    const floor = ctx.createLinearGradient(0, 90, 0, HEIGHT);
    floor.addColorStop(0, 'rgba(29,43,43,0)');
    floor.addColorStop(.19, 'rgba(40,51,45,.69)');
    floor.addColorStop(.55, 'rgba(30,45,44,.86)');
    floor.addColorStop(1, 'rgba(16,26,28,.98)');
    ctx.fillStyle = floor;
    ctx.fillRect(0, 90, WIDTH, HEIGHT - 90);

    const roads = [
      [[-65, 439], [130, 365], [268, 355], [500, 440]],
      [[117, 125], [156, 246], [204, 416], [210, 501], [281, 751]],
    ];
    for (const points of roads) {
      ctx.beginPath();
      for (const [i, [x, y]] of points.entries()) i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(3,11,12,.25)';
      ctx.lineWidth = 66;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(127,121,94,.19)';
      ctx.lineWidth = 59;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(33,42,40,.49)';
      ctx.lineWidth = 54;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(208,181,111,.20)';
      ctx.setLineDash([11, 12]);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    for (let x = 15; x < WIDTH; x += 30) {
      ctx.strokeStyle = 'rgba(183,212,191,.085)';
      ctx.lineWidth = .6;
      line(ctx, x, 137, x, HEIGHT);
      for (let y = 147; y < HEIGHT; y += 30) {
        ctx.fillStyle = 'rgba(171,219,197,.15)';
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }
    for (let y = 147; y < HEIGHT; y += 30) {
      ctx.strokeStyle = 'rgba(183,212,191,.07)';
      line(ctx, 0, y, WIDTH, y);
    }
    for (let i = 0; i < 2600; i++) {
      const x = random() * WIDTH;
      const y = 120 + random() * 560;
      const size = 1 + random() * 4;
      ctx.fillStyle = i % 5 === 0 ? 'rgba(197,168,105,.16)' : 'rgba(0,12,11,.17)';
      ctx.fillRect(x, y, size, .5 + random() * 2);
    }
    this.paintPad(ctx, 207, 551);
    this.paintPad(ctx, 354, 266);
    this.paintPad(ctx, 96, 308);

    for (let i = 0; i < 25; i++) {
      const x = 25 + random() * 370;
      const y = 185 + random() * 440;
      if (x > 133 && x < 267) continue;
      this.rubble(ctx, x, y, random);
    }
    for (const box of stage.cover) this.paintCover(ctx, box);
  }

  paintPad(ctx, x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-.17);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(251,208,124,.30)';
    ctx.setLineDash([7, 5]);
    round(ctx, -23, -23, 46, 46, 8);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(248,204,124,.22)';
    ctx.fillRect(-8, -10, 3, 20);
    ctx.fillRect(5, -10, 3, 20);
    ctx.fillRect(-5, -1, 10, 3);
    ctx.restore();
  }

  rubble(ctx, x, y, random) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(random() * TAU);
    ctx.fillStyle = 'rgba(4,13,14,.55)';
    ctx.fillRect(-4, -2, 16, 8);
    ctx.fillStyle = '#4b5248';
    ctx.fillRect(-6, -5, 14, 7);
    ctx.fillStyle = '#686858';
    ctx.fillRect(-5, -5, 12, 1);
    ctx.restore();
  }

  paintCover(ctx, [x, y, w, h, material]) {
    const cargo = material === 'cargo';
    ctx.fillStyle = 'rgba(2,10,11,.38)';
    round(ctx, x + 4, y + 10, w + 12, h + 8, 5);
    ctx.fill();
    ctx.fillStyle = cargo ? '#303828' : '#2e3938';
    round(ctx, x, y + 2, w, h, 3);
    ctx.fill();
    ctx.fillStyle = gradient(ctx, x, y, y + h, cargo ? '#8b7952' : '#6c7768', cargo ? '#4b4d3f' : '#424e49');
    round(ctx, x, y - 5, w, h, 3);
    ctx.fill();
    ctx.strokeStyle = cargo ? '#ae9662' : '#859080';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(13,22,24,.34)';
    ctx.fillRect(x + 5, y, w - 10, h - 10);
    ctx.strokeStyle = cargo ? 'rgba(200,177,123,.36)' : 'rgba(180,197,170,.26)';
    if (cargo) {
      for (let offset = 8; offset < w - 4; offset += 6) line(ctx, x + offset, y + 1, x + offset, y + h - 11);
      ctx.fillStyle = 'rgba(10,16,15,.58)';
      ctx.fillRect(x + 6, y + h - 13, w - 12, 8);
      ctx.fillStyle = '#b49a62';
      for (let offset = 9; offset < 29; offset += 5) ctx.fillRect(x + offset, y + h - 11, 2, 4);
    } else {
      line(ctx, x + 6, y + h * .42, x + w - 6, y + h * .42);
      line(ctx, x + w * .57, y, x + w * .57, y + h - 10);
      ctx.fillStyle = '#9a997c';
      ctx.fillRect(x + 8, y + 3, 15, 3);
    }
    ctx.fillStyle = cargo ? '#c9b075' : '#a1a698';
    for (const bx of [x + 2, x + w - 5]) {
      ctx.fillRect(bx, y - 3, 3, 3);
      ctx.fillRect(bx, y + h - 10, 3, 3);
    }
  }

  consume(events) {
    for (const e of events) {
      switch (e.type) {
        case 'shot':
          this.burst(e, e.color || P.danger, e.friendly ? 5 : 3, 92);
          if (e.friendly) this.shake = Math.max(this.shake, 1.1);
          break;
        case 'impact':
          this.burst(e, e.friendly ? P.amber : P.danger, e.actor ? 8 : 4, 102);
          break;
        case 'hit':
          this.popup(e, P.pale, 13);
          break;
        case 'kill':
          this.burst(e, P.amber, 24, 175);
          this.popup(e, P.amber, 22);
          this.shake = Math.max(this.shake, 4.5);
          break;
        case 'stormOut':
          this.burst(e, P.danger, 12, 100);
          break;
        case 'loot':
          this.burst(e, e.color || P.teal, 18, 123);
          this.popup(e, e.color || P.teal, 14);
          this.lootFlash = .35;
          break;
        case 'ring':
          this.popup(e, P.danger, 15);
          break;
        case 'damage':
          this.red = .32;
          this.shake = Math.max(this.shake, 4);
          break;
        case 'drop':
          this.burst({ x: 207, y: 551 }, P.teal, 28, 180);
          break;
        case 'victory':
          this.burst(e, P.teal, 44, 220);
          this.burst(e, P.amber, 34, 180);
          break;
      }
    }
  }

  burst({ x, y, angle }, color, count, pace) {
    for (let i = 0; i < count; i++) {
      const direction = Number.isFinite(angle) ? angle + (this.random() - .5) * 1.2 : this.random() * TAU;
      const speed = pace * (.23 + this.random() * .77);
      const life = .13 + this.random() * .46;
      this.effects.push({ x, y, dx: Math.cos(direction) * speed, dy: Math.sin(direction) * speed, color, life, total: life, r: 1 + this.random() * 2.2 });
    }
  }

  popup({ x, y, text }, color, size) {
    this.labels.push({ x: clamp(x, 56, WIDTH - 56), y, text, color, size, life: .95 });
  }

  draw(game, dt, time) {
    const ctx = this.ctx;
    const preview = game.phase === 'title';
    const paused = game.phase === 'paused';
    if (this.stage !== game.stage) this.buildTerrain(game.stage);
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
    this.backdrop(ctx);
    ctx.save();
    if (!paused && this.shake > .1) {
      ctx.translate((this.random() - .5) * this.shake * 2, (this.random() - .5) * this.shake * 2);
      this.shake *= Math.exp(-dt * 14);
    }
    ctx.drawImage(this.terrain, 0, 0, WIDTH, HEIGHT);
    this.paintRing(ctx, game, time, preview);
    for (const item of game.loot) this.paintLoot(ctx, item, time);
    if (!preview) this.paintAim(ctx, game);
    for (const actor of [...game.enemies, game.player].sort((a, b) => a.y - b.y)) {
      const friendly = actor === game.player;
      const previewPose = preview && friendly ? { ...actor, x: 208, y: 356, angle: -.83 + Math.sin(time * 1.2) * .17 } : actor;
      this.paintActor(ctx, previewPose, friendly, time, preview);
    }
    for (const bullet of game.bullets) this.paintBullet(ctx, bullet);
    this.paintEffects(ctx, paused ? 0 : dt);
    if (preview) this.paintScanner(ctx, time, game.index);
    ctx.restore();

    if (!preview) {
      const outside = Math.hypot(game.player.x - game.ring.x, game.player.y - game.ring.y) > game.ring.radius;
      this.red = Math.max(0, this.red - (paused ? 0 : dt));
      this.lootFlash = Math.max(0, this.lootFlash - (paused ? 0 : dt));
      const danger = Math.max(this.red * .95, outside ? .13 + Math.sin(time * 5) * .04 : 0);
      if (danger > 0) this.edgeGlow(ctx, 'rgba(255,84,61,' + danger + ')');
      else if (this.lootFlash > 0) this.edgeGlow(ctx, 'rgba(100,255,212,' + this.lootFlash * .46 + ')');
    }
  }

  backdrop(ctx) {
    ctx.fillStyle = gradient(ctx, 0, 0, HEIGHT, P.sky, P.ink);
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const { naturalWidth: w, naturalHeight: h } = this.background;
    if (w && h) {
      const scale = Math.max(WIDTH / w, HEIGHT / h);
      ctx.drawImage(this.background, (WIDTH - w * scale) / 2, (HEIGHT - h * scale) / 2, w * scale, h * scale);
    }
    const veil = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    veil.addColorStop(0, 'rgba(6,14,19,.56)');
    veil.addColorStop(.31, 'rgba(6,17,21,.09)');
    veil.addColorStop(.55, 'rgba(18,27,24,.24)');
    veil.addColorStop(1, 'rgba(8,14,17,.83)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  paintRing(ctx, game, time, preview) {
    const ring = preview ? { x: 210, y: 305, radius: 152 + Math.sin(time * 1.45) * 3 } : game.ring;
    const { x, y, radius } = ring;
    if (!preview) {
      ctx.beginPath();
      ctx.rect(0, 0, WIDTH, HEIGHT);
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, TAU);
      ctx.fillStyle = 'rgba(143,49,38,.29)';
      ctx.fill('evenodd');
      ctx.save();
      ctx.clip('evenodd');
      ctx.strokeStyle = 'rgba(255,124,78,.11)';
      ctx.lineWidth = 1;
      for (let track = -HEIGHT; track < WIDTH; track += 16) line(ctx, track, 0, track + HEIGHT, HEIGHT);
      ctx.restore();
    }
    const closing = !preview && game.warning;
    circle(ctx, x, y, radius);
    ctx.lineWidth = 7;
    ctx.strokeStyle = closing ? 'rgba(255,137,86,.15)' : 'rgba(115,255,221,.14)';
    ctx.stroke();
    ctx.strokeStyle = closing ? 'rgba(255,168,107,.86)' : 'rgba(133,255,224,.78)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    circle(ctx, x, y, radius + 8);
    ctx.setLineDash([2, 9]);
    ctx.lineDashOffset = -time * 13;
    ctx.lineWidth = 1;
    ctx.strokeStyle = closing ? 'rgba(255,170,116,.54)' : 'rgba(122,242,215,.48)';
    ctx.stroke();
    ctx.setLineDash([]);

    if (!preview && !closing) {
      const [endX, endY, endRadius] = game.stage.end;
      circle(ctx, endX, endY, endRadius);
      ctx.strokeStyle = 'rgba(202,248,228,.26)';
      ctx.setLineDash([4, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  paintLoot(ctx, item, time) {
    const { x, y, kind } = item;
    const { color } = LOOT[kind];
    const lift = Math.sin(time * 3.5 + x * .08) * 2;
    ctx.save();
    ctx.translate(x, y + lift);
    circle(ctx, 0, 2, 14);
    ctx.fillStyle = '#111c21';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.globalAlpha = .48;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.rotate(Math.PI / 4);
    round(ctx, -8, -8, 16, 16, 3);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.rotate(-Math.PI / 4);
    ctx.fillStyle = '#15232a';
    ctx.strokeStyle = '#15232a';
    ctx.lineWidth = 2.4;
    if (kind === 'med') {
      line(ctx, -4, 0, 4, 0);
      line(ctx, 0, -4, 0, 4);
    } else if (kind === 'armor') {
      ctx.beginPath();
      ctx.moveTo(-4, -3);
      ctx.lineTo(4, -3);
      ctx.lineTo(3, 1);
      ctx.lineTo(0, 4);
      ctx.lineTo(-3, 1);
      ctx.fill();
    } else {
      ctx.fillRect(-5, -1, 10, 2.5);
      ctx.fillRect(-1, 1, 2, 3);
      ctx.fillRect(-4, 1, 2, 2);
    }
    ctx.restore();
  }

  paintActor(ctx, actor, friendly, time, preview) {
    const { x, y, angle, flash } = actor;
    const color = friendly ? P.teal : [P.danger, P.amber, '#ff9b84', '#f4a6ce'][actor.squad % 4];
    ctx.save();
    ctx.translate(x, y);
    const bob = Math.sin(time * 5 + x) * .65;
    ctx.fillStyle = 'rgba(4,12,14,.64)';
    ctx.beginPath();
    ctx.ellipse(2, 6, friendly ? 17 : 14, 10, 0, 0, TAU);
    ctx.fill();
    circle(ctx, 0, 0, friendly ? 16 : 13);
    ctx.strokeStyle = color;
    ctx.globalAlpha = friendly ? .68 : .43;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.rotate(angle);
    const size = friendly ? 1.12 : .93;
    ctx.scale(size, size);
    ctx.translate(bob, 0);
    ctx.fillStyle = '#192325';
    round(ctx, -11, -8, 19, 16, 4);
    ctx.fill();
    ctx.fillStyle = gradient(ctx, 0, -9, 11, friendly ? '#85b8aa' : '#9b7c64', '#283936');
    for (const offset of [-9, 4]) {
      round(ctx, -4, offset, 11, 5, 2);
      ctx.fill();
    }
    ctx.fillStyle = '#0a171c';
    round(ctx, 3, 2, 18, 5, 1.5);
    ctx.fill();
    ctx.fillStyle = friendly ? WEAPONS[actor.weapon].color : '#d1a080';
    ctx.fillRect(8, 2, 12, 1.5);
    ctx.fillStyle = gradient(ctx, 0, -9, 8, flash ? '#fff9cb' : friendly ? '#b4edcf' : '#ffe0b0', friendly ? '#285b52' : '#715247');
    circle(ctx, 0, 0, 8);
    ctx.fill();
    ctx.strokeStyle = friendly ? '#c0ffe5' : '#edc397';
    ctx.lineWidth = .8;
    ctx.stroke();
    ctx.fillStyle = '#1b2b31';
    round(ctx, 3, -5, 4, 10, 1.6);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillRect(5, -3.5, 1.5, 7);
    ctx.restore();

    if (!friendly && !preview && actor.hp < actor.maxHp) {
      ctx.fillStyle = '#182023';
      ctx.fillRect(-11, -21, 22, 3);
      ctx.fillStyle = color;
      ctx.fillRect(-11, -21, 22 * actor.hp / actor.maxHp, 3);
    }
    if (friendly) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(-4, -25);
      ctx.lineTo(4, -25);
      ctx.lineTo(0, -20);
      ctx.fill();
    }
    ctx.restore();
  }

  paintAim(ctx, game) {
    const target = game.aim || game.lock;
    if (!target) return;
    const { x, y } = target;
    ctx.strokeStyle = game.aim ? P.teal : 'rgba(255,204,128,.78)';
    ctx.lineWidth = 1;
    for (const [a, b] of [[-1,-1],[1,-1],[-1,1],[1,1]]) {
      ctx.beginPath();
      ctx.moveTo(x + a * 8, y + b * 15);
      ctx.lineTo(x + a * 15, y + b * 15);
      ctx.lineTo(x + a * 15, y + b * 8);
      ctx.stroke();
    }
  }

  paintBullet(ctx, { x, y, vx, vy, color, friendly }) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = color || P.danger;
    ctx.lineWidth = friendly ? 2.5 : 2;
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 9;
    line(ctx, x - vx * .021, y - vy * .021, x, y);
    ctx.shadowBlur = 0;
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fff4cb';
    line(ctx, x - vx * .01, y - vy * .01, x, y);
    ctx.lineCap = 'butt';
  }

  paintEffects(ctx, dt) {
    this.effects = this.effects.filter((part) => {
      part.life -= dt;
      if (part.life <= 0) return false;
      part.x += part.dx * dt;
      part.y += part.dy * dt;
      part.dy += 100 * dt;
      ctx.globalAlpha = part.life / part.total;
      ctx.fillStyle = part.color;
      ctx.fillRect(part.x, part.y, part.r * 1.8, part.r);
      return true;
    });
    this.labels = this.labels.filter((label) => {
      label.life -= dt;
      if (label.life <= 0) return false;
      label.y -= dt * 37;
      ctx.globalAlpha = Math.min(1, label.life * 3.5);
      ctx.font = '900 ' + label.size + 'px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#102027';
      ctx.fillStyle = label.color;
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillText(label.text, label.x, label.y);
      return true;
    });
    ctx.globalAlpha = 1;
  }

  paintScanner(ctx, time, stage) {
    ctx.save();
    const beamY = 150 + (time * 24 % 245);
    ctx.fillStyle = gradient(ctx, 0, beamY - 54, beamY, 'rgba(130,255,215,0)', 'rgba(130,255,215,.15)');
    ctx.fillRect(24, beamY - 54, 372, 54);
    ctx.strokeStyle = 'rgba(127,255,218,.34)';
    ctx.lineWidth = 1;
    line(ctx, 24, beamY, 396, beamY);
    for (let i = 0; i < 30; i++) {
      const x = (i * 83.7 + time * (i % 3 + 3)) % WIDTH;
      const y = 113 + (i * 31.4 + Math.sin(i + time) * 12) % 301;
      ctx.fillStyle = i % 3 ? 'rgba(255,207,117,.5)' : 'rgba(126,255,222,.55)';
      ctx.fillRect(x, y, i % 5 === 0 ? 2 : 1, 1);
    }
    ctx.font = '700 9px ui-monospace, monospace';
    ctx.fillStyle = '#b6d7cc';
    ctx.textAlign = 'left';
    ctx.fillText(' SECTOR ' + String(stage + 1).padStart(2, '0'), 27, 159);
    ctx.textAlign = 'right';
    ctx.fillText('LIVE RECON ', 393, 159);
    ctx.strokeStyle = 'rgba(193,230,218,.53)';
    for (const [x, y, dx, dy] of [[24,144,1,1],[396,144,-1,1],[24,401,1,-1],[396,401,-1,-1]]) {
      line(ctx, x, y, x + 8 * dx, y);
      line(ctx, x, y, x, y + 8 * dy);
    }
    ctx.restore();
  }

  edgeGlow(ctx, color) {
    const glow = ctx.createRadialGradient(WIDTH / 2, HEIGHT / 2, 140, WIDTH / 2, HEIGHT / 2, 420);
    glow.addColorStop(0, 'transparent');
    glow.addColorStop(1, color);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }
}
