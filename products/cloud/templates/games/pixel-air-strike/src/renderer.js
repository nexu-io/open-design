import { ENEMIES, FIELD, PALETTE, STAGES } from './config.js';

const { width: W, height: H } = FIELD;
const tau = Math.PI * 2;
const playerColors = ['#15435c', '#287d8f', '#6fe5df', '#f7ffe1'];
const pilotArt = [
  '........4........',
  '........4........',
  '.......343.......',
  '.......343.......',
  '......23432......',
  '......23532......',
  '..3...23532...3..',
  '..3..2235322..3..',
  '.232.2235322.232.',
  '.233223353322332.',
  '12333322422333321',
  '12343222422234321',
  '12223324442332221',
  '.11222233322211.',
  '...16112221161...',
  '...16.11.11.61...',
  '......6...6......',
];
const shipArt = {
  scout: ['.3.........3.', '132...2...231', '1332.343.2331', '.23323232332.', '..123353321..', '...1222221...', '.....1.1.....'],
  dart: ['...3.....3...', '..32.....23..', '.322.232.223.', '1222334332221', '..233353332..', '...1234321...', '.....232.....', '......1......'],
  tank: ['.33.......33.', '1222..3..2221', '1233234323321', '1233445443321', '.12233433221.', '.11222322211.', '...12...21...', '...1.....1...'],
  ace: ['..33.............33..', '.2343....232....3432.', '1233232.23432.2323321', '123333324454233333321', '.2234332345432334322.', '..12233233433233221..', '....1222343432221....', '......122232221......', '.......13...31.......', '.......12...21.......'],
};

function pixels(g, art, colors, x, y, size, shadow = true) {
  const left = Math.round(x - art[0].length * size / 2);
  const top = Math.round(y - art.length * size / 2);
  const paint = (row, column, ink) => {
    g.fillStyle = ink;
    g.fillRect(left + column * size, top + row * size, size + .03, size + .03);
  };
  if (shadow) {
    g.save();
    g.translate(size, 2 * size);
    for (let row = 0; row < art.length; row++) {
      for (let col = 0; col < art[row].length; col++) if (art[row][col] !== '.') paint(row, col, '#090e1b80');
    }
    g.restore();
  }
  for (let row = 0; row < art.length; row++) {
    for (let col = 0; col < art[row].length; col++) {
      if (art[row][col] !== '.') paint(row, col, colors[Number(art[row][col]) - 1]);
    }
  }
}

export class FlightRenderer {
  particles = [];
  labels = [];
  rings = [];
  shake = 0;
  sign = 0;
  width = 0;
  height = 0;

  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const g = this.g;
    this.fallback = g.createLinearGradient(0, 0, 0, H);
    for (const [stop, color] of [[0, '#142337'], [.45, '#4a6374'], [.68, '#db9764'], [.82, '#585364'], [1, '#172133']]) {
      this.fallback.addColorStop(stop, color);
    }
    this.veil = g.createLinearGradient(0, 0, 0, H);
    for (const [stop, color] of [[0, '#101d34bf'], [.22, '#1b314c58'], [.51, '#20293817'], [.77, '#18223821'], [1, '#0a172bc9']]) {
      this.veil.addColorStop(stop, color);
    }
    this.vignette = g.createRadialGradient(180, 290, 120, 180, 300, 365);
    this.vignette.addColorStop(0, '#08142300');
    this.vignette.addColorStop(1, '#081423a0');
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (this.width === width && this.height === height) return;
    this.canvas.width = this.width = width;
    this.canvas.height = this.height = height;
  }

  reset() {
    this.particles = [];
    this.labels = [];
    this.rings = [];
    this.shake = 0;
    this.sign = 0;
  }

  effects(events) {
    for (const event of events) {
      const { x, y, type } = event;
      if (type === 'stage') {
        this.reset();
        this.sign = 1.8;
        continue;
      }
      const color = type === 'pickup' ? PALETTE.mint : type === 'hit' ? PALETTE.coral : PALETTE.gold;
      const large = type === 'hit' || event.kind === 'ace';
      const count = type === 'spark' ? 3 : type === 'burst' ? (large ? 38 : 16) : type === 'hit' ? 26 : type === 'pickup' ? 18 : 0;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * tau;
        const v = 22 + Math.random() * (large ? 185 : 106);
        const life = .2 + Math.random() * .5;
        this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life,
          size: 1 + Math.random() * (large ? 5 : 3), color: i % 3 ? color : PALETTE.cream });
      }
      if (count > 3) this.rings.push({ x, y, life: .36, color, radius: large ? 55 : 32 });
      if (event.points) this.labels.push({ x, y: y - 13, life: .95, color, text: '+' + event.points });
      if (type === 'pickup' || (event.combo >= 3 && event.combo % 3 === 0)) {
        const text = type === 'pickup' ? (event.full ? 'MAX FIRE' : 'FIRE UP') : event.combo + ' HIT COMBO';
        this.labels.push({ x, y: y + 2, life: 1.15, color: PALETTE.mint, text });
      }
      if (type === 'hit' || event.kind === 'ace') this.shake = this.reducedMotion ? 0 : .26;
    }
  }

  advance(dt) {
    this.sign = Math.max(0, this.sign - dt);
    this.shake = Math.max(0, this.shake - dt);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 38 * dt;
    }
    for (const r of this.rings) r.life -= dt;
    for (const l of this.labels) {
      l.life -= dt;
      l.y -= 24 * dt;
    }
    this.particles = this.particles.filter(p => p.life > 0).slice(-380);
    this.labels = this.labels.filter(l => l.life > 0).slice(-24);
    this.rings = this.rings.filter(r => r.life > 0);
  }

  sky(stage, t, flight) {
    const g = this.g;
    g.fillStyle = this.fallback;
    g.fillRect(0, 0, W, H);
    const bg = this.background;
    if (bg.naturalWidth) {
      const scale = Math.max(W / bg.naturalWidth, H / bg.naturalHeight) * 1.045;
      const w = bg.naturalWidth * scale;
      const h = bg.naturalHeight * scale;
      g.drawImage(bg, (W - w) / 2 + Math.sin(t * .19) * 21, (H - h) / 2 + Math.sin(t * .32) * 8, w, h);
    }
    g.fillStyle = this.veil;
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'screen';
    g.globalAlpha = .13;
    g.fillStyle = stage.sky;
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.fillStyle = this.vignette;
    g.fillRect(0, 0, W, H);

    const flow = flight ? 72 : 19;
    for (let i = 0; i < 42; i++) {
      const x = (i * 79.37 + 13) % W;
      const y = (i * 47.7 + t * (flow + i % 12)) % H;
      g.fillStyle = i % 6 === 0 ? '#b4f3e366' : '#fff6dc3d';
      g.fillRect(Math.round(x), Math.round(y), i % 5 === 0 ? 2 : 1, i % 6 === 0 ? flight ? 16 : 6 : 1);
    }
    g.fillStyle = '#07132621';
    for (let y = 1; y < H; y += 4) g.fillRect(0, y, W, 1);
  }

  fighter(x, y, size, bank, t) {
    const g = this.g;
    g.save();
    g.translate(x, y);
    g.transform(1, bank * .13, -bank * .07, 1, 0, 0);
    for (const wing of [-1, 1]) {
      const exhaust = 3 + Math.floor((Math.sin(t * 39 + wing) + 1.2) * 2.8);
      const xx = Math.round(wing * 2.6 * size);
      const yy = Math.round(7.2 * size);
      const gradient = g.createLinearGradient(0, yy, 0, yy + (exhaust + 2) * size);
      gradient.addColorStop(0, '#fff1ac');
      gradient.addColorStop(.35, '#ffb561');
      gradient.addColorStop(1, '#ff786600');
      g.fillStyle = gradient;
      g.fillRect(xx - size, yy - size, 2 * size, (exhaust + 2) * size);
      g.fillStyle = '#fff4c0c2';
      g.fillRect(xx, yy, size, exhaust * .6 * size);
    }
    pixels(g, pilotArt, [...playerColors, '#432f67', '#fdb169'], 0, 0, size);
    g.restore();
  }

  enemy(e, t) {
    const g = this.g;
    const { colors } = ENEMIES[e.kind];
    const size = e.kind === 'ace' ? 3.05 : e.kind === 'tank' ? 2.65 : 2.05;
    if (e.kind === 'ace') {
      g.fillStyle = '#251b2d';
      g.fillRect(e.x - 29, e.y - 24, 58, 3);
      g.fillStyle = PALETTE.coral;
      g.fillRect(e.x - 29, e.y - 24, 58 * e.hp / ENEMIES.ace.hull, 3);
    }
    g.fillStyle = Math.sin(t * 44 + e.y) > 0 ? '#ff9e6ba8' : '#ffca6ad9';
    for (const side of [-1, 1]) g.fillRect(e.x + side * size * 2 - size / 2, e.y - size * 5, size, size * 2.1);
    const ink = e.flash > 0 ? ['#b56f88', '#ffe2b3', '#fff3d9', '#fffdf2'] : colors;
    pixels(g, shipArt[e.kind], [...ink, '#252944'], e.x, e.y, size);
  }

  title(t, stage) {
    const g = this.g;
    const cx = W / 2;
    const cy = 126;
    const glow = g.createRadialGradient(cx, cy, 5, cx, cy, 110);
    glow.addColorStop(0, stage.sky + 'a2');
    glow.addColorStop(.56, stage.sky + '36');
    glow.addColorStop(1, stage.sky + '00');
    g.fillStyle = glow;
    g.fillRect(cx - 110, cy - 110, 220, 220);
    g.strokeStyle = '#fde3a779';
    g.lineWidth = 1;
    for (const [radius, start, length] of [[66, .1, .74], [66, 1.14, .75], [77, .78, .36], [77, 1.73, .36]]) {
      g.beginPath();
      g.arc(cx, cy, radius, Math.PI * start, Math.PI * (start + length));
      g.stroke();
    }
    g.strokeStyle = '#fce0a147';
    g.setLineDash([2, 5]);
    g.beginPath();
    g.arc(cx, cy, 58, 0, tau);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#fbdb9b9c';
    for (const side of [-1, 1]) {
      g.fillRect(cx + side * 88 - 5, cy, 10, 1);
      g.fillRect(cx + side * 88, cy - 5, 1, 10);
      g.fillRect(cx + side * 103, cy + 25, 3, 3);
      g.globalAlpha = .62;
      pixels(g, pilotArt, ['#29394c', '#557481', '#9eb6a4', '#fff0c9', '#3f5264', '#ecab76'], cx + side * 93, cy + 34 + Math.sin(t * 1.7 + side) * 3, 1.4);
      g.globalAlpha = 1;
    }
    g.save();
    g.translate(cx, cy + Math.sin(t * 2.3) * 4);
    g.rotate(-.105);
    this.fighter(0, 0, 5, Math.sin(t * 1.7) * .46, t);
    g.restore();
  }

  flight(game, t) {
    const g = this.g;
    for (const s of game.shots) {
      g.fillStyle = '#68ffdf45';
      g.fillRect(Math.round(s.x) - 3, s.y - 5, 6, 15);
      g.fillStyle = s.power >= 3 ? '#fff1ae' : '#c4fff4';
      g.fillRect(Math.round(s.x) - 1, s.y - 5, 2, 12);
      g.fillStyle = PALETTE.mint;
      g.fillRect(Math.round(s.x) - 1, s.y + 6, 2, 5);
    }
    for (const e of game.enemies) this.enemy(e, t);
    for (const s of game.threats) {
      const r = s.heavy ? 5 : 4;
      g.fillStyle = '#7f273ec7';
      g.fillRect(s.x - r - 1, s.y - r - 1, (r + 1) * 2, (r + 1) * 2);
      g.fillStyle = PALETTE.coral;
      g.fillRect(s.x - r, s.y - r + 1, r * 2, r * 2 - 2);
      g.fillStyle = '#fff1a8';
      g.fillRect(s.x - 1, s.y - 2, 3, 4);
    }
    for (const s of game.stars) {
      g.save();
      g.translate(Math.round(s.x), Math.round(s.y));
      const size = 1 + Math.sin(t * 10 + s.age) * .12;
      g.scale(size, size);
      g.fillStyle = '#ffd97833';
      g.fillRect(-10, -10, 20, 20);
      pixels(g, ['...3...', '...3...', '.23332.', '3344433', '..333..', '.32.23.'], ['#785029', '#ce883a', '#ffd372', '#fffbd1'], 0, 0, 2.55);
      g.restore();
    }
    const p = game.player;
    if (p.hull > 0) {
      g.globalAlpha = p.shield > 0 && Math.floor(p.shield * 12) % 2 ? .43 : 1;
      this.fighter(p.x, p.y, 2.25, p.bank, t);
      g.globalAlpha = 1;
      if (p.shield > 0) {
        g.strokeStyle = '#77ffe5a8';
        g.setLineDash([4, 3]);
        g.beginPath();
        g.arc(p.x, p.y, 26, t * 2, t * 2 + tau);
        g.stroke();
        g.setLineDash([]);
      }
    }
    for (const r of this.rings) {
      g.globalAlpha = r.life / .36 * .75;
      g.strokeStyle = r.color;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(r.x, r.y, 4 + (1 - r.life / .36) * r.radius, 0, tau);
      g.stroke();
    }
    for (const p of this.particles) {
      g.globalAlpha = p.life / p.max;
      g.fillStyle = p.color;
      g.fillRect(Math.round(p.x), Math.round(p.y), Math.ceil(p.size), Math.ceil(p.size));
    }
    g.textAlign = 'center';
    g.font = 'bold 12px ui-monospace, monospace';
    for (const label of this.labels) {
      g.globalAlpha = Math.min(1, label.life * 3);
      g.lineWidth = 3;
      g.strokeStyle = '#151a2d';
      g.fillStyle = label.color;
      const x = Math.max(44, Math.min(W - 44, label.x));
      g.strokeText(label.text, x, label.y);
      g.fillText(label.text, x, label.y);
    }
    g.globalAlpha = 1;
  }

  draw(game, time) {
    const g = this.g;
    const t = this.reducedMotion && game.phase === 'title' ? 0 : time;
    g.setTransform(this.width / W, 0, 0, this.height / H, 0, 0);
    this.sky(game.stage, t, game.phase !== 'title');
    if (game.phase === 'title') {
      this.title(t, game.stage);
      return;
    }
    g.save();
    if (this.shake) g.translate(Math.sin(t * 137) * this.shake * 21, Math.cos(t * 107) * this.shake * 14);
    this.flight(game, t);
    g.restore();
    if (this.sign > 0 && game.phase === 'playing') {
      g.globalAlpha = Math.min(1, this.sign * 2);
      g.fillStyle = '#14233bbb';
      g.fillRect(65, 210, 230, 62);
      g.fillStyle = PALETTE.mint;
      g.textAlign = 'center';
      g.font = 'bold 10px ui-monospace, monospace';
      g.fillText(game.mode === 'endless' ? 'ENDLESS / LAP ' + (game.lap + 1) : 'STAGE ' + (game.index + 1) + ' / ' + STAGES.length, W / 2, 231);
      g.font = '800 22px system-ui, sans-serif';
      g.fillStyle = PALETTE.cream;
      g.fillText(game.stage.name, W / 2, 255);
      g.globalAlpha = 1;
    }
  }
}
