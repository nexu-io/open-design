import { INK, RIVALS, STAGES, VIEW } from './config.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const PLAYER = { coat: '#197977', light: '#8df3d5' };
const TORCHES = [[36, 400], [357, 398], [72, 303], [323, 300], [111, 239], [280, 239]];
const BRAZIERS = [[19, 125], [371, 125], [12, 292], [378, 292], [11, 493], [379, 493]];
const alpha = (color, opacity) => color + Math.round(opacity * 255).toString(16).padStart(2, '0');

function oval(c, x, y, rx, ry, color) {
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, TAU);
  c.fill();
}

function polygon(c, points, color, edge) {
  c.beginPath();
  c.moveTo(...points[0]);
  for (const point of points.slice(1)) c.lineTo(...point);
  c.closePath();
  c.fillStyle = color;
  c.fill();
  if (edge) {
    c.strokeStyle = edge;
    c.stroke();
  }
}

function arc(c, radius, start, end, color, width = 1) {
  c.beginPath();
  c.arc(0, 0, radius, start, end);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

function paint(c, x0, y0, x1, y1, stops) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  return g;
}

function glow(c, x, z, radius, color, opacity = 1) {
  const g = c.createRadialGradient(x, z, 0, x, z, radius);
  g.addColorStop(0, alpha(color, .72 * opacity));
  g.addColorStop(.25, alpha(color, .22 * opacity));
  g.addColorStop(1, alpha(color, 0));
  oval(c, x, z, radius, radius, g);
}

function seal(c, radius, color, turn = 0) {
  c.save();
  c.rotate(turn);
  arc(c, radius, 0, TAU, alpha(color, .7), 1);
  arc(c, radius - 5, 0, TAU, alpha(color, .36), 1);
  arc(c, radius + 8, 0, TAU, alpha(color, .24), 1);
  for (let i = 0; i < 12; i++) {
    c.rotate(TAU / 12);
    c.fillStyle = alpha(color, i % 3 === 0 ? .95 : .4);
    c.fillRect(radius + 3, -1, i % 3 === 0 ? 13 : 5, 2);
  }
  c.restore();
}

function fighter(c, x, z, kind, aim, stride, time, strike = 0, lit = false, scale = 1) {
  const spec = RIVALS[kind] ?? PLAYER;
  const face = Math.cos(aim) < -.09 ? -1 : 1;
  const walk = Math.sin(time * 22 + x * .04) * stride;
  const size = (kind === 'master' ? 1.5 : kind === 'guard' ? 1.16 : kind === 'rush' ? .91 : 1) * scale;
  c.save();
  c.translate(x, z);
  c.scale(size * face, size);
  oval(c, 0, 3, 21, 7, '#100b1bc9');
  if (kind === 'hero') {
    oval(c, 0, 0, 20, 7, '#47f3cf1c');
    c.strokeStyle = '#8df3d58e';
    c.lineWidth = 1;
    c.stroke();
  }
  c.translate(0, walk * 1.8);
  c.lineCap = 'round';
  for (const side of [-1, 1]) {
    const foot = side * (7 + walk * 4);
    c.beginPath();
    c.moveTo(side * 5, -14);
    c.lineTo(foot, -3);
    c.lineTo(foot + 3.5, 1);
    c.strokeStyle = '#170f22';
    c.lineWidth = 7;
    c.stroke();
    c.strokeStyle = '#4c3a50';
    c.lineWidth = 2;
    c.stroke();
  }
  const fabric = paint(c, -18, -38, 15, -7, [[0, lit ? INK.pearl : spec.light], [.33, spec.coat], [1, '#271630']]);
  polygon(c, [[-12, -34], [10, -34], [13, -20], [18, -9], [3, -11], [-2, -15], [-13, -9], [-15, -17]], fabric, '#160f22');
  polygon(c, [[-12, -32], [-9, -34], [3, -23], [14, -23], [13, -20], [-1, -20]], '#ffe7bd');
  polygon(c, [[-13, -22], [12, -21], [11, -16], [-13, -17]], '#24172c');
  oval(c, 1, -19, 3, 2, spec.light);

  const reach = strike > 0 ? 10 : walk * 3;
  polygon(c, [[10, -34], [15, -31], [23 + reach, -25 - reach * .42], [17 + reach, -21 - reach * .42], [9, -25]], fabric, '#160f22');
  oval(c, 22 + reach, -24 - reach * .42, 3.8, 3, '#ffbf9b');
  polygon(c, [[-12, -34], [-8, -28], [-13, -21], [-20, -21], [-19, -26]], fabric, '#160f22');
  oval(c, -18, -22, 3.1, 2.6, '#ffbf9b');

  const skin = paint(c, -7, -48, 10, -34, [[0, '#ffe3b3'], [.65, '#efab8e'], [1, '#8c4356']]);
  oval(c, 1, -39, 9, 10, skin);
  polygon(c, [[-9, -38], [-11, -44], [-8, -49], [-4, -51], [-2, -55], [4, -50], [10, -47], [12, -43], [3, -44], [0, -39], [-2, -44], [-7, -38]], '#211528');
  polygon(c, [[-9, -45], [-3, -49], [4, -49], [9, -46], [1, -46]], '#594052');
  c.fillStyle = '#401e33';
  c.fillRect(5, -40, 4, 1.5);
  if (kind === 'hero' || kind === 'master') {
    const ribbon = Math.sin(time * 7) * 4;
    polygon(c, [[-10, -45], [9, -45], [10, -42], [-10, -42], [-22, -39 + ribbon], [-36, -43 + ribbon], [-23, -42 + ribbon]], spec.light);
  }
  if (kind === 'sage') {
    polygon(c, [[-16, -44], [-9, -52], [0, -59], [12, -49], [17, -44], [1, -43]], fabric, '#20142c');
  }
  c.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.c = canvas.getContext('2d');
    this.scenery = document.createElement('canvas');
    this.bg = new Image();
    this.bg.src = new URL('../assets/bg.jpg', import.meta.url).href;
    this.bg.onload = () => { this.backdrop = ''; };
    this.time = 0;
    this.effects = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.embers = Array.from({ length: 32 }, (_, i) => ({
      x: (i * 67.81) % W, z: (i * 89.51) % H, speed: 10 + i % 21, size: .65 + i % 4 * .34,
    }));
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(bounds.width * dpr);
    this.canvas.height = Math.round(bounds.height * dpr);
    this.scenery.width = this.canvas.width;
    this.scenery.height = this.canvas.height;
    this.backdrop = '';
  }

  clear() {
    this.effects.length = 0;
    this.shake = 0;
  }

  backdropImage(stage, title) {
    const name = stage.name + title;
    if (this.backdrop === name) return;
    this.backdrop = name;
    const c = this.scenery.getContext('2d');
    c.setTransform(this.scenery.width / W, 0, 0, this.scenery.height / H, 0, 0);
    c.fillStyle = paint(c, 0, 0, W, H, [[0, '#22183b'], [.51, '#8e4c5b'], [.68, '#61404c'], [1, '#1a1329']]);
    c.fillRect(0, 0, W, H);
    if (this.bg.complete && this.bg.naturalWidth) {
      const fit = Math.max(W / this.bg.naturalWidth, H / this.bg.naturalHeight);
      const w = this.bg.naturalWidth * fit;
      const h = this.bg.naturalHeight * fit;
      c.drawImage(this.bg, (W - w) * (title ? .53 : .48), (H - h) / 2, w, h);
    }
    if (title) {
      glow(c, 195, 347, 176, stage.tint, .8);
      c.fillStyle = paint(c, 0, 0, 0, H, [[0, '#170e2852'], [.5, '#170e2800'], [1, '#160f21eb']]);
      c.fillRect(0, 0, W, H);
      return;
    }
    c.fillStyle = paint(c, 0, 0, 0, H, [[0, '#170e2888'], [.3, '#24163021'], [.67, '#1c152754'], [1, '#140d22']]);
    c.fillRect(0, 0, W, H);
    const floor = paint(c, 0, 105, 0, H, [[0, '#272039e8'], [.53, '#49334bbd'], [1, '#21172eeb']]);
    const deck = [[11, 110], [379, 110], [448, H], [-58, H]];
    polygon(c, deck, floor, alpha(stage.tint, .29));
    c.save();
    c.beginPath();
    c.moveTo(...deck[0]);
    for (const point of deck.slice(1)) c.lineTo(...point);
    c.closePath();
    c.clip();
    for (let row = 0; row < 13; row++) {
      const z0 = 108 + 602 * (row / 13) ** 1.34;
      const z1 = 108 + 602 * ((row + 1) / 13) ** 1.34;
      const span0 = 35 + z0 * .068;
      const span1 = 35 + z1 * .068;
      for (let column = -6; column < 6; column++) {
        const i = column + (row % 2) * .5;
        const corners = [
          [195 + i * span0 + 1, z0 + 1],
          [195 + (i + 1) * span0 - 1, z0 + 1],
          [195 + (i + 1) * span1 - 1, z1 - 1],
          [195 + i * span1 + 1, z1 - 1],
        ];
        const shade = Math.abs((column * 17 + row * 11) % 7);
        polygon(c, corners, shade % 2 ? alpha(stage.tint, .024 + shade * .007) : '#17112c3a', '#130e224d');
      }
    }
    c.fillStyle = alpha(stage.tint, .3);
    c.fillRect(12, 112, 366, 1);
    c.fillStyle = '#201528a6';
    c.fillRect(12, 114, 366, 7);
    c.restore();
    c.save();
    c.translate(195, 435);
    c.scale(1, .48);
    c.globalAlpha = .31;
    seal(c, 113, stage.tint, Math.PI / 12);
    c.rotate(Math.PI / 4);
    c.strokeStyle = stage.tint;
    c.strokeRect(-48, -48, 96, 96);
    c.rotate(Math.PI / 4);
    c.strokeRect(-48, -48, 96, 96);
    c.restore();
    for (const [x, z] of BRAZIERS) {
      oval(c, x, z + 10, 12, 5, '#160e26b5');
      polygon(c, [[x - 4, z + 9], [x - 2, z - 2], [x + 3, z - 2], [x + 5, z + 9]], '#38243e', '#150f25');
      polygon(c, [[x - 9, z - 8], [x + 9, z - 8], [x + 5, z - 1], [x - 5, z - 1]], '#61404f', '#22162d');
      oval(c, x, z - 8, 9, 2, alpha(stage.tint, .7));
    }
  }

  atmosphere(tint, title) {
    const c = this.c;
    const lights = title ? TORCHES : BRAZIERS;
    for (const [x, z] of lights) {
      const pulse = .7 + .19 * Math.sin(this.time * 8 + x);
      const y = title ? z : z - 12;
      glow(c, x, y, 32, '#ff9a50', pulse);
      if (!title) {
        oval(c, x, y, 4, 7 * pulse, '#ff9850');
        oval(c, x, y + 2, 1.8, 4 * pulse, '#ffedaf');
      }
    }
    for (const ember of this.embers) {
      const x = ember.x + 11 * Math.sin(this.time * 1.3 + ember.z);
      const z = (ember.z - this.time * ember.speed % H + H) % H;
      const opacity = .18 + .32 * (.5 + .5 * Math.sin(ember.x + this.time * 2));
      oval(c, x, z, ember.size, ember.size * 1.25, alpha(tint, opacity));
    }
  }

  title(stage) {
    const c = this.c;
    const time = this.reduced ? 0 : this.time;
    c.save();
    c.translate(195, 339);
    const halo = c.createRadialGradient(0, 0, 46, 0, 0, 137);
    halo.addColorStop(0, '#170e24dc');
    halo.addColorStop(.67, '#3a223a9c');
    halo.addColorStop(1, '#46263d00');
    oval(c, 0, 0, 137, 137, halo);
    seal(c, 98, stage.tint, time * .07);
    arc(c, 84, 0, TAU, alpha(INK.pearl, .24));
    for (let i = 0; i < 7; i++) {
      const ink = paint(c, -105, -60, 100, 56, [[0, '#ca633500'], [.35, stage.tint], [.62, INK.pearl], [1, '#ffc77700']]);
      arc(c, 94 + 3 * i, .35 + i * .08, 2.54 + i * .035, ink, 7 - i * .8);
    }
    c.save();
    c.rotate(-.73);
    c.scale(1.13, .47);
    arc(c, 106, -.23, 3.9, alpha(INK.gold, .69), 3);
    arc(c, 111, .3, 3.47, alpha(INK.pearl, .46), 1);
    c.restore();
    c.font = '800 58px ui-serif, Georgia, serif';
    c.textAlign = 'center';
    c.fillStyle = alpha(stage.tint, .23);
    c.fillText('極', -64, -3);
    c.fillText('意', 64, 42);
    glow(c, 4, 21, 57, stage.tint, .59);
    fighter(c, -3, 66 + Math.sin(time * 2.25) * 3, 'hero', -.3, 0, time, 1, false, 2.45);
    for (let i = 0; i < 8; i++) {
      const angle = i * TAU / 8 + time * .26;
      const x = Math.cos(angle) * (114 + i % 3 * 7);
      const y = Math.sin(angle) * 102;
      glow(c, x, y, 9, stage.tint, .9);
      oval(c, x, y, 1.8, 1.8, INK.pearl);
    }
    c.restore();
  }

  telegraph(enemy) {
    const c = this.c;
    const s = RIVALS[enemy.kind];
    const length = enemy.kind === 'sage' || enemy.kind === 'master' ? 230 : s.reach + 13;
    const progress = 1 - enemy.windup / s.windup;
    const wide = enemy.kind === 'master' ? 79 : enemy.kind === 'sage' ? 12 : s.radius;
    c.save();
    c.translate(enemy.x, enemy.z);
    c.rotate(enemy.aim);
    polygon(c, [[0, -5], [length, -wide], [length, wide], [0, 5]], alpha(INK.coral, .1 + .14 * progress), alpha(INK.coral, .3 + .45 * progress));
    c.fillStyle = alpha(INK.pearl, .15 + .67 * progress);
    c.fillRect(0, -.6, length * progress, 1.2);
    c.restore();
  }

  world(game) {
    const c = this.c;
    const p = game.player;
    for (const enemy of game.enemies) if (enemy.windup > 0) this.telegraph(enemy);
    for (const shot of game.shots) {
      c.save();
      c.translate(shot.x, shot.z);
      c.rotate(shot.aim);
      const streak = paint(c, -34, 0, 8, 0, [[0, alpha(shot.color, 0)], [.8, shot.color], [1, INK.pearl]]);
      oval(c, -9, 0, 24, shot.hostile ? 3 : 5, streak);
      oval(c, 2, 0, 6, shot.hostile ? 3.4 : 2, INK.pearl);
      c.restore();
    }
    const actors = [...game.enemies, p].sort((a, b) => a.z - b.z);
    for (const actor of actors) {
      if (actor === p) {
        const flash = p.guard > 0 && Math.sin(this.time * 35) > 0;
        fighter(c, p.x, p.z, 'hero', p.aim, Number(p.moving), this.time, p.strike, flash);
        continue;
      }
      const spec = RIVALS[actor.kind];
      fighter(c, actor.x, actor.z, actor.kind, actor.aim, actor.stride, this.time, actor.recover > .57 ? 1 : 0, actor.flash > 0);
      if (actor.hp < actor.maxHp || actor.kind === 'master') {
        const y = actor.z - (actor.kind === 'master' ? 87 : 60);
        c.fillStyle = '#1b1025';
        c.fillRect(actor.x - 15, y, 30, 4);
        c.fillStyle = spec.light;
        c.fillRect(actor.x - 14, y + 1, 28 * actor.hp / actor.maxHp, 2);
      }
    }
  }

  consume(event) {
    const { type, x, z, color } = event;
    const specs = { hit: [7, 76], down: [21, 150], hurt: [13, 125], spawn: [9, 58], ultimate: [60, 240], strike: [8, 115], slash: [8, 110], volley: [7, 78] };
    if (!specs[type]) return;
    const [count, speed] = specs[type];
    const amount = this.reduced ? Math.ceil(count / 3) : count;
    for (let i = 0; i < amount; i++) {
      const angle = event.angle === undefined ? Math.random() * TAU : event.angle + (Math.random() - .5) * 1.65;
      const power = speed * (.3 + Math.random() * .7);
      const life = .18 + Math.random() * .44;
      this.effects.push({ type: 'spark', x, z: z - 10, vx: Math.cos(angle) * power, vz: Math.sin(angle) * power, life, max: life, color, size: 1 + Math.random() * 2.65 });
    }
    const ringSize = { down: 42, hurt: 28, spawn: 26, ultimate: event.radius, strike: 31, slash: 38, volley: 29 }[type];
    if (ringSize) {
      const life = type === 'ultimate' ? .69 : .32;
      this.effects.push({ type: 'ring', x, z, life, max: life, color, radius: ringSize, angle: event.angle });
    }
    if (type === 'down' || type === 'hit' || type === 'ultimate') {
      const label = type === 'ultimate' ? 'HEAVEN BREAKER' : type === 'down' ? '+' + event.points + (event.combo > 1 ? '  ×' + event.combo : '') : String(event.damage);
      const life = type === 'hit' ? .47 : .86;
      this.effects.push({ type: 'text', x, z: z - (type === 'down' ? 55 : 34), label, life, max: life, color: type === 'hit' ? INK.pearl : INK.gold, size: type === 'ultimate' ? 21 : type === 'down' ? 16 : 12 });
    }
    if (!this.reduced) this.shake = Math.max(this.shake, { ultimate: 10, hurt: 6, down: 2.5 }[type] ?? 0);
    if (this.effects.length > 480) this.effects.splice(0, this.effects.length - 480);
  }

  vfx(dt) {
    const c = this.c;
    for (const e of this.effects) {
      e.life -= dt;
      if (e.life <= 0) continue;
      const fade = e.life / e.max;
      c.save();
      c.globalAlpha = Math.min(1, fade * 1.55);
      if (e.type === 'spark') {
        e.x += e.vx * dt;
        e.z += e.vz * dt;
        e.vz += dt * 70;
        c.translate(e.x, e.z);
        c.rotate(Math.atan2(e.vz, e.vx));
        oval(c, 0, 0, e.size * (1 + fade), e.size * .55, e.color);
      } else if (e.type === 'ring') {
        const radius = Math.max(4, e.radius * (1 - fade ** 2));
        c.translate(e.x, e.z - 8);
        const a = e.angle ?? 0;
        const span = e.angle === undefined ? Math.PI : 1.06;
        arc(c, radius, a - span, a + span, e.color, 2 + 4 * fade);
        if (e.radius >= 100) {
          arc(c, radius * .87, 0, TAU, INK.pearl, 2);
          if (!this.reduced) glow(c, 0, 0, radius, e.color, fade * .6);
        }
      } else {
        e.z -= dt * 30;
        c.textAlign = 'center';
        c.font = 'italic 900 ' + e.size + 'px system-ui';
        c.lineWidth = 3;
        c.strokeStyle = '#221429';
        c.strokeText(e.label, e.x, e.z);
        c.fillStyle = e.color;
        c.fillText(e.label, e.x, e.z);
      }
      c.restore();
    }
    this.effects = this.effects.filter(e => e.life > 0);
  }

  draw(game, dt, drag) {
    if (!this.canvas.width) return;
    this.time += dt;
    this.shake *= Math.exp(-dt * 13);
    const c = this.c;
    const stage = STAGES[game.stage];
    const title = game.phase === 'title';
    this.backdropImage(stage, title);
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    c.drawImage(this.scenery, 0, 0, W, H);
    this.atmosphere(stage.tint, title);
    if (title) {
      this.title(stage);
      return;
    }
    c.save();
    c.translate(Math.sin(this.time * 69) * this.shake, Math.cos(this.time * 85) * this.shake * .58);
    this.world(game);
    this.vfx(game.phase === 'paused' ? 0 : dt);
    c.restore();
    if (drag) {
      const { origin, target } = drag;
      const x = target.x - origin.x;
      const z = target.z - origin.z;
      const ratio = Math.min(1, 29 / Math.max(1, Math.hypot(x, z)));
      c.save();
      c.translate(origin.x, origin.z);
      oval(c, 0, 0, 29, 29, '#1c132b65');
      arc(c, 29, 0, TAU, '#ffdb9f79');
      oval(c, x * ratio, z * ratio, 9, 9, '#ffdb9f9c');
      c.restore();
    }
  }
}
