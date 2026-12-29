import { CRITTERS, FIELD, GATES, PALETTES, RUN } from './config.js';

const TAU = Math.PI * 2;
const { width, height } = FIELD;
const EVENT_COLORS = {
  coin: '#ffda64', shield: '#a7ffeb', frost: '#b7eaff', crash: '#ffce89',
  trap: '#caff8b', block: '#8effe2', dash: '#efffa6', spawn: '#fff1be',
  loss: '#ff9a9e', win: '#f5ffad',
};

function oval(c, x, y, rx, ry, color, angle = 0) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, angle, 0, TAU);
  c.fillStyle = color;
  c.fill();
}

function ring(c, x, y, radius, color, weight = 1) {
  c.beginPath();
  c.arc(x, y, radius, 0, TAU);
  c.strokeStyle = color;
  c.lineWidth = weight;
  c.stroke();
}

function gradient(c, y0, y1, stops) {
  const paint = c.createLinearGradient(0, y0, 0, y1);
  for (const [position, color] of stops) paint.addColorStop(position, color);
  return paint;
}

function plate(c, x, y, w, h, radius) {
  c.beginPath();
  c.roundRect(x, y, w, h, radius);
}

function spark(c, x, y, radius, color) {
  c.beginPath();
  c.moveTo(x, y - radius);
  c.quadraticCurveTo(x + radius * 0.19, y - radius * .17, x + radius, y);
  c.quadraticCurveTo(x + radius * .19, y + radius * .17, x, y + radius);
  c.quadraticCurveTo(x - radius * .19, y + radius * .17, x - radius, y);
  c.quadraticCurveTo(x - radius * .19, y - radius * .17, x, y - radius);
  c.fillStyle = color;
  c.fill();
}

function critter(c, kind, x, y, size, face, t, moving = true, tilt = 0) {
  const p = CRITTERS[kind];
  const hero = kind === 'player';
  const stride = moving ? Math.sin(t * 19) : 0;
  const bob = moving ? Math.cos(t * 19) * 1.25 : Math.sin(t * 4) * .8;
  oval(c, x + size * .09, y + size * .87, size * .99, size * .31, '#142e4561');
  c.save();
  c.translate(x, y + bob * size / 16);
  c.scale(size / 16, size / 16);
  c.rotate(tilt + stride * .06);
  if (hero) {
    oval(c, -6, -17, 5.3, 12, p.ink, -.46);
    oval(c, 6, -18, 5, 13, p.ink, .23);
    oval(c, -6, -18, 4.1, 10.7, p.base, -.46);
    oval(c, 6, -19, 3.8, 11.2, p.top, .23);
    oval(c, -6.8, -20, 2, 6.2, '#ff9374', -.46);
    oval(c, 6.5, -21, 1.9, 6.7, '#ffab83', .23);
    oval(c, -15, 4, 5.5, 5.2, p.top, -.12);
  } else {
    const ear = kind === 'scout' ? 10 : 7;
    oval(c, -10, -10, 5.8, ear, p.ink, -.62);
    oval(c, 10, -10, 5.8, ear, p.ink, .62);
    oval(c, -10, -11, 4.6, ear - 1, p.base, -.62);
    oval(c, 10, -11, 4.6, ear - 1, p.base, .62);
    oval(c, -10.8, -12, 2.2, ear - 3, p.dark, -.62);
    oval(c, 10.8, -12, 2.2, ear - 3, p.dark, .62);
  }
  for (const sign of [-1, 1]) {
    oval(c, sign * 8, 11 + stride * sign * 3, 6, 4, p.ink, sign * .3);
    oval(c, sign * 8, 11 + stride * sign * 3, 4.7, 3, p.dark, sign * .3);
  }
  oval(c, 0, 0, 16.8, 14, p.ink);
  oval(c, 0, -1, 15.4, 12.8, gradient(c, -14, 13, [[0, p.top], [.44, p.base], [1, p.dark]]));
  oval(c, -7, -8.1, 5.5, 1.75, '#ffffff87', -.4);
  oval(c, 0, 6.9, 9, 5.2, hero ? '#ffe7a3' : p.base);
  const look = face * 3.3;
  for (const sign of [-1, 1]) {
    const eye = sign * 5 + look;
    oval(c, eye, -2.9, 4.75, 6.1, '#fff9ea', sign * -.07);
    oval(c, eye + face * 1.55, -2.3, 2.45, 3.9, p.ink);
    oval(c, eye + face * 1.55 - .8, -3.55, .92, 1.13, '#fff');
    if (!hero) oval(c, eye - sign * .6, -8.4, 4.4, 1.2, p.ink, sign * -.32);
  }
  if (hero) {
    oval(c, look - 9.3, 4.5, 2.7, 1.55, '#fa8964');
    oval(c, look + 9.3, 4.5, 2.7, 1.55, '#fa8964');
    oval(c, look, 4.2, 2.9, 3.1, p.ink);
    oval(c, look, 5.5, 1.6, 1.3, '#fb987f');
  } else {
    oval(c, look, 5.6, 7.1, 4.6, p.ink);
    oval(c, look, 8, 3.6, 1.5, '#ff8899');
    for (const sign of [-1, 1]) {
      c.beginPath();
      c.moveTo(look + sign * 1.8, 2.2);
      c.lineTo(look + sign * 5.2, 3.2);
      c.lineTo(look + sign * 3.5, 5.8);
      c.closePath();
      c.fillStyle = '#fff5d8';
      c.fill();
    }
  }
  c.restore();
}

function pickupArt(c, kind, x, y, t, size = 1) {
  c.save();
  c.translate(x, y + Math.sin(t * 4) * 2.8 * size);
  c.scale(size, size);
  if (kind === 'coin') {
    const width = 7 + Math.abs(Math.cos(t * 3)) * 4;
    oval(c, 1, 3, width + .7, 11.7, '#804329');
    oval(c, 0, 0, width, 11.5, gradient(c, -11, 11, [[0, '#fff2a5'], [.44, '#ffd264'], [1, '#e98c39']]));
    oval(c, 0, 0, width * .71, 8, '#c87834');
    oval(c, 0, 0, width * .56, 7.1, '#ffd370');
    spark(c, 0, 0, width * .41, '#fff3ad');
    oval(c, -width * .33, -8.2, 2.6, 1.1, '#fffad3', -.32);
  } else {
    const shield = kind === 'shield';
    oval(c, 0, 2, 12, 12, '#195276');
    oval(c, 0, 0, 11.7, 11.7, gradient(c, -12, 12, [[0, '#e9ffff'], [.45, shield ? '#66eac6' : '#9bd2ff'], [1, '#468abb']]));
    ring(c, 0, 0, 9.5, '#f5ffffad');
    if (shield) {
      c.beginPath();
      c.moveTo(0, -6);
      c.lineTo(5, -3);
      c.quadraticCurveTo(5, 3, 0, 6);
      c.quadraticCurveTo(-5, 3, -5, -3);
      c.closePath();
      c.fillStyle = '#f4ffed';
      c.fill();
    } else {
      for (let spoke = 0; spoke < 3; spoke += 1) {
        c.rotate(Math.PI / 3);
        c.fillStyle = '#f3ffff';
        c.fillRect(-.8, -6.2, 1.6, 12.4);
      }
    }
  }
  c.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.c = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.pulses = [];
    this.labels = [];
    this.trail = [];
    this.trailWait = 0;
    this.shake = 0;
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  consume(events) {
    for (const { kind, x, y, label } of events) {
      const color = EVENT_COLORS[kind] || '#efffaa';
      const impact = ['crash', 'trap', 'block', 'loss', 'win'].includes(kind);
      const count = this.reduced ? 4 : impact ? 22 : kind === 'spawn' ? 5 : 12;
      for (let i = 0; i < count; i += 1) {
        const angle = i / count * TAU + Math.random() * .4;
        const speed = 25 + Math.random() * (impact ? 155 : 80);
        const life = .26 + Math.random() * .43;
        this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life, size: 1.5 + Math.random() * 3.2, color });
      }
      if (impact || kind === 'shield' || kind === 'frost') {
        this.pulses.push({ x, y, color, radius: kind === 'trap' ? RUN.trapRadius : 42, life: .45 });
      }
      if (impact && !this.reduced) this.shake = Math.max(this.shake, kind === 'loss' ? .34 : .18);
      if (label) this.labels.push({ x, y: y - 16, label, color, life: .9 });
    }
  }

  scenery(t, palette, title) {
    const c = this.c;
    c.fillStyle = gradient(c, 0, height, [[0, '#426a8f'], [.5, palette.sky], [1, palette.ground]]);
    c.fillRect(0, 0, width, height);
    if (this.background.complete && this.background.naturalWidth) {
      const img = this.background;
      const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      c.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
    }
    c.fillStyle = gradient(c, 0, height, [[0, '#123a6324'], [.28, palette.sky + '25'], [.74, palette.ground + (title ? '24' : '50')], [1, '#112e57a6']]);
    c.fillRect(0, 0, width, height);
    for (let index = 0; index < 22; index += 1) {
      const x = 19 + (index * 83 % 325) + Math.sin(t * .8 + index) * 8;
      const y = 100 + (index * 63 % 485) + Math.cos(t * .9 + index * 4) * 6;
      const glow = (Math.sin(t * 2 + index) + 1) / 2;
      c.globalAlpha = .22 + glow * .46;
      if (index % 4 === 0) spark(c, x, y, 2.5 + glow * 2, palette.line);
      else oval(c, x, y, 1.35 + glow, 1.35 + glow, '#fff4ca');
    }
    c.globalAlpha = 1;
  }

  court(game, t, palette) {
    const c = this.c;
    const { left, right, top, bottom } = FIELD;
    plate(c, left - 8, top - 7, right - left + 16, bottom - top + 14, 25);
    c.fillStyle = gradient(c, top, bottom, [[0, '#17496250'], [.55, palette.ground + '77'], [1, '#1146598b']]);
    c.fill();
    c.lineWidth = 1.5;
    c.strokeStyle = palette.line + '97';
    c.stroke();
    c.save();
    c.clip();
    for (let x = 42; x < right; x += 23) {
      for (let y = 125; y < bottom; y += 23) oval(c, x, y, 1, 1, palette.line + '46');
    }
    const glow = c.createRadialGradient(180, 334, 25, 180, 334, 176);
    glow.addColorStop(0, palette.sky + '34');
    glow.addColorStop(1, palette.sky + '00');
    c.fillStyle = glow;
    c.fillRect(left, top, right - left, bottom - top);
    ring(c, 180, 333, 116, palette.line + '24');
    ring(c, 180, 333, 122, palette.line + '1e');
    c.restore();
    for (const [x, y] of Object.values(GATES)) {
      oval(c, x, y, 16, 10, '#14374f68');
      oval(c, x, y, 12, 6, palette.line + '60');
      oval(c, x, y, 8, 3, '#154357c0');
    }
    for (const trap of game.traps) this.trap(trap, t, palette);
  }

  trap(trap, t, palette) {
    const c = this.c;
    const { x, y, cooldown, fuse } = trap;
    const active = !cooldown || fuse;
    const glow = fuse ? '#ffffb6' : palette.accent;
    if (fuse) {
      c.setLineDash([4, 6]);
      ring(c, x, y, RUN.trapRadius, '#f9ffc478', 1.3);
      c.setLineDash([]);
    }
    if (active) ring(c, x, y, 19 + Math.sin(t * (fuse ? 31 : 5)) * 2.2, glow + 'aa', 1.5);
    oval(c, x, y + 3, 15, 11, '#122f48b8');
    oval(c, x, y, 15, 10, active ? '#405c42' : '#38596b');
    oval(c, x, y - 1.5, 12, 7.4, active ? glow : '#668291');
    oval(c, x, y - 1.5, 9.4, 5.8, active ? '#345144' : '#2e4b60');
    spark(c, x, y - 2.5, 5.2, active ? glow : '#82a3ac');
  }

  showcase(t, palette) {
    const c = this.c;
    const bounce = Math.sin(t * 3.2) * 5;
    oval(c, 177, 329, 130, 47, '#19535f31', -.2);
    oval(c, 177, 327, 121, 38, '#f5ffed26', -.2);
    c.save();
    c.translate(177, 326);
    c.rotate(-.22);
    c.lineCap = 'round';
    for (const [radius, from, to, color, weight] of [
      [123, 2.7, 5.48, '#fbffde86', 1.5], [124, .08, 2.19, '#f2ffdbb0', 2.4],
      [111, .15, 1.72, palette.line + '80', 1.2], [104, 2.1, 3.27, '#fff6bf81', 1.8],
    ]) {
      c.beginPath();
      c.ellipse(0, 0, radius, radius * .31, 0, from, to);
      c.lineWidth = weight;
      c.strokeStyle = color;
      c.stroke();
    }
    c.restore();
    for (const [x, y, size] of [[64, 253, 8], [303, 280, 8], [284, 359, 6], [103, 362, 5], [264, 230, 5]]) {
      spark(c, x, y + Math.sin(x + t * 2) * 4, size, '#ffffc9');
    }
    critter(c, 'scout', 255 + bounce * .8, 322, 25, -.85, t + .14, true, -.13);
    critter(c, 'chomper', 101 - bounce, 322, 27, .88, t, true, .18);
    const heroX = 180 + bounce * .8;
    const heroY = 292 + Math.cos(t * 3.2) * 4;
    for (const [x, y, rx] of [[-75, 15, 14], [-62, 24, 10], [-51, 2, 9]]) {
      oval(c, heroX + x, heroY + y, rx, 2.1, '#f7fffbc9', -.22);
    }
    critter(c, 'player', heroX, heroY, 39, .69, t, true, .24);
    pickupArt(c, 'coin', 276, 266, t + .4, 1.14);
    pickupArt(c, 'coin', 68, 353, t, .76);
    pickupArt(c, 'coin', 230, 376, t + .5, .75);
    oval(c, heroX + 49, heroY - 19, 3.3, 7.2, '#efffffda', -.6);
    oval(c, heroX + 52, heroY - 31, 2.4, 4.5, '#efffffca', -.88);
  }

  updateEffects(game, dt) {
    const age = (item) => (item.life -= dt) > 0;
    this.particles = this.particles.filter(age);
    this.pulses = this.pulses.filter(age);
    this.labels = this.labels.filter(age);
    this.trail = this.trail.filter(age);
    this.shake = Math.max(0, this.shake - dt);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 145 * dt;
    }
    for (const float of this.labels) float.y -= 33 * dt;
    this.trailWait -= dt;
    if (game.mode === 'playing' && this.trailWait <= 0 && Math.hypot(game.player.vx, game.player.vy) > 65) {
      this.trail.push({ x: game.player.x, y: game.player.y, life: .28, dash: Boolean(game.dashTimer) });
      this.trailWait = .03;
    }
  }

  playfield(game, t, palette) {
    const c = this.c;
    this.court(game, t, palette);
    for (const pickup of game.pickups) {
      c.globalAlpha = pickup.life < 2 ? .65 + Math.sin(t * 9) * .3 : 1;
      oval(c, pickup.x, pickup.y + 8, 10, 3, '#13344a75');
      pickupArt(c, pickup.kind, pickup.x, pickup.y, t + pickup.x);
      c.globalAlpha = 1;
    }
    for (const { x, y, life, dash } of this.trail) {
      c.globalAlpha = life / .28 * (dash ? .61 : .24);
      oval(c, x, y, (dash ? 12 : 6) * life / .28 + 1, (dash ? 9 : 5) * life / .28 + 1, dash ? '#ffffad' : '#e2fff3');
    }
    c.globalAlpha = 1;
    const actors = [{ ...game.player, kind: 'player' }, ...game.chasers].sort((a, b) => a.y - b.y);
    for (const actor of actors) {
      const hero = actor.kind === 'player';
      if (!hero && actor.age < RUN.spawnGrace) {
        ring(c, actor.x, actor.y, 16 + (RUN.spawnGrace - actor.age) * 16, '#ffda8fd9', 2);
        c.globalAlpha = .35 + actor.age / RUN.spawnGrace * .55;
      }
      if (hero && (game.shield || game.dashTimer || game.grace)) {
        oval(c, actor.x, actor.y, 20, 19, '#80ffda38');
        ring(c, actor.x, actor.y, 19 + Math.sin(t * 6) * 1.1, '#dcfff1db', 1.7);
        oval(c, actor.x - 10, actor.y - 12, 4, 1.5, '#f8ffed', -.62);
      }
      if (!hero && game.frost) ring(c, actor.x, actor.y, 17, '#bfeaffca', 1.4);
      critter(c, actor.kind, actor.x, actor.y, actor.radius * 1.12, hero ? actor.faceX : Math.cos(actor.angle),
        t + actor.x / 70, Math.hypot(actor.vx, actor.vy) > 25);
      c.globalAlpha = 1;
    }
    for (const pulse of this.pulses) {
      c.globalAlpha = pulse.life / .45;
      ring(c, pulse.x, pulse.y, 7 + pulse.radius * (1 - pulse.life / .45), pulse.color, 2.4);
    }
    for (const p of this.particles) {
      c.globalAlpha = p.life / p.max;
      spark(c, p.x, p.y, p.size, p.color);
    }
    for (const float of this.labels) {
      c.globalAlpha = Math.min(1, float.life * 3);
      c.font = '900 15px system-ui, sans-serif';
      c.textAlign = 'center';
      c.lineWidth = 3;
      c.lineJoin = 'round';
      c.strokeStyle = '#173045';
      c.fillStyle = float.color;
      const x = Math.max(57, Math.min(303, float.x));
      c.strokeText(float.label, x, float.y);
      c.fillText(float.label, x, float.y);
    }
    c.globalAlpha = 1;
  }

  draw(game, t, dt) {
    const c = this.c;
    const palette = PALETTES[game.stage.theme];
    const title = game.mode === 'title';
    this.updateEffects(game, dt);
    c.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    this.scenery(t, palette, title);
    if (title) {
      this.showcase(this.reduced ? 0 : t, palette);
      return;
    }
    c.save();
    c.translate(Math.sin(t * 153) * this.shake * 19, Math.cos(t * 133) * this.shake * 15);
    this.playfield(game, t, palette);
    c.restore();
  }
}
