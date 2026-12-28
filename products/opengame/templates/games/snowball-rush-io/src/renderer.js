import { VIEW } from './config.js';
import { edgeRatio, randomFrom } from './game.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const perspective = .84;
const planeY = z => VIEW.z + (z - VIEW.z) * perspective;

function polygon(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function linear(ctx, y1, y2, colors) {
  const gradient = ctx.createLinearGradient(0, y1, 0, y2);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

export class SnowRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.landscape = document.createElement('canvas');
    this.image = new Image();
    this.image.onload = () => this.paintLandscape();
    this.image.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.falls = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const random = randomFrom(19283);
    this.flurries = Array.from({ length: 68 }, () => ({
      x: random() * W, y: random() * H, speed: 8 + random() * 25, size: .5 + random() * 1.5, alpha: .2 + random() * .55,
    }));
    this.grain = Array.from({ length: 155 }, () => [random(), random(), random()]);
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(width * ratio));
    this.canvas.height = Math.max(1, Math.round(height * ratio));
    this.landscape.width = this.canvas.width;
    this.landscape.height = this.canvas.height;
    this.paintLandscape();
  }

  paintLandscape() {
    const ctx = this.landscape.getContext('2d');
    ctx.setTransform(this.landscape.width / W, 0, 0, this.landscape.height / H, 0, 0);
    ctx.fillStyle = linear(ctx, 0, H, ['#091528', '#18344f', '#102742', '#080f25']);
    ctx.fillRect(0, 0, W, H);
    if (this.image.naturalWidth) {
      const fit = Math.max(W / this.image.naturalWidth, H / this.image.naturalHeight);
      const width = this.image.naturalWidth * fit;
      const height = this.image.naturalHeight * fit;
      ctx.globalAlpha = .68;
      ctx.drawImage(this.image, (W - width) / 2, (H - height) / 2, width, height);
      ctx.globalAlpha = 1;
    }
    const aurora = ctx.createRadialGradient(176, 287, 18, 176, 330, 254);
    aurora.addColorStop(0, '#53ecca6b');
    aurora.addColorStop(.51, '#23587973');
    aurora.addColorStop(1, '#10173100');
    ctx.fillStyle = aurora;
    ctx.fillRect(0, 0, W, H);
    this.mountains(ctx);
    for (const [x, y, n] of this.grain) {
      ctx.fillStyle = n > .66 ? '#c7faff61' : '#c7faff25';
      ctx.fillRect(x * W, y * H, n * 1.35 + .25, n * 1.35 + .25);
    }
  }

  mountains(ctx) {
    const ranges = [
      { y: 270, color: '#7ab6cb31', points: [[0, 26], [28, 9], [66, 22], [110, -22], [128, -11], [152, -32], [197, 1], [233, -16], [274, 15], [324, -18], [362, 14], [390, 2]] },
      { y: 306, color: '#0b223b8c', points: [[0, 11], [33, -38], [75, -18], [108, 12], [141, -3], [190, 24], [240, 14], [281, -9], [320, -41], [358, 2], [390, -12]] },
      { y: 356, color: '#08182eb5', points: [[0, -11], [38, -41], [67, -13], [102, 1], [155, 30], [234, 22], [276, 11], [325, -11], [358, -38], [390, -11]] },
    ];
    for (const range of ranges) {
      const points = range.points.map(([x, y]) => [x, y + range.y]);
      polygon(ctx, [...points, [W, range.y + 103], [0, range.y + 103]]);
      ctx.fillStyle = linear(ctx, range.y - 40, range.y + 95, [range.color, '#0a213931', '#0a213900']);
      ctx.fill();
    }
    polygon(ctx, [[12, 294], [33, 268], [75, 288], [53, 282], [46, 286], [35, 277], [27, 288]]);
    ctx.fillStyle = '#a1e2f63e';
    ctx.fill();
    polygon(ctx, [[298, 284], [320, 265], [343, 291], [326, 280], [321, 282], [316, 276]]);
    ctx.fill();
  }

  clearEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.falls.length = 0;
    this.shake = 0;
  }

  consume(events) {
    for (const event of events) {
      const effects = {
        snow: [7, 34], hit: [18, 94], throw: [15, 76], powder: [13, 58],
        fall: [23, 83], win: [42, 126], loss: [6, 35],
      };
      const [count, speed] = effects[event.type];
      this.burst(event.x, planeY(event.z) - 8, event.color, count, speed);
      if (event.points) {
        this.scorePopup(event);
      }
      if (event.type === 'fall') this.falls.push({ x: event.x, y: planeY(event.z), life: .6, color: event.color });
      if (event.player && event.type === 'hit') this.shake = Math.max(this.shake, 2.5 + event.strength * 4.5);
      if (event.type === 'fall' || event.type === 'win') this.shake = Math.max(this.shake, 5);
    }
  }

  scorePopup(event) {
    const big = event.type === 'fall';
    const x = Math.max(big ? 87 : 22, Math.min(W - (big ? 87 : 22), event.x + (big ? 0 : 17)));
    const y = planeY(event.z) - (big ? 27 : 36);
    const recent = !big && this.popups.find(popup => !popup.big && popup.life > .62 && Math.hypot(x - popup.x, y - popup.y) < 44);
    if (recent) {
      recent.points += event.points;
      recent.life = .9;
      recent.text = `+${recent.points}`;
      return;
    }
    const text = event.combo > 1 ? `×${event.combo} COMBO  +${event.points}` : `+${event.points}`;
    this.popups.push({ x, y, text, life: .9, big, points: event.points });
  }

  burst(x, y, color, count, speed) {
    if (this.reduced) count = Math.ceil(count / 3);
    for (let i = 0; i < count && this.particles.length < 260; i++) {
      const angle = Math.random() * TAU;
      const velocity = speed * (.28 + Math.random() * .75);
      const life = .25 + Math.random() * .48;
      this.particles.push({
        x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity - 12,
        life, max: life, size: .7 + Math.random() * 3.3, color: i % 3 ? color : '#f4ffff',
      });
    }
  }

  stepEffects(dt) {
    for (const part of this.particles) {
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 78 * dt;
      part.life -= dt;
    }
    for (const popup of this.popups) {
      popup.life -= dt;
      popup.y -= dt * 24;
    }
    for (const fall of this.falls) fall.life -= dt;
    this.particles = this.particles.filter(part => part.life > 0);
    this.popups = this.popups.filter(popup => popup.life > 0);
    this.falls = this.falls.filter(fall => fall.life > 0);
    this.shake *= Math.max(0, 1 - dt * 7);
  }

  draw(game, time, input) {
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.drawImage(this.landscape, 0, 0, W, H);
    ctx.save();
    if (game.phase !== 'title') ctx.translate(0, -26);
    if (!this.reduced && this.shake > .2) ctx.translate(Math.sin(time * 93) * this.shake, Math.cos(time * 76) * this.shake * .54);
    this.ice(ctx, game, time);
    for (const flake of game.snow) {
      if (flake.wait <= 0) this.powder(ctx, flake, time);
    }
    for (const fall of this.falls) this.ripple(ctx, fall);
    const items = [...game.rocks.map(body => ({ kind: 'rock', body })),
      ...game.actors.filter(body => body.alive).map(body => ({ kind: 'actor', body })),
      ...game.shots.map(body => ({ kind: 'shot', body }))].sort((a, b) => a.body.z - b.body.z);
    for (const { kind, body } of items) {
      if (kind === 'rock') this.crystal(ctx, body);
      else this.ball(ctx, body, kind, game, time);
    }
    this.drawEffects(ctx);
    ctx.restore();
    if (input) this.dragGuide(ctx, input);
    this.snowfall(ctx, this.reduced ? 2 : time);
  }

  ice(ctx, game, time) {
    const [pale, blue, deep, side, water] = game.level.ice;
    const top = game.rim.map(({ x, z }) => [VIEW.x + x * game.scale, planeY(VIEW.z + z * game.scale)]);
    const waterGlow = ctx.createRadialGradient(VIEW.x, 443, 35, VIEW.x, 443, 191);
    waterGlow.addColorStop(0, '#06132be8');
    waterGlow.addColorStop(.75, water + 'bc');
    waterGlow.addColorStop(1, water + '00');
    ellipse(ctx, VIEW.x, 447, 194, 121, waterGlow);
    const edgePulse = .55 + Math.sin(time * 6) * .3;
    for (let i = 0; i < top.length; i++) {
      const a = top[i], b = top[(i + 1) % top.length];
      if (a[0] <= b[0]) continue;
      const offset = 15 + (a[1] + b[1] - 700) * .055;
      polygon(ctx, [a, b, [b[0] + (b[0] - VIEW.x) * .04, b[1] + offset], [a[0] + (a[0] - VIEW.x) * .04, a[1] + offset]]);
      ctx.fillStyle = linear(ctx, Math.min(a[1], b[1]), Math.max(a[1], b[1]) + offset, [blue, side, water]);
      ctx.fill();
      ctx.strokeStyle = '#a4ecff37';
      ctx.lineWidth = .8;
      ctx.stroke();
      const bx = a[0] * .4 + b[0] * .6;
      const by = a[1] * .4 + b[1] * .6;
      polygon(ctx, [[bx - 4, by], [bx + 3, by], [bx, by + offset * .85]]);
      ctx.fillStyle = '#9beeff30';
      ctx.fill();
    }
    polygon(ctx, top);
    ctx.fillStyle = linear(ctx, VIEW.z - 120, VIEW.z + 124, [pale, blue, deep]);
    ctx.fill();
    ctx.save();
    ctx.clip();
    this.iceDetails(ctx, game, top);
    ctx.restore();
    polygon(ctx, top);
    ctx.strokeStyle = pale;
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.strokeStyle = game.scale < .995 ? `rgba(255,157,111,${edgePulse})` : '#f0ffffac';
    ctx.lineWidth = .85;
    ctx.stroke();
  }

  iceDetails(ctx, game, top) {
    const center = [VIEW.x, VIEW.z];
    for (let i = 0; i < top.length; i++) {
      const a = top[i], b = top[(i + 1) % top.length];
      const tip = [center[0] + (a[0] - center[0]) * .27, center[1] + (a[1] - center[1]) * .31];
      polygon(ctx, [a, b, tip, [a[0] * .59 + b[0] * .11 + center[0] * .3, a[1] * .59 + b[1] * .11 + center[1] * .3]]);
      ctx.fillStyle = ['#edffff23', '#164d9a26', '#edffff05'][i % 3];
      ctx.fill();
      if (i % 2 === 0) {
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(a[0] * .56 + tip[0] * .44 + 7, a[1] * .56 + tip[1] * .44);
        ctx.lineTo(tip[0], tip[1]);
        ctx.strokeStyle = '#e7ffff45';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    for (const [u, v, jitter] of this.grain) {
      const x = VIEW.x + (u - .5) * 344 * game.scale;
      const y = VIEW.z + (v - .5) * 255 * game.scale;
      ctx.fillStyle = jitter > .5 ? '#efffff6d' : '#21559a3d';
      ctx.fillRect(x, y, 1 + jitter * 3, .7 + jitter * .7);
      if (jitter > .94) {
        ctx.fillStyle = '#eeffff32';
        ctx.fillRect(x - 19, y + 6, 23, .8);
      }
    }
    ctx.beginPath();
    ctx.ellipse(VIEW.x, VIEW.z, 42 * game.scale, 31 * game.scale, 0, 0, TAU);
    ctx.strokeStyle = '#e9ffff66';
    ctx.setLineDash([3, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    ellipse(ctx, VIEW.x, VIEW.z, 3, 2.2, '#e5fcffa2');
    const sheen = ctx.createLinearGradient(72, 251, 302, 482);
    sheen.addColorStop(.31, '#f4ffff00');
    sheen.addColorStop(.47, '#f4ffff29');
    sheen.addColorStop(.53, '#f4ffff00');
    sheen.addColorStop(.7, '#f4ffff1b');
    sheen.addColorStop(.79, '#f4ffff00');
    ctx.fillStyle = sheen;
    ctx.fillRect(18, 222, 354, 310);
  }

  powder(ctx, flake, time) {
    const { x, z, size } = flake;
    const y = planeY(z);
    ellipse(ctx, x + 1, y + 2, size * 1.65, size * .78, '#245b986d');
    ellipse(ctx, x - 1, y - .2, size * 1.28, size * .82, '#d6f7f8');
    ellipse(ctx, x - size * .56, y - size * .48, size * .63, size * .47, '#f5ffff');
    if (Math.sin(time * 2.2 + x) > .72) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(x + size * .6, y - size - 1, 1.3, 1.3);
    }
  }

  crystal(ctx, rock) {
    const { x, r } = rock;
    const y = planeY(rock.z);
    ellipse(ctx, x + 3, y + 2, r * 1.43, r * .67, '#123d6e6b');
    polygon(ctx, [[x - r, y + 1], [x - r * .67, y - r * 1.1], [x + 2, y - r * 1.8], [x + r, y - r * .62], [x + r * .69, y + r * .43], [x - 2, y + r * .5]]);
    ctx.fillStyle = linear(ctx, y - r * 1.8, y + r, ['#dafdff', '#7ec7fc', '#285caa']);
    ctx.fill();
    polygon(ctx, [[x + 2, y - r * 1.8], [x + r, y - r * .62], [x + r * .69, y + r * .43], [x + 1, y + r * .31], [x + r * .32, y - r * .52]]);
    ctx.fillStyle = '#28518e91';
    ctx.fill();
    polygon(ctx, [[x + 2, y - r * 1.8], [x - r * .67, y - r * 1.1], [x - r * .13, y - r * .47], [x + r * .32, y - r * .52]]);
    ctx.fillStyle = '#f5ffff79';
    ctx.fill();
  }

  ball(ctx, body, kind, game, time) {
    const { x, r, look } = body;
    const player = body === game.player;
    const shot = kind === 'shot';
    const preview = game.phase === 'title';
    const y = planeY(body.z);
    const bob = preview ? Math.sin(time * 2.1 + x * .027) * 2.4 : 0;
    const center = y - r * .69 + bob;
    const danger = !preview && !shot && edgeRatio(body.x, body.z, game.rim) > game.scale * .87;
    if (shot) {
      for (let i = 3; i > 0; i--) {
        ellipse(ctx, x - body.vx * i * .037, center - body.vz * i * .031, r * (1 - i * .14), r * (1 - i * .15), look.flair + '35');
      }
    }
    ellipse(ctx, x + r * .14, y + 3, r * 1.13, r * .43, '#0b234d71');
    if (player || danger) {
      ctx.beginPath();
      ctx.ellipse(x, y + 1, r * 1.23, r * .53, 0, 0, TAU);
      ctx.lineWidth = player ? 2.2 : 1.3;
      ctx.strokeStyle = danger ? '#ffc0a2' : '#92faff';
      ctx.stroke();
    }
    const globe = ctx.createRadialGradient(x - r * .36, center - r * .48, r * .02, x, center, r * 1.06);
    globe.addColorStop(0, '#ffffff');
    globe.addColorStop(.38, look.light);
    globe.addColorStop(.65, look.flair);
    globe.addColorStop(.89, look.shade);
    globe.addColorStop(1, '#14375e');
    ellipse(ctx, x, center, r, r, globe);

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, center, r - .35, 0, TAU);
    ctx.clip();
    ctx.translate(x, center);
    ctx.rotate((preview ? time * .36 : body.spin * .48) + .37);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(-r * .41, (i - 1) * r * .47, r * 1.12, r * .37, -.21, .13, 2.8);
      ctx.strokeStyle = i % 2 ? '#fbffff68' : look.shade + '58';
      ctx.lineWidth = r * (i % 2 ? .05 : .085);
      ctx.stroke();
    }
    for (let i = 0; i < 14; i++) {
      const angle = i * 2.39;
      const radial = r * Math.sqrt((i + 1) / 16);
      ellipse(ctx, Math.cos(angle) * radial, Math.sin(angle) * radial, .6 + r * .021, .6 + r * .019, i % 2 ? '#efffff7b' : look.shade + '55');
    }
    ctx.restore();
    ellipse(ctx, x - r * .30, center - r * .47, r * .26, r * .11, '#ffffffb8');
    ellipse(ctx, x - r * .57, center - r * .26, r * .075, r * .07, '#ffffffa4');
    if (shot) return;
    if (player || !preview) {
      ctx.font = `850 ${player ? 10 : 8}px system-ui`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = '#133552';
      ctx.strokeText(look.name, x, center - r - 7);
      ctx.fillStyle = player ? '#ddffff' : look.light;
      ctx.fillText(look.name, x, center - r - 7);
    }
    if (player && !preview) {
      const dx = body.facingX * (r + 8), dy = body.facingZ * (r + 8) * perspective;
      ctx.save();
      ctx.translate(x + dx, y + dy);
      ctx.rotate(Math.atan2(dy, dx));
      polygon(ctx, [[5, 0], [-3, 3.5], [-2, 0], [-3, -3.5]]);
      ctx.fillStyle = '#e9ffff';
      ctx.fill();
      ctx.restore();
    }
  }

  ripple(ctx, fall) {
    const progress = 1 - fall.life / .6;
    ctx.globalAlpha = fall.life / .6;
    ctx.beginPath();
    ctx.ellipse(fall.x, fall.y + progress * 19, 6 + progress * 25, 3 + progress * 10, 0, 0, TAU);
    ctx.strokeStyle = fall.color;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  dragGuide(ctx, { x, y, dx, dy }) {
    const length = Math.hypot(dx, dy);
    const limit = Math.min(24, length) / (length || 1);
    ellipse(ctx, x, y, 26, 26, '#09274368');
    ctx.beginPath();
    ctx.arc(x, y, 26, 0, TAU);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#c6fbff8f';
    ctx.stroke();
    ellipse(ctx, x + dx * limit, y + dy * limit, 8, 8, '#bcfaffd6');
  }

  drawEffects(ctx) {
    for (const part of this.particles) {
      ctx.globalAlpha = part.life / part.max;
      polygon(ctx, [[part.x, part.y - part.size], [part.x + part.size, part.y], [part.x, part.y + part.size], [part.x - part.size, part.y]]);
      ctx.fillStyle = part.color;
      ctx.fill();
    }
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.textAlign = 'center';
      ctx.font = `900 ${popup.big ? 20 : 12}px system-ui`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#0b294f';
      ctx.strokeText(popup.text, popup.x, popup.y);
      ctx.fillStyle = popup.big ? '#ffde9b' : '#e7ffff';
      ctx.fillText(popup.text, popup.x, popup.y);
    }
    ctx.globalAlpha = 1;
  }

  snowfall(ctx, time) {
    for (const flake of this.flurries) {
      const x = (flake.x + time * flake.speed * .44) % W;
      const y = (flake.y + time * flake.speed) % H;
      ctx.globalAlpha = flake.alpha;
      ellipse(ctx, x, y, flake.size, flake.size * .93, '#ddfbff');
    }
    ctx.globalAlpha = 1;
  }
}
