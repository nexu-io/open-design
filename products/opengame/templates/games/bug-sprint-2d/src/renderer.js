import { PALETTES, VIEW } from './config.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const noise = n => ((Math.sin(n * 127.1 + 311.7) * 43758.5453) % 1 + 1) % 1;
const effectStyles = {
  jump: ['#ecf4a3', 8], air: ['#a6ffdc', 13], dash: ['#ecff9e', 24],
  spring: ['#ffef9c', 22], land: ['#dfeea2', 8], dew: ['#ffe078', 9],
  smash: ['#e9ff92', 22], hit: ['#ff9677', 19], win: ['#ffdf81', 55], loss: ['#ffa482', 18],
};

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.bg = new Image();
    this.bg.onload = () => { this.backdrop = null; };
    this.bg.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.clock = 0;
    this.shake = 0;
    this.portrait = matchMedia('(orientation: portrait)');
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(bounds.width * dpr));
    this.canvas.height = Math.max(1, Math.round(bounds.height * dpr));
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  consume(events) {
    for (const { kind, x, y, label } of events) {
      const [color, count] = effectStyles[kind];
      const light = this.reduced.matches;
      for (let i = 0; i < (light ? Math.ceil(count / 4) : count); i++) {
        const angle = Math.random() * TAU;
        const speed = 30 + Math.random() * (kind === 'win' ? 480 : 230);
        const life = 0.23 + Math.random() * 0.55;
        this.particles.push({
          x, y, vx: Math.cos(angle) * speed - (kind === 'dash' ? 180 : 0),
          vy: Math.sin(angle) * speed - 50, life, max: life, color, size: 2 + Math.random() * 5,
        });
      }
      if (label) this.popups.push({ x, y: y - 22, color, label, life: 0.78 });
      if (!light && ['dash', 'spring', 'smash', 'hit', 'win', 'loss'].includes(kind)) {
        this.shake = Math.max(this.shake, kind === 'hit' || kind === 'loss' ? 10 : 5);
      }
    }
  }

  draw(game, dt) {
    const { ctx: c, canvas } = this;
    if (game.phase !== 'paused') this.clock += dt;
    const title = game.phase === 'title';
    const palette = PALETTES[game.course.spec.theme];
    c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    this.background(palette, title, game.camera);

    c.save();
    const shake = this.shake;
    c.translate(Math.sin(this.clock * 117) * shake, Math.cos(this.clock * 151) * shake * 0.5);
    this.shake = Math.max(0, shake - dt * 52);
    if (title) {
      const bob = this.reduced.matches ? 0 : Math.sin(this.clock * 2.2) * 11;
      c.save();
      if (this.portrait.matches) c.translate(-314, 0);
      this.branch(598, 549, 890, palette, 3);
      this.branch(1038, 410, 328, palette, 5);
      this.branch(782, 655, 400, palette, 1);
      this.dew(1141, 340, 1.6, palette.glow);
      this.dew(1207, 320, 0.9, palette.glow);
      this.beetle(961, 453 + bob, 3.1, this.clock * 10, -0.13, false, false);
      this.dew(749, 473, 1.05, palette.glow);
      this.dew(803, 443, 0.74, palette.glow);
      c.restore();
      this.foreground(palette, 0);
    } else {
      this.playfield(game, palette);
      this.effects(game.camera, game.phase === 'paused' ? 0 : dt);
      this.foreground(palette, game.camera);
    }
    c.restore();
  }

  background(palette, title, camera) {
    const { ctx: c } = this;
    if (this.backdrop?.palette !== palette) {
      const layer = document.createElement('canvas');
      layer.width = W;
      layer.height = H;
      const sky = layer.getContext('2d');
      const base = sky.createLinearGradient(0, 0, W * 0.68, H);
      base.addColorStop(0, palette.haze);
      base.addColorStop(0.48, palette.sky);
      base.addColorStop(1, palette.near);
      sky.fillStyle = base;
      sky.fillRect(0, 0, W, H);
      if (this.bg.naturalWidth) {
        const zoom = Math.max(W / this.bg.naturalWidth, H / this.bg.naturalHeight);
        const w = this.bg.naturalWidth * zoom, h = this.bg.naturalHeight * zoom;
        sky.globalAlpha = 0.84;
        sky.drawImage(this.bg, (W - w) / 2, (H - h) * 0.38, w, h);
        sky.globalAlpha = 1;
        sky.fillStyle = palette.sky + '40';
        sky.fillRect(0, 0, W, H);
      }
      const light = sky.createRadialGradient(938, 235, 40, 938, 235, 690);
      light.addColorStop(0, palette.haze + '45');
      light.addColorStop(1, palette.near + '85');
      sky.fillStyle = light;
      sky.fillRect(0, 0, W, H);
      this.backdrop = { palette, layer };
    }
    c.drawImage(this.backdrop.layer, 0, 0);

    this.canopy(palette.far, camera * 0.19, 0.34, 0);
    this.canopy(palette.near, camera * 0.39, 0.4, 1);
    const ground = c.createLinearGradient(0, 365, 0, H);
    ground.addColorStop(0, palette.near + '00');
    ground.addColorStop(1, palette.near + 'f7');
    c.fillStyle = ground;
    c.fillRect(0, 365, W, H - 365);
    for (let i = 0; i < 42; i++) {
      const t = this.reduced.matches ? 0 : this.clock;
      const x = ((noise(i + 1) * (W + 60) - camera * 0.13 + Math.sin(t + i) * 16) % (W + 60) + W + 60) % (W + 60) - 30;
      const y = 72 + noise(i + 42) * 550 + Math.sin(t * 1.5 + i * 2) * 11;
      c.globalAlpha = 0.13 + 0.28 * (0.5 + Math.sin(t * 1.6 + i) * 0.5);
      this.ellipse(x, y, 1.1 + noise(i + 10) * 4.5, 1.1 + noise(i + 10) * 4.5, palette.glow);
    }
    c.globalAlpha = 1;
    if (title && !this.portrait.matches) {
      const curtain = c.createLinearGradient(0, 0, W, 0);
      curtain.addColorStop(0, palette.near + 'fa');
      curtain.addColorStop(0.43, palette.near + 'd0');
      curtain.addColorStop(0.73, palette.near + '05');
      curtain.addColorStop(1, palette.near + '25');
      c.fillStyle = curtain;
      c.fillRect(0, 0, W, H);
    }
  }

  canopy(color, camera, opacity, row) {
    const { ctx: c } = this;
    c.save();
    c.globalAlpha = opacity;
    const spacing = row ? 408 : 242;
    const first = Math.floor(camera / spacing);
    for (let i = first - 1; i <= first + Math.ceil(W / spacing) + 1; i++) {
      const x = i * spacing - camera + noise(i + 10) * 112;
      const base = 712 + noise(i + 25) * 100;
      const top = (row ? 164 : 60) + noise(i + 70) * 330;
      const lean = 60 + noise(i + 72) * 107;
      c.strokeStyle = color;
      c.lineCap = 'round';
      c.lineWidth = (row ? 24 : 12) + noise(i + 64) * 18;
      c.beginPath();
      c.moveTo(x, base);
      c.bezierCurveTo(x + 2, base - 150, x + lean * 0.3, top + 125, x + lean, top);
      c.stroke();
      for (let j = 0; j < 4; j++) {
        const side = j % 2 ? -1 : 1;
        this.silhouette(x + lean * (0.9 - j * 0.13), top + j * 67, (61 + noise(i * 7 + j) * 111) * side, -34 - j * 7, color);
      }
    }
    c.restore();
  }

  silhouette(x, y, dx, dy, color) {
    const c = this.ctx;
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + dx * 0.35, y + dy - 30, x + dx, y + dy);
    c.quadraticCurveTo(x + dx * 0.72, y + 20, x, y);
    c.fill();
  }

  foreground(palette, camera) {
    const c = this.ctx;
    c.save();
    c.globalAlpha = 0.88;
    const drift = (camera * 0.51) % 247;
    for (let i = -1; i < 7; i++) {
      const x = i * 247 - drift + 45;
      const y = 744 + noise(i + 44) * 39;
      this.silhouette(x, y, -91, -73 - noise(i + 33) * 65, palette.near);
      this.silhouette(x, y - 10, 112, -42 - noise(i + 13) * 85, palette.near);
      this.silhouette(x + 29, y - 13, 70, -86, palette.near + '9e');
    }
    c.restore();
  }

  playfield(game, palette) {
    const { ctx: c } = this;
    const { course, player: p, camera } = game;
    const visible = x => x - camera > -80 && x - camera < W + 80;
    for (const [i, platform] of course.platforms.entries()) {
      if (platform.x + platform.width >= camera - 100 && platform.x <= camera + W + 100) {
        this.branch(platform.x - camera, platform.y, platform.width, palette, i);
      }
    }
    for (const spring of course.springs) if (visible(spring.x)) this.spring(spring.x - camera, spring.y, spring.pulse);
    for (const item of course.pickups) if (!item.taken && visible(item.x)) this.dew(item.x - camera, item.y, 0.74, palette.glow);
    for (const enemy of course.enemies) if (!enemy.down && visible(enemy.x)) this.predator(enemy.x - camera, enemy.y, enemy.kind, enemy.facing);
    if (visible(course.finish)) this.finish(course.finish - camera, course.platforms.at(-1).y, palette);

    const x = p.x - camera;
    const floor = course.platforms.find(ledge => p.x >= ledge.x && p.x <= ledge.x + ledge.width);
    if (floor && p.y <= floor.y + 1) {
      c.globalAlpha = Math.max(0.02, 0.48 - (floor.y - p.y) / 320);
      this.ellipse(x, floor.y + 3, 34, 8, '#091c15');
      c.globalAlpha = 1;
    }
    const tilt = p.grounded ? 0 : Math.max(-0.28, Math.min(0.31, p.vy / 1350));
    if (p.dash > 0 && !this.reduced.matches) {
      for (let i = 1; i <= 3; i++) {
        c.globalAlpha = (4 - i) * 0.1;
        this.beetle(x - i * 30, p.y - 25, 1.08 - i * 0.085, this.clock * 26, tilt, true, false);
      }
      c.globalAlpha = 1;
    }
    if (p.invulnerable > 0 && Math.floor(this.clock * 18) % 2) c.globalAlpha = 0.53;
    this.beetle(x, p.y - 25, 1.08, this.clock * 25, tilt, p.dash > 0, p.grounded);
    c.globalAlpha = 1;
  }

  branch(x, y, width, p, seed) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    const bark = c.createLinearGradient(0, -10, 0, 100);
    bark.addColorStop(0, p.vein);
    bark.addColorStop(0.15, p.bark);
    bark.addColorStop(0.64, p.near);
    bark.addColorStop(1, '#101b15');
    c.fillStyle = bark;
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(width * 0.24, -7, width * 0.73, -5, width, 0);
    c.bezierCurveTo(width * 0.98, 42, width * 0.71, 80, width * 0.48, 75);
    c.bezierCurveTo(width * 0.25, 93, width * 0.04, 43, 0, 0);
    c.fill();
    c.save();
    c.clip();
    for (let i = 0; i < 8; i++) {
      const y = 11 + i * 9;
      this.line(p.vein + (i % 2 ? '18' : '33'), 1 + (i % 3), 0, y, width, y - 10, width * 0.42, y + 35, width * 0.78, y - 6);
    }
    c.restore();
    const top = c.createLinearGradient(0, -19, 0, 31);
    top.addColorStop(0, p.vein);
    top.addColorStop(0.33, p.leaf);
    top.addColorStop(1, p.bark);
    c.fillStyle = top;
    c.beginPath();
    c.moveTo(-3, 0);
    c.bezierCurveTo(width * 0.23, -18, width * 0.75, -15, width + 5, 0);
    c.bezierCurveTo(width * 0.78, 35, width * 0.15, 31, -3, 0);
    c.fill();
    this.line(p.vein + 'bc', 2, 5, 0, width - 4, 0, width * 0.33, 5, width * 0.69, 8);
    for (let i = 1; i < width / 32; i++) {
      const at = i * 32;
      this.line(p.vein + '58', 1.3, at, 5, at - 24, -6);
      this.line(p.vein + '50', 1.3, at, 5, at + 22, 16);
    }
    for (let i = 0; i < width / 72; i++) {
      const at = 23 + i * 70 + noise(i + seed * 8) * 17;
      this.silhouette(at, 9, -19 - noise(i + seed) * 28, -12, p.leaf);
      this.silhouette(at + 8, 17, 24 + noise(i * 2 + seed) * 30, 19, p.leaf + 'df');
      if ((i + seed) % 3 === 0) {
        this.line(p.bark, 2, at, 17, at + 4, 65, at + 24, 28, at - 17, 54);
        this.silhouette(at + 3, 61, -17, 11, p.leaf + 'bd');
        this.ellipse(at + 8, 11, 4, 2, p.vein);
      }
    }
    c.restore();
  }

  beetle(x, y, scale, stride, tilt, dash, grounded) {
    const c = this.ctx;
    c.save();
    c.translate(x, y + (grounded ? Math.sin(stride * 2) * 1.3 : 0));
    c.rotate(tilt);
    c.scale(scale, scale);

    if (!grounded) {
      c.save();
      const wing = c.createLinearGradient(-27, -61, 7, 3);
      wing.addColorStop(0, '#fff9ccda');
      wing.addColorStop(1, '#b1e2b929');
      c.translate(-12, -10);
      c.rotate(Math.sin(stride * 3) * 0.11 - 0.14);
      c.fillStyle = wing;
      c.beginPath();
      c.moveTo(5, 5);
      c.bezierCurveTo(-56, -1, -53, -68, -29, -58);
      c.bezierCurveTo(-10, -65, 10, -23, 5, 5);
      c.fill();
      this.line('#f6ffd0a4', 0.8, 1, 1, -33, -55, -21, -11, -25, -29);
      this.line('#f6ffd075', 0.8, -17, -19, -44, -30);
      c.restore();
    }

    for (let i = 0; i < 3; i++) {
      const root = -23 + i * 16;
      const kick = grounded ? Math.sin(stride + i * 2.15) * 9 : -4 + i * 2;
      this.line('#192822', 4, root, 9, root - 11 - kick, 25, root - 12 + kick, 14, root - 6 - kick, 21);
      this.line('#788854', 1.05, root - 1, 12, root - 9 - kick, 22);
      this.ellipse(root - 11 - kick, 25, 4, 1.55, '#2d3d24');
    }

    this.ellipse(12, 4, 29, 16, '#303e27');
    c.save();
    c.rotate(-0.13);
    const shell = c.createLinearGradient(-33, -30, 15, 25);
    shell.addColorStop(0, dash ? '#fff8bd' : '#fff28c');
    shell.addColorStop(0.24, dash ? '#deff73' : '#e6eb55');
    shell.addColorStop(0.58, dash ? '#86da41' : '#a8bd29');
    shell.addColorStop(0.82, '#5d8127');
    shell.addColorStop(1, '#274a24');
    c.shadowColor = '#101d15b0';
    c.shadowBlur = 8 * scale;
    this.ellipse(-10, -3, 37, 24, shell);
    c.shadowBlur = 0;
    this.line('#f7ffbebb', 1.2, -45, -4, 23, -10, -40, -27, 6, -31);
    this.line('#384c249e', 2, -45, 2, 24, -1, -26, 8, -9, -8);
    this.line('#f6fb9399', 1, -43, 4, 22, 1, -28, 11, -8, -5);
    c.save();
    c.rotate(-0.28);
    this.ellipse(-21, -18, 15, 4, '#ffffde81');
    this.ellipse(-25, -19, 7, 1.7, '#fffff4c9');
    c.restore();
    for (let i = 0; i < 5; i++) this.ellipse(-34 + 6 * i, 10 + Math.sin(i) * 3, 0.9, 0.75, '#f7f59d8a');
    c.restore();

    const head = c.createLinearGradient(16, -24, 41, 19);
    head.addColorStop(0, '#cbdc67');
    head.addColorStop(0.45, '#688d3c');
    head.addColorStop(1, '#263c26');
    this.ellipse(26, -1, 17, 18, head);
    this.ellipse(36, -5, 10, 11, '#f6f5cf');
    this.ellipse(41, -5, 5.5, 8, '#17241c');
    this.ellipse(42, -8, 2.1, 2.1, '#ffffff');
    this.ellipse(40, -2, 0.9, 0.9, '#f9fbb2');
    this.ellipse(38, 6, 5, 2.6, '#f9ae6589');
    this.line('#263825', 1.3, 35, 10, 43, 8, 39, 12, 41, 11);
    const feeler = Math.sin(stride * 0.45) * 2;
    this.line('#304c2b', 2.4, 23, -14, 43, -34 + feeler, 21, -30, 35, -40);
    this.line('#57743a', 1.8, 30, -14, 52, -25 - feeler, 33, -27, 44, -33);
    this.ellipse(43, -34 + feeler, 3.4, 2.8, '#cedb62');
    this.ellipse(52, -25 - feeler, 3, 2.2, '#accc62');
    c.restore();
  }

  dew(x, y, scale, light) {
    const c = this.ctx;
    const bob = this.reduced.matches ? 0 : Math.sin(this.clock * 3.4 + x * 0.018) * 5;
    c.save();
    c.translate(x, y + bob);
    c.scale(scale, scale);
    const shine = c.createRadialGradient(-4, -7, 1, 0, 0, 17);
    shine.addColorStop(0, '#fffbd2');
    shine.addColorStop(0.39, '#ffe689');
    shine.addColorStop(0.78, '#eaa842');
    shine.addColorStop(1, '#aa6428');
    c.shadowColor = light;
    c.shadowBlur = 16;
    c.fillStyle = shine;
    c.beginPath();
    c.moveTo(0, -15);
    c.bezierCurveTo(3, -8, 12, -4, 12, 4);
    c.bezierCurveTo(12, 18, -12, 18, -12, 4);
    c.bezierCurveTo(-12, -4, -4, -8, 0, -15);
    c.fill();
    c.shadowBlur = 0;
    this.ellipse(-4, 0, 2.4, 4.5, '#fffee3');
    this.ellipse(3, 8, 4, 1.4, '#ffde77');
    c.restore();
  }

  predator(x, y, kind, facing) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.scale(facing, 1);
    if (kind === 'wasp') {
      const wing = Math.sin(this.clock * 52);
      this.ellipse(-11, -14, 18, 5 + (wing + 1) * 3, '#ebfff2ae', -0.45);
      this.ellipse(-1, -15, 13, 5 + (1 - wing) * 3, '#fffae4d0', -0.82);
      c.fillStyle = '#372628';
      c.beginPath();
      c.moveTo(-29, 8);
      c.lineTo(-13, -3);
      c.lineTo(-12, 10);
      c.fill();
    } else {
      for (let i = 0; i < 4; i++) {
        const root = -17 + i * 10, walk = Math.sin(this.clock * 17 + i * 2) * 5;
        this.line('#30202b', 2.5, root, 4, root - walk - 3, 17, root + walk, 9, root - walk + 1, 13);
      }
    }
    const body = c.createLinearGradient(0, -14, 0, 18);
    body.addColorStop(0, kind === 'wasp' ? '#ffe698' : '#f297a3');
    body.addColorStop(0.58, kind === 'wasp' ? '#d8943d' : '#b14b69');
    body.addColorStop(1, '#442c3d');
    this.ellipse(-5, 0, 20, 13, body);
    this.line('#422e3c', 4, -10, -11, -6, 11, -4, -4, -4, 3);
    this.line('#422e3c', 3, -19, -8, -15, 9, -14, -3, -12, 4);
    this.ellipse(15, -2, 12, 11, '#583a48');
    this.ellipse(20, -4, 4.5, 5.3, '#fff1b5');
    this.ellipse(22, -3.5, 1.9, 3.4, '#290d1e');
    this.line('#2e2230', 1.8, 15, -10, 24, -7);
    this.line('#d48e7d', 1.7, 10, -10, 17, -19, 9, -16, 13, -18);
    c.restore();
  }

  spring(x, y, pulse) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    const stretch = Math.sin(pulse / 0.36 * Math.PI) * 23;
    const bulb = c.createLinearGradient(0, -35 - stretch, 0, 0);
    bulb.addColorStop(0, '#fff495');
    bulb.addColorStop(0.51, '#fdba47');
    bulb.addColorStop(1, '#a54d37');
    this.ellipse(0, 0, 29, 7, '#172f28');
    this.silhouette(-2, -1, -32, -8, '#87b846');
    this.silhouette(0, -1, 33, -6, '#a6d555');
    this.line('#c4ed85', 4, 0, 0, 1, -25 - stretch, -8, -9, 7, -15);
    this.ellipse(1, -20 - stretch, 24, 12, bulb);
    this.ellipse(-5, -25 - stretch, 10, 2.8, '#fff5b4bd');
    this.line('#fff7c7', 1.45, -6, -18 - stretch, 7, -18 - stretch);
    c.restore();
  }

  finish(x, y, palette) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    this.ellipse(0, 1, 34, 10, '#122d22');
    this.line(palette.vein, 5, -23, 0, -20, -119, -29, -38, -23, -88);
    this.ellipse(-20, -120, 6, 6, palette.glow);
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 6; i++) {
        const a = i * 13, b = a + 13, top = -111 + j * 12;
        const wave = n => Math.sin(n * 0.058 - this.clock * 5) * n * 0.075;
        c.fillStyle = (i + j) % 2 ? palette.bark : '#fff5bc';
        c.beginPath();
        c.moveTo(a - 18, top + wave(a));
        c.lineTo(b - 18, top + wave(b));
        c.lineTo(b - 18, top + 12 + wave(b));
        c.lineTo(a - 18, top + 12 + wave(a));
        c.fill();
      }
    }
    c.restore();
  }

  effects(camera, dt) {
    const c = this.ctx;
    this.particles = this.particles.filter(p => p.life > 0);
    this.popups = this.popups.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.vy += 240 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      c.globalAlpha = Math.max(0, p.life / p.max);
      this.ellipse(p.x - camera, p.y, p.size * 1.35, p.size * 0.59, p.color, p.vy * 0.014);
    }
    c.textAlign = 'center';
    c.font = '900 19px system-ui, sans-serif';
    c.lineWidth = 4;
    c.strokeStyle = '#203025';
    for (const p of this.popups) {
      p.life -= dt;
      p.y -= 49 * dt;
      c.globalAlpha = Math.max(0, Math.min(1, p.life * 4));
      c.strokeText(p.label, p.x - camera, p.y);
      c.fillStyle = p.color;
      c.fillText(p.label, p.x - camera, p.y);
    }
    c.globalAlpha = 1;
  }

  ellipse(x, y, rx, ry, color, angle = 0) {
    const c = this.ctx;
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, rx, ry, angle, 0, TAU);
    c.fill();
  }

  line(color, width, x, y, endX, endY, ax, ay, bx, by) {
    const c = this.ctx;
    c.strokeStyle = color;
    c.lineCap = 'round';
    c.lineWidth = width;
    c.beginPath();
    c.moveTo(x, y);
    if (ax === undefined) c.lineTo(endX, endY);
    else c.bezierCurveTo(ax, ay, bx, by, endX, endY);
    c.stroke();
  }
}
