import { FIELD, PALETTE, RULES, WEAPONS } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const ink = PALETTE.light;
const pearl = PALETTE.bright;
const rgba = (hex, alpha) => {
  const value = parseInt(hex.slice(1), 16);
  return 'rgba(' + (value >> 16) + ',' + ((value >> 8) & 255) + ',' + (value & 255) + ',' + alpha + ')';
};

function circle(ctx, x, z, radius) {
  ctx.beginPath();
  ctx.arc(x, z, radius, 0, TAU);
}

function diamond(ctx, x, z, width, height) {
  ctx.beginPath();
  ctx.moveTo(x, z - height);
  ctx.lineTo(x + width, z);
  ctx.lineTo(x, z + height);
  ctx.lineTo(x - width, z);
  ctx.closePath();
}

function line(ctx, x, z, toX, toZ) {
  ctx.beginPath();
  ctx.moveTo(x, z);
  ctx.lineTo(toX, toZ);
  ctx.stroke();
}

function glow(ctx, x, z, radius, color, strength = 1) {
  const gradient = ctx.createRadialGradient(x, z, 0, x, z, radius);
  gradient.addColorStop(0, rgba(color, strength));
  gradient.addColorStop(.34, rgba(color, strength * .36));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, z - radius, 2 * radius, 2 * radius);
}

function photoCover(ctx, image, x, z, width, height) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const w = image.naturalWidth * scale;
  const h = image.naturalHeight * scale;
  ctx.drawImage(image, x + (width - w) / 2, z + (height - h) / 2, w, h);
}

function polygon(ctx, vertices) {
  ctx.beginPath();
  vertices.forEach(([x, z], i) => i ? ctx.lineTo(x, z) : ctx.moveTo(x, z));
  ctx.closePath();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.particles = [];
    this.effects = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
    this.time = 0;
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)');
    this.stars = Array.from({ length: 76 }, (_, i) => ({
      x: (i * 233.31 + 103) % W, z: (i * 131.9 + 56) % H,
      size: i % 13 === 0 ? 1.8 : .6 + i % 7 * .12, warm: i % 3 === 0,
    }));
  }

  clear() {
    this.particles.length = 0;
    this.effects.length = 0;
    this.popups.length = 0;
    this.shake = 0;
    this.flash = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  burst(x, z, color, count, force) {
    if (this.reduce.matches) count = Math.ceil(count / 3);
    for (let i = 0; i < count && this.particles.length < 350; i++) {
      const a = Math.random() * TAU;
      const speed = force * (.15 + Math.random() * .85);
      const life = .26 + Math.random() * .54;
      this.particles.push({
        x, z, vx: Math.cos(a) * speed, vz: Math.sin(a) * speed, color, life, total: life, size: 1 + Math.random() * 3,
      });
    }
  }

  effect(event, duration) {
    const points = event.points?.map(({ x, z }) => ({ x, z }));
    this.effects.push({ ...event, points, life: duration, total: duration });
  }

  popup(x, z, title, color, size = 21) {
    if (this.popups.length < 20) this.popups.push({ x, z, title, color, size, life: .97 });
  }

  accept(event) {
    const { type, x, z, color } = event;
    switch (type) {
      case 'weapon':
        this.effect(event, event.id === 'halo' || event.burst ? .55 : .23);
        if (event.burst) {
          this.burst(x, z, color, 26, 265);
          this.shake = Math.max(this.shake, 4);
        }
        break;
      case 'hit':
        this.burst(x, z, color, event.critical ? 8 : 3, 74);
        if (event.critical) this.popup(x, z - 18, 'CRITICAL', pearl, 14);
        break;
      case 'kill':
        this.effect({ x, z, radius: event.kind === 'warden' ? 66 : 35, color: PALETTE[event.kind] }, .36);
        this.burst(x, z, PALETTE[event.kind], event.kind === 'warden' ? 36 : 14, 178);
        this.popup(x, z - 15, '+' + event.points + (event.combo >= 3 ? '  ×' + event.combo : ''), PALETTE.amber, 20);
        this.shake = Math.max(this.shake, event.kind === 'warden' ? 9 : event.combo >= 3 ? 2 : 0);
        break;
      case 'mote':
        this.burst(x, z, ink, 7, 74);
        if (event.gain >= 1) this.popup(x, z + 28, '+' + Math.round(event.gain) + ' LIGHT', ink, 14);
        break;
      case 'hurt':
        this.shake = 12;
        this.flash = .68;
        this.burst(x, z, '#ff879d', 24, 210);
        break;
      case 'dash':
      case 'upgrade':
        this.burst(x, z, ink, 20, 155);
        this.effect({ x, z, radius: type === 'dash' ? 95 : 145, color: ink }, .56);
        break;
    }
  }

  update(dt) {
    this.time += this.reduce.matches ? dt * .4 : dt;
    this.shake *= Math.exp(-dt * 12);
    this.flash = Math.max(0, this.flash - dt * 2.7);
    for (const spark of this.particles) {
      spark.life -= dt;
      spark.x += spark.vx * dt;
      spark.z += spark.vz * dt;
      spark.vz += dt * 36;
    }
    for (const item of this.effects) item.life -= dt;
    for (const item of this.popups) {
      item.life -= dt;
      item.z -= dt * 39;
    }
    this.particles = this.particles.filter(item => item.life > 0);
    this.effects = this.effects.filter(item => item.life > 0);
    this.popups = this.popups.filter(item => item.life > 0);
  }

  background(title) {
    const c = this.ctx;
    const backdrop = c.createLinearGradient(0, 0, 0, H);
    backdrop.addColorStop(0, '#111f31');
    backdrop.addColorStop(.58, '#59443c');
    backdrop.addColorStop(1, '#09181d');
    c.fillStyle = backdrop;
    c.fillRect(0, 0, W, H);
    if (this.image.naturalWidth) photoCover(c, this.image, 0, 0, W, H);
    const tint = c.createLinearGradient(0, 0, 0, H);
    tint.addColorStop(0, 'rgba(4,12,19,.43)');
    tint.addColorStop(.42, title ? 'rgba(10,24,30,.14)' : 'rgba(6,15,23,.55)');
    tint.addColorStop(1, 'rgba(3,13,18,.91)');
    c.fillStyle = tint;
    c.fillRect(0, 0, W, H);

    for (const star of this.stars) {
      const x = (star.x + this.time * (star.warm ? 5 : 14)) % W;
      const z = (star.z - this.time * 5 % H + H) % H;
      const flicker = .24 + .2 * Math.sin(this.time * 1.7 + star.x);
      c.fillStyle = rgba(star.warm ? PALETTE.amber : ink, flicker);
      c.fillRect(x, z, star.size * 1.4, star.size);
    }
  }

  grid(title) {
    const c = this.ctx;
    const horizon = title ? 445 : 398;
    const vanishing = title ? 884 : 641;
    c.lineWidth = 1;
    const grid = c.createLinearGradient(0, horizon, 0, H);
    grid.addColorStop(0, rgba(ink, 0));
    grid.addColorStop(.43, rgba(ink, title ? .11 : .12));
    grid.addColorStop(1, rgba(ink, title ? .16 : .21));
    c.strokeStyle = grid;
    for (let i = -10; i <= 10; i++) line(c, vanishing + i * 16, horizon, vanishing + i * 190, H);
    for (let i = 1; i <= 11; i++) {
      const z = horizon + (H - horizon) * (i / 11) ** 2.4;
      line(c, 0, z, W, z);
    }
    if (title) return;
    const { left, right, top, bottom } = FIELD;
    c.strokeStyle = rgba(ink, .23);
    c.strokeRect(left, top, right - left, bottom - top);
    c.lineWidth = 2;
    c.strokeStyle = rgba(ink, .63);
    for (const [x, z, dx, dz] of [[left, top, 1, 1], [right, top, -1, 1], [left, bottom, 1, -1], [right, bottom, -1, -1]]) {
      c.beginPath();
      c.moveTo(x + dx * 20, z);
      c.lineTo(x, z);
      c.lineTo(x, z + dz * 20);
      c.stroke();
    }
  }

  crystal(x, z, size, spin) {
    const c = this.ctx;
    c.save();
    c.translate(x, z);
    c.scale(size, size);
    const seamX = Math.sin(spin) * 17;
    const rightX = 34 + Math.cos(spin) * 6;
    const leftX = -34 + Math.cos(spin) * 6;
    const a = [0, -70], b = [rightX, -11], d = [0, 65], f = [leftX, -11], seam = [seamX, 1];
    c.shadowColor = ink;
    c.shadowBlur = 19;
    polygon(c, [a, b, d, f]);
    const material = c.createLinearGradient(-38, 34, 39, -51);
    material.addColorStop(0, '#134853');
    material.addColorStop(.4, '#328e88');
    material.addColorStop(.78, '#9dffe1');
    material.addColorStop(1, '#fbfff5');
    c.fillStyle = material;
    c.fill();
    c.shadowBlur = 0;
    for (const [points, fill] of [
      [[a, seam, f], '#c5fff0'], [[a, b, seam], '#4ebbaa'],
      [[f, seam, d], '#195e69'], [[b, d, seam], '#62d6be'],
    ]) {
      polygon(c, points);
      c.fillStyle = fill;
      c.fill();
      c.lineWidth = .95;
      c.strokeStyle = rgba(pearl, .55);
      c.stroke();
    }
    c.strokeStyle = rgba(pearl, .95);
    c.lineWidth = 1.25;
    line(c, 0, -70, seamX, 1);
    glow(c, seamX, -8, 40, pearl, .4);
    c.restore();
  }

  titleArt() {
    const c = this.ctx;
    const x = 903;
    const z = 342;
    const t = this.time;
    glow(c, x, z + 60, 305, '#48bda8', .33);
    glow(c, x + 105, z + 125, 226, '#ffa75b', .23);
    const beam = c.createLinearGradient(x - 47, z, x + 47, z);
    beam.addColorStop(0, rgba(ink, 0));
    beam.addColorStop(.5, rgba(ink, .16));
    beam.addColorStop(1, rgba(ink, 0));
    polygon(c, [[x - 5, z - 188], [x + 5, z - 188], [x + 87, z + 180], [x - 87, z + 180]]);
    c.fillStyle = beam;
    c.fill();
    const platform = c.createLinearGradient(0, 480, 0, 585);
    platform.addColorStop(0, '#33565e');
    platform.addColorStop(.38, '#182d37');
    platform.addColorStop(1, '#08131d');
    polygon(c, [[x - 136, 550], [x - 87, 512], [x + 91, 512], [x + 142, 549], [x + 87, 579], [x - 89, 579]]);
    c.fillStyle = platform;
    c.fill();
    c.strokeStyle = '#507781';
    c.lineWidth = 1;
    c.stroke();
    for (let i = 0; i < 4; i++) {
      c.strokeStyle = rgba(i === 3 ? PALETTE.amber : ink, .18 + i * .085);
      c.lineWidth = i === 1 ? 2 : 1;
      c.beginPath();
      c.ellipse(x, 542, 42 + i * 24, 9 + i * 6, 0, 0, TAU);
      c.stroke();
    }
    glow(c, x, 533, 126, ink, .19);

    c.save();
    c.translate(x, z);
    c.strokeStyle = rgba(ink, .4);
    c.lineWidth = 1.1;
    for (const [r, start, end, color] of [[155, -.8, 1.9, ink], [155, 2.3, 4.45, ink], [182, 3.35, 4.9, PALETTE.amber], [112, .08, 2.35, '#a2fce1']]) {
      c.strokeStyle = rgba(color, r === 112 ? .33 : .58);
      c.beginPath();
      c.arc(0, 0, r, start + t * .09, end + t * .09);
      c.stroke();
    }
    for (let i = 0; i < 54; i++) {
      const a = (i / 54) * TAU;
      const r = 165;
      const len = i % 9 === 0 ? 10 : 3;
      c.strokeStyle = rgba(i % 9 === 0 ? PALETTE.amber : ink, i % 9 === 0 ? .58 : .24);
      line(c, Math.cos(a) * r, Math.sin(a) * r, Math.cos(a) * (r + len), Math.sin(a) * (r + len));
    }
    for (const [side, y] of [[-1, 11], [1, -42], [1, 104]]) {
      c.strokeStyle = rgba(ink, .55);
      line(c, side * 174, y, side * 219, y);
      diamond(c, side * 227, y, 3, 3);
      c.fillStyle = rgba(ink, .75);
      c.fill();
    }
    c.restore();
    const floating = z + Math.sin(t * 1.8) * 11;
    for (let i = 0; i < 19; i++) {
      const a = i * 2.4 + t * (i % 2 ? .36 : -.22);
      const r = 75 + i * 6;
      const px = x + Math.cos(a) * r;
      const pz = floating + Math.sin(a) * r * .69;
      c.fillStyle = rgba(i % 3 ? ink : PALETTE.amber, .42 + .24 * Math.sin(a));
      diamond(c, px, pz, i % 3 ? 2 : 3, i % 3 ? 4 : 6);
      c.fill();
    }
    this.crystal(x, floating, 1.42, t * 1.3);
  }

  player(game) {
    const c = this.ctx;
    const p = game.player;
    const ratio = p.light / game.mods.maxLight;
    const color = ratio < .23 ? PALETTE.amber : ink;
    const reach = 122 + 95 * ratio;
    glow(c, p.x, p.z, reach, color, .27);
    if (game.target) {
      c.strokeStyle = rgba(color, .43);
      c.lineWidth = 1.4;
      circle(c, game.target.x, game.target.z, 9 + 3 * Math.sin(this.time * 6));
      c.stroke();
      c.fillStyle = color;
      circle(c, game.target.x, game.target.z, 2);
      c.fill();
    }
    c.fillStyle = 'rgba(0,0,0,.52)';
    c.beginPath();
    c.ellipse(p.x + 3, p.z + 15, 23, 9, 0, 0, TAU);
    c.fill();
    c.strokeStyle = rgba(color, .29);
    c.lineWidth = 1.3;
    circle(c, p.x, p.z, 33);
    c.stroke();
    c.beginPath();
    c.arc(p.x, p.z, 33, p.heading - .63, p.heading + .63);
    c.lineWidth = 2.4;
    c.strokeStyle = rgba(color, .9);
    c.stroke();

    if ('orbit' in game.arsenal) {
      c.strokeStyle = rgba(WEAPONS.orbit.color, .23);
      c.lineWidth = 1;
      const radius = WEAPONS.orbit.range * game.mods.range * .79;
      circle(c, p.x, p.z, radius);
      c.stroke();
      for (const offset of [0, Math.PI]) {
        const a = game.clock * 3.5 + offset;
        const x = p.x + Math.cos(a) * radius;
        const z = p.z + Math.sin(a) * radius;
        glow(c, x, z, 19, WEAPONS.orbit.color, .62);
        c.save();
        c.translate(x, z);
        c.rotate(a);
        diamond(c, 0, 0, 5, 13);
        c.fillStyle = WEAPONS.orbit.color;
        c.fill();
        c.restore();
      }
    }

    if (p.dash > 0) {
      for (let i = 1; i <= 4; i++) {
        c.globalAlpha = (1 - i / 5) * .45;
        this.crystal(p.x - p.dashDirection.x * i * 17, p.z - p.dashDirection.z * i * 17, .25, this.time);
      }
    }
    c.globalAlpha = p.safe > 0 && Math.sin(this.time * 33) > .4 ? .56 : 1;
    this.crystal(p.x, p.z - 3, .31, this.time * 3);
    c.globalAlpha = 1;
  }

  enemy(enemy) {
    const c = this.ctx;
    const { x, z, radius: r, kind, heading, flash, hp, maxHp, seed } = enemy;
    const color = PALETTE[kind];
    c.fillStyle = 'rgba(0,0,0,.49)';
    c.beginPath();
    c.ellipse(x + 3, z + r * .64, r * 1.16, r * .45, 0, 0, TAU);
    c.fill();
    c.save();
    c.translate(x, z + Math.sin(this.time * 5 + seed) * 2);
    c.rotate(heading);
    const contour = kind === 'skitter'
      ? [[1.1,-.05],[-.5,-.75],[-.96,-.53],[-.58,0],[-.96,.53],[-.5,.75]]
      : kind === 'shade'
        ? [[.95,0],[.43,-.61],[-.13,-1],[-1,-.53],[-.67,0],[-1,.53],[-.13,1],[.43,.61]]
        : [[1.08,0],[.66,-.84],[-.2,-1.03],[-.97,-.66],[-.86,0],[-.97,.66],[-.2,1.03],[.66,.84]];
    polygon(c, contour.map(([dx, dz]) => [dx * r, dz * r]));
    const shell = c.createLinearGradient(-r * .4, -r, r * .4, r);
    shell.addColorStop(0, flash ? pearl : color);
    shell.addColorStop(.37, flash ? color : '#402e48');
    shell.addColorStop(1, '#100f1e');
    c.fillStyle = shell;
    c.fill();
    c.lineWidth = kind === 'warden' ? 2.4 : 1.2;
    c.strokeStyle = rgba(color, .82);
    c.stroke();
    c.strokeStyle = rgba(color, .55);
    line(c, -.74 * r, -.5 * r, .53 * r, 0);
    line(c, -.74 * r, .5 * r, .53 * r, 0);
    glow(c, r * .24, 0, r * .75, color, .7);
    c.fillStyle = pearl;
    c.fillRect(r * .23, -r * .24, Math.max(1.5, r * .11), r * .48);
    c.restore();
    if (kind === 'warden' || (kind === 'bulwark' && hp < maxHp)) {
      c.fillStyle = '#23172a';
      c.fillRect(x - r, z - r - 12, r * 2, 3);
      c.fillStyle = color;
      c.fillRect(x - r, z - r - 12, r * 2 * hp / maxHp, 3);
    }
  }

  projectiles(game) {
    const c = this.ctx;
    for (const { id, x, z, heading } of game.shots) {
      const color = WEAPONS[id].color;
      const dx = Math.cos(heading);
      const dz = Math.sin(heading);
      const trail = id === 'needle' ? 31 : 19;
      const gradient = c.createLinearGradient(x - dx * trail, z - dz * trail, x, z);
      gradient.addColorStop(0, rgba(color, 0));
      gradient.addColorStop(1, color);
      c.strokeStyle = gradient;
      c.lineWidth = 5;
      line(c, x - dx * trail, z - dz * trail, x, z);
      c.fillStyle = pearl;
      circle(c, x, z, 2.3);
      c.fill();
    }
    for (const field of game.fields) {
      const { id, x, z, radius, life } = field;
      const color = WEAPONS[id].color;
      glow(c, x, z, radius, color, .42);
      c.strokeStyle = rgba(color, .68);
      c.lineWidth = 1.6;
      c.setLineDash([8, 7]);
      c.lineDashOffset = this.time * (id === 'well' ? 45 : -68);
      circle(c, x, z, radius);
      c.stroke();
      c.setLineDash([]);
      if (id === 'flare') {
        circle(c, x, z, Math.max(4, radius * life / .43));
        c.stroke();
      } else {
        for (let i = 0; i < 7; i++) {
          const a = this.time * 3 + i * TAU / 7;
          c.beginPath();
          c.ellipse(x, z, radius * .67, radius * .32, a, i, i + .72);
          c.stroke();
        }
      }
    }
  }

  vfx() {
    const c = this.ctx;
    for (const fx of this.effects) {
      const alpha = fx.life / fx.total;
      c.strokeStyle = rgba(fx.color, alpha * .8);
      if (fx.id === 'prism' || fx.id === 'arc') {
        for (const size of [fx.id === 'prism' ? 19 : 9, fx.id === 'prism' ? 5 : 2]) {
          c.lineWidth = size;
          c.strokeStyle = rgba(size > 5 ? fx.color : pearl, alpha * (size > 5 ? .45 : .95));
          c.beginPath();
          fx.points.forEach(({ x, z }, i) => {
            if (!i) {
              c.moveTo(x, z);
              return;
            }
            if (fx.id === 'arc') {
              const prev = fx.points[i - 1];
              c.lineTo((x + prev.x) / 2 + 8, (z + prev.z) / 2 - 12);
            }
            c.lineTo(x, z);
          });
          c.stroke();
        }
      } else if (fx.radius) {
        c.lineWidth = 1 + alpha * 5;
        circle(c, fx.x, fx.z, Math.max(3, fx.radius * (1 - alpha * .88)));
        c.stroke();
      } else if (fx.id === 'needle' || fx.id === 'scatter') {
        glow(c, fx.x, fx.z, 22, fx.color, alpha * .6);
      }
    }
    for (const item of this.particles) {
      c.fillStyle = rgba(item.color, item.life / item.total);
      c.fillRect(item.x, item.z, item.size * 1.7, item.size);
    }
    c.textAlign = 'center';
    for (const popup of this.popups) {
      c.globalAlpha = Math.min(1, popup.life * 2.5);
      c.font = '800 ' + popup.size + 'px system-ui';
      c.lineWidth = 4;
      c.strokeStyle = '#111820';
      c.strokeText(popup.title, popup.x, popup.z);
      c.fillStyle = popup.color;
      c.fillText(popup.title, popup.x, popup.z);
    }
    c.globalAlpha = 1;
  }

  draw(game) {
    const c = this.ctx;
    const title = game.phase === 'title';
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.background(title);
    this.grid(title);
    if (title) {
      this.titleArt();
      return;
    }
    c.save();
    if (!this.reduce.matches && this.shake > .1) {
      c.translate(Math.sin(this.time * 103) * this.shake, Math.cos(this.time * 91) * this.shake * .75);
    }
    this.projectiles(game);
    for (const mote of game.motes) {
      const rise = Math.sin(this.time * 6 + mote.x) * 3;
      c.globalAlpha = Math.min(1, mote.life * 1.5);
      glow(c, mote.x, mote.z + rise, 21 + mote.value * 2, ink, .43);
      diamond(c, mote.x, mote.z + rise, 4 + mote.value, 7 + mote.value);
      c.fillStyle = ink;
      c.fill();
      c.globalAlpha = 1;
    }
    for (const enemy of game.enemies) this.enemy(enemy);
    this.player(game);
    this.vfx();
    c.restore();
    const light = game.player.light / game.mods.maxLight;
    const vignette = c.createRadialGradient(W / 2, H / 2, 260, W / 2, H / 2, 750);
    vignette.addColorStop(0, 'rgba(7,12,18,0)');
    vignette.addColorStop(1, rgba(light < .25 ? '#411623' : '#050d14', Math.min(.94, .58 + this.flash * .5)));
    c.fillStyle = vignette;
    c.fillRect(0, 0, W, H);
    if (this.flash > .01 && !this.reduce.matches) {
      c.strokeStyle = rgba('#fa678d', this.flash * .66);
      c.lineWidth = 14;
      c.strokeRect(0, 0, W, H);
    }
  }

  dashCharge(game) {
    return 1 - game.player.dashWait / (game.mods.dashCooldown || RULES.dashCooldown);
  }
}
