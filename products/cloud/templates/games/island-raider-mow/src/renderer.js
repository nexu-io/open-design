import { COLORS, HEIGHT, RAIDERS, STAGES, WIDTH } from './config.js';

const TAU = Math.PI * 2;
const { ink, white, mint, gold, coral, foam } = COLORS;
const rand = (min, max) => min + Math.random() * (max - min);
const drift = n => (Math.sin(n * 127.1 + 1.7) * 43758.5453 % 1 + 1) % 1;

export class IslandRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.backdrop = document.createElement('canvas');
    this.particles = [];
    this.rings = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
    this.kick = 0;
    this.time = 0;
    this.tint = '';
    this.motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize = this.resize.bind(this);
    this.image.addEventListener('load', this.resize);
    new ResizeObserver(this.resize).observe(canvas);
    this.resize();
  }

  resize() {
    const box = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(box.width * ratio));
    this.canvas.height = Math.max(1, Math.round(box.height * ratio));
    this.tint = '';
  }

  reset() {
    this.particles.length = this.rings.length = this.popups.length = 0;
    this.shake = this.kick = this.flash = 0;
  }

  ellipse(x, z, rx, rz, fill, rotation = 0) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(x, z, rx, rz, rotation, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  line(x, z, dx, dz, color, width = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x, z);
    ctx.lineTo(dx, dz);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  ring(x, z, radius, color, width, ratio = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(x, z, radius, radius * ratio, 0, 0, TAU);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  diamond(x, z, r, color) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x, z - r);
    ctx.lineTo(x + r * .71, z);
    ctx.lineTo(x, z + r);
    ctx.lineTo(x - r * .71, z);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  prepareBackground(tint) {
    if (this.tint === tint) return;
    this.tint = tint;
    const { width, height } = this.canvas;
    this.backdrop.width = width;
    this.backdrop.height = height;
    const ctx = this.backdrop.getContext('2d');
    const fallback = ctx.createLinearGradient(0, 0, width * .35, height);
    fallback.addColorStop(0, '#347a88');
    fallback.addColorStop(.53, '#69d6c4');
    fallback.addColorStop(.83, '#4bc5cb');
    fallback.addColorStop(1, '#f6c88e');
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, width, height);
    const img = this.image;
    if (img.complete && img.naturalWidth) {
      const s = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      const w = img.naturalWidth * s;
      const h = img.naturalHeight * s;
      ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = tint + '24';
    ctx.fillRect(0, 0, width, height);
    const grade = ctx.createLinearGradient(0, 0, 0, height);
    grade.addColorStop(0, '#09272fa6');
    grade.addColorStop(.19, '#0c394638');
    grade.addColorStop(.68, '#136c6e12');
    grade.addColorStop(.91, '#0c304d55');
    grade.addColorStop(1, '#091d2eab');
    ctx.fillStyle = grade;
    ctx.fillRect(0, 0, width, height);
  }

  water() {
    const ctx = this.ctx;
    const t = this.time;
    ctx.lineCap = 'round';
    for (let i = 0; i < 34; i++) {
      const z = 85 + drift(i + 93) * 545;
      const x = (drift(i) * 429 + t * (3 + drift(i + 29) * 7)) % 429 - 19;
      const w = 6 + drift(i + 51) * 38;
      ctx.globalAlpha = (.5 + .5 * Math.sin(i + t * 1.1)) * .29;
      ctx.beginPath();
      ctx.moveTo(x, z);
      ctx.quadraticCurveTo(x + w * .4, z - 3, x + w, z);
      ctx.strokeStyle = i % 3 ? foam : white;
      ctx.lineWidth = i % 3 ? .75 : 1.4;
      ctx.stroke();
      if (i % 6 === 0) this.diamond(x + w + 5, z - 4, 2.6, white);
    }
    ctx.globalAlpha = 1;
  }

  shot(x, z, dx, dz, hostile = false) {
    const speed = Math.hypot(dx, dz) || 1;
    const tail = hostile ? 17 : 24;
    const tx = x - dx / speed * tail;
    const tz = z - dz / speed * tail;
    this.line(tx, tz, x, z, hostile ? '#9e324a9f' : '#087d9390', hostile ? 7 : 6);
    this.line(tx, tz, x, z, hostile ? coral : mint, hostile ? 3.2 : 2.5);
    this.ellipse(x, z, hostile ? 4.3 : 3, hostile ? 4.3 : 2.6, hostile ? gold : white);
  }

  gem(gem) {
    const t = this.time + gem.seed;
    const z = gem.z - 3 + Math.sin(t * 3) * 2;
    const radius = gem.value >= 4 ? 6 : 4;
    this.ellipse(gem.x, gem.z + 4, radius + 1, 2, '#14564d54');
    this.diamond(gem.x, z, radius + 1.7, '#13694b');
    this.diamond(gem.x, z, radius, '#64ec9b');
    this.diamond(gem.x - .8, z - 1.5, radius * .56, '#e1ffe1');
  }

  unit(unit, hero = false, scale = 1, demo = false) {
    const ctx = this.ctx;
    const t = this.time;
    const { x, z, angle } = unit;
    const spec = hero ? null : RAIDERS[unit.kind];
    const color = hero ? '#168c8d' : spec.color;
    const light = hero ? '#94ffe6' : spec.light;
    const size = (hero ? 1.12 : unit.radius / 11) * scale;
    const stride = Math.sin(t * 14 + (unit.seed ?? 0)) * (hero && !unit.moving ? .9 : 3);
    this.ellipse(x + 3, z + 7 * size, 13 * size, 6 * size, '#062f3d60');
    this.ring(x, z + 4 * size, 14 * size, hero ? '#d4ffedc9' : '#ffead268', hero ? 1.6 : 1, .65);
    if (hero && unit.shield > 0) this.ring(x, z, size * 16, '#e1ffffc0', 2);

    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(angle);
    ctx.scale(size, size);
    if (hero && unit.shield > 0 && Math.floor(t * 24) % 2) ctx.globalAlpha = .61;
    this.ellipse(-6 + stride, -5.5, 5.4, 3.6, ink);
    this.ellipse(-6 - stride, 5.5, 5.4, 3.6, ink);
    this.ellipse(-6 + stride, -5.9, 3.7, 1.3, '#586274');
    this.ellipse(-6 - stride, 5.9, 3.7, 1.3, '#586274');

    this.ellipse(-1, 0, 11, 10.8, ink);
    this.ellipse(-1.1, 0, 9.4, 9.3, unit.hit ? white : color);
    this.ellipse(-3.6, -3.9, 5.3, 3.5, light, -.2);
    this.ellipse(-6.8, 1, 4.1, 6.1, ink);
    this.ellipse(-7.5, .5, 2.6, 4.4, hero ? '#e9b868' : '#b18368');
    this.line(-6.7, 4.4, 1, 8, light, 1.7);
    this.ellipse(4, -.45, 7.6, 7.4, ink);
    this.ellipse(4.5, 0, 5.9, 5.9, '#f9bb83');
    this.ellipse(3.2, -.7, 5.2, 6.3, unit.hit ? white : light);
    this.ellipse(2.7, -1.7, 3.6, 4.2, color);
    this.line(6.5, -5, 8.4, 3.5, ink, 2);
    if (unit.kind === 'boss') {
      this.line(-1.7, -6, 2.7, -9, gold, 2.5);
      this.line(2.7, -9, 6.1, -6, gold, 2.5);
    }

    if (hero || spec.shot) {
      const recoil = hero ? (demo ? Math.max(0, .16 - t % .8) * 15 : this.kick * 18) : 0;
      this.line(5, 7, 21 - recoil, 7, ink, 7.4);
      this.line(7, 6.5, 20 - recoil, 6.5, hero ? '#357388' : '#8e5069', 4.1);
      this.line(8, 5, 18 - recoil, 5, hero ? foam : gold, 1.4);
      this.line(19 - recoil, 5.7, 20 - recoil, 8.2, hero ? gold : coral, 2.5);
      this.ellipse(6, 7, 3, 2.7, '#f6ba89');
      if (hero && (demo ? t % .8 < .11 : this.kick > .045)) {
        this.diamond(25, 7, 7, '#ffac54');
        this.diamond(26.5, 7, 3.8, white);
      }
    } else {
      this.line(5, 8, 9, 11, ink, 4.4);
      this.line(9, 11, 16, 13, '#5c555f', 4.2);
      this.line(10, 10.5, 16, 12, '#f8e5c7', 2.1);
    }
    ctx.restore();

    if (!hero && unit.hp < unit.maxHp && unit.kind !== 'boss') {
      const w = 16 * size;
      this.line(x - w / 2, z - 15 * size, x + w / 2, z - 15 * size, '#21333ac0', 3);
      this.line(x - w / 2, z - 15 * size, x - w / 2 + w * unit.hp / unit.maxHp, z - 15 * size, gold, 1.4);
    }
  }

  demo() {
    const t = this.time;
    const hero = { x: 161 + Math.sin(t * 1.5) * 10, z: 318 + Math.cos(t * 1.2) * 9, angle: -.48, moving: true };
    this.ellipse(198, 320, 129, 63, '#1a6f7c38', -.16);
    this.ring(197, 319, 119, '#e8fff081', 1.3, .48);
    this.ring(195, 321, 132, '#ebfff13f', 1, .53);
    const raiders = [
      { kind: 'heavy', x: 271, z: 280, radius: 15, seed: 1.6, scale: 1.36 },
      { kind: 'rush', x: 100, z: 277, radius: 8, seed: 2, scale: 1.5 },
      { kind: 'deck', x: 273, z: 357, radius: 10, seed: 3.1, scale: 1.41 },
      { kind: 'deck', x: 109, z: 359, radius: 10, seed: 4, scale: 1.17 }
    ];
    for (const raider of raiders) {
      raider.x += Math.sin(t * 1.25 + raider.seed) * 11;
      raider.z += Math.cos(t * 1.53 + raider.seed) * 7;
      raider.angle = Math.atan2(hero.z - raider.z, hero.x - raider.x);
    }
    for (const unit of [...raiders, hero].sort((a, b) => a.z - b.z)) this.unit(unit, unit === hero, unit.scale ?? 1.95, true);
    const travel = t % .8 * 250;
    if (travel < 91) this.shot(hero.x + 36 + travel, hero.z + 3 - travel * .35, 250, -88);
    for (let i = 0; i < 8; i++) {
      const a = t * .8 + i * TAU / 8;
      const x = 193 + Math.cos(a) * (105 + i * 4);
      const z = 320 + Math.sin(a) * (43 + i * 3);
      this.ctx.globalAlpha = .37 + .51 * (Math.sin(t * 1.4 + i) ** 2);
      this.diamond(x, z, 2 + i % 3, i % 2 ? mint : gold);
    }
    this.ctx.globalAlpha = 1;
  }

  burst(x, z, count, color, speed = 95) {
    for (let i = 0; i < count && this.particles.length < 440; i++) {
      const a = rand(0, TAU);
      const v = rand(speed * .25, speed);
      const life = rand(.18, .61);
      this.particles.push({ x, z, dx: Math.cos(a) * v, dz: Math.sin(a) * v, size: rand(1.2, 4.2), life, max: life, color });
    }
  }

  event(type, at) {
    if (type === 'shot') {
      this.kick = .11;
      this.burst(at.x + Math.cos(at.angle) * 21, at.z + Math.sin(at.angle) * 21, 4, gold, 64);
    } else if (type === 'hit' || type === 'down') {
      const down = type === 'down';
      this.burst(at.x, at.z, down ? 14 : 5, down ? RAIDERS[at.kind].light : white, down ? 137 : 74);
      if (down) {
        this.burst(at.x, at.z, 6, gold, 84);
        if (this.popups.length < 40) this.popups.push({
          x: at.x, z: at.z - 13, life: .87, text: at.combo > 2 && at.combo % 3 === 0 ? at.combo + '× COMBO' : '+' + at.points,
          color: at.combo > 2 ? gold : white
        });
        if (at.kind === 'boss') this.shake = .38;
      }
    } else if (type === 'pulse') {
      this.shake = .26;
      this.rings.push({ ...at, life: .53, max: .53 });
      this.burst(at.x, at.z, 30, mint, 202);
    } else if (type === 'hurt') {
      this.shake = .23;
      this.flash = .25;
      this.burst(at.x, at.z, 18, coral, 124);
    } else if (type === 'pickup' || type === 'chosen' || type === 'victory') {
      this.burst(at.x, at.z, type === 'pickup' ? 5 : 34, type === 'victory' ? gold : mint, 124);
    }
  }

  effects(dt) {
    const ctx = this.ctx;
    this.kick = Math.max(0, this.kick - dt);
    this.shake = Math.max(0, this.shake - dt);
    this.flash = Math.max(0, this.flash - dt);
    this.rings = this.rings.filter(ring => {
      ring.life -= dt;
      if (ring.life <= 0) return false;
      const progress = 1 - ring.life / ring.max;
      const r = 9 + ring.range * (1 - (1 - progress) ** 2);
      ctx.globalAlpha = 1 - progress;
      this.ring(ring.x, ring.z, r, mint, 10 * (1 - progress) + 1);
      this.ring(ring.x, ring.z, Math.max(3, r - 8), white, 2);
      return true;
    });
    this.particles = this.particles.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      p.x += p.dx * dt;
      p.z += p.dz * dt;
      p.dx *= Math.max(0, 1 - dt * 3);
      p.dz *= Math.max(0, 1 - dt * 3);
      ctx.globalAlpha = p.life / p.max;
      this.diamond(p.x, p.z, Math.max(.4, p.size * ctx.globalAlpha), p.color);
      return true;
    });
    ctx.textAlign = 'center';
    ctx.font = 'bold 11px system-ui';
    this.popups = this.popups.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      p.z -= dt * 32;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeText(p.text, p.x, p.z);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.z);
      return true;
    });
    ctx.globalAlpha = 1;
  }

  stick(input) {
    const { x, z, dx, dz, active } = input;
    this.ellipse(x, z, 27, 27, '#09283968');
    this.ring(x, z, 27, '#e3fff7a1', 1);
    this.ring(x, z, 19, '#f2fff13e', 1);
    this.ellipse(x + dx * 22, z + dz * 22, 11.5, 11.5, active ? '#c3fff3ec' : '#cbfff1a0');
    this.ring(x + dx * 22, z + dz * 22, 11, '#f9fffbd5', 1);
  }

  draw(game, dt, input) {
    const ctx = this.ctx;
    const { width, height } = this.canvas;
    const stage = STAGES[game.stage];
    this.time += this.motion || game.phase === 'playing' ? dt : dt * .22;
    this.prepareBackground(stage.tint);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0);
    ctx.setTransform(width / WIDTH, 0, 0, height / HEIGHT, 0, 0);
    ctx.save();
    if (this.motion && this.shake > 0) ctx.translate(rand(-17, 17) * this.shake, rand(-17, 17) * this.shake);
    this.water();
    if (!game.player) {
      this.demo();
    } else {
      for (const gem of game.gems) this.gem(gem);
      for (const enemy of [...game.enemies, game.player].sort((a, b) => a.z - b.z)) this.unit(enemy, enemy === game.player);
      for (const shot of game.shots) this.shot(shot.x, shot.z, shot.dx, shot.dz);
      for (const shot of game.flares) this.shot(shot.x, shot.z, shot.dx, shot.dz, true);
      this.effects(dt);
    }
    ctx.restore();
    if (this.flash > 0) {
      ctx.fillStyle = 'rgba(226,53,62,' + this.flash * .58 + ')';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    if (game.phase === 'playing') this.stick(input);
  }
}
