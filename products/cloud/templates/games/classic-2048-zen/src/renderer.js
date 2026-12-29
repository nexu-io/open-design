import { CELL_COUNT, SLIDE_TIME, TILE_PALETTES } from './config.js';

const clamp = value => Math.max(0, Math.min(1, value));
const easeOut = value => 1 - (1 - value) ** 3;

export class Renderer {
  constructor(canvas, board) {
    this.canvas = canvas;
    this.board = board;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.art = new Image();
    this.art.onload = () => this.paintBackdrop();
    this.art.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.motes = Array.from({ length: 23 }, (_, index) => ({
      x: ((index * 73 + 13) % 101) / 101,
      y: ((index * 31 + 19) % 97) / 97,
      r: 0.9 + (index % 4) * 0.6,
    }));
    this.clear();
    this.resize();
  }

  clear() {
    this.round = null;
    this.flash = null;
    this.particles = [];
    this.labels = [];
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = this.backdrop.width = Math.round(this.width * this.dpr);
    this.canvas.height = this.backdrop.height = Math.round(this.height * this.dpr);
    this.paintBackdrop();
    this.measure();
  }

  measure() {
    const rect = this.board.getBoundingClientRect();
    this.x = rect.left;
    this.y = rect.top;
    this.size = rect.width;
    this.rim = this.size * 0.033;
    this.gap = this.size * 0.022;
    this.cell = (this.size - 2 * this.rim - (CELL_COUNT - 1) * this.gap) / CELL_COUNT;
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    const { width, height } = this.backdrop;
    if (!width || !height) return;
    const sky = ctx.createLinearGradient(0, 0, width * 0.3, height);
    sky.addColorStop(0, '#d8e7dd');
    sky.addColorStop(0.58, '#f7eed1');
    sky.addColorStop(1, '#849f75');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    if (this.art.naturalWidth) {
      const scale = Math.max(width / this.art.naturalWidth, height / this.art.naturalHeight);
      const w = this.art.naturalWidth * scale;
      const h = this.art.naturalHeight * scale;
      ctx.drawImage(this.art, (width - w) / 2, (height - h) * 0.84, w, h);
    }
    const wash = ctx.createLinearGradient(0, 0, 0, height);
    wash.addColorStop(0, '#eff3e2a6');
    wash.addColorStop(0.44, '#f6f4dd3d');
    wash.addColorStop(1, '#24534532');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, width, height);
  }

  get sliding() {
    return Boolean(this.round);
  }

  begin(turn, combo) {
    this.land();
    this.round = { turn, combo, age: 0 };
    if (this.motion.matches) this.land();
  }

  land() {
    if (!this.round) return;
    const { turn, combo } = this.round;
    this.round = null;
    if (this.motion.matches) return;
    this.flash = { merges: turn.merges, spawned: turn.spawned, age: 0 };
    for (const tile of turn.merges) {
      this.labels.push({ index: tile.index, text: '+' + tile.value, age: 0, combo: false });
      const count = tile.value >= 128 ? 15 : 9;
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
        const speed = 36 + Math.random() * 94;
        this.particles.push({
          index: tile.index, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
          age: 0, life: 0.22 + Math.random() * 0.24, radius: 1 + Math.random() * 2.4,
          color: this.palette(tile.value)[i % 2],
        });
      }
    }
    if (turn.merges.length > 1 || (turn.merges.length && combo > 1)) {
      const text = turn.merges.length > 1 ? turn.merges.length + ' merges' : combo + '× streak';
      this.labels.push({ index: turn.merges[0].index, text, age: 0, combo: true });
    }
  }

  advance(dt) {
    this.time += dt;
    if (this.flash) {
      this.flash.age += dt;
      if (this.flash.age >= 0.30) this.flash = null;
    }
    for (const particle of this.particles) particle.age += dt;
    this.particles = this.particles.filter(particle => particle.age < particle.life);
    for (const label of this.labels) label.age += dt;
    this.labels = this.labels.filter(label => label.age < 0.75);
    if (this.round) {
      this.round.age += dt;
      if (this.round.age >= SLIDE_TIME) this.land();
    }
  }

  box(x, y, w, h, radius, color) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  }

  gradient(y, depth, stops) {
    const gradient = this.ctx.createLinearGradient(0, y, 0, y + depth);
    stops.forEach(([position, color]) => gradient.addColorStop(position, color));
    return gradient;
  }

  position(index) {
    return [
      this.rim + (index % CELL_COUNT) * (this.cell + this.gap),
      this.rim + Math.floor(index / CELL_COUNT) * (this.cell + this.gap),
    ];
  }

  palette(value) {
    return TILE_PALETTES[Math.min(Math.log2(value) - 1, TILE_PALETTES.length - 1)];
  }

  tile(value, x, y, scale = 1, alpha = 1) {
    const ctx = this.ctx;
    const cell = this.cell;
    const radius = cell * 0.16;
    const [light, face, edge, ink] = this.palette(value);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x + cell / 2, y + cell / 2);
    ctx.scale(scale, scale);
    ctx.translate(-cell / 2, -cell / 2);
    ctx.shadowColor = '#112f28a0';
    ctx.shadowBlur = cell * 0.1;
    ctx.shadowOffsetY = cell * 0.065;
    this.box(0, 1, cell, cell, radius, edge);
    ctx.shadowColor = 'transparent';
    this.box(0, 0, cell, cell * 0.94, radius, this.gradient(0, cell, [[0, light], [0.64, face], [1, face]]));
    this.box(2, 1.5, cell - 4, cell * 0.47, radius * 0.86, this.gradient(0, cell * 0.49, [[0, '#ffffff99'], [0.32, '#ffffff29'], [1, '#ffffff00']]));
    const label = String(value);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 ' + Math.floor(cell * (label.length > 3 ? 0.35 : 0.47)) + 'px system-ui';
    ctx.fillText(label, cell / 2, cell * 0.485, cell * 0.87);
    ctx.restore();
  }

  drawMotes() {
    if (this.motion.matches) return;
    const ctx = this.ctx;
    ctx.fillStyle = '#fffee4';
    this.motes.forEach((mote, index) => {
      const wave = this.time * 0.33 + index;
      const x = mote.x * this.width + Math.sin(wave) * 16;
      const y = mote.y * this.height + Math.cos(wave * 0.8) * 22;
      ctx.globalAlpha = 0.33 + Math.sin(wave) * 0.24;
      ctx.beginPath();
      ctx.arc(x, y, mote.r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  draw(game) {
    if (!this.width || !this.height) return;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, this.width, this.height);
    this.drawMotes();
    if (this.cell < 10) return;
    const bump = this.flash?.merges.some(tile => tile.value >= 128) ?
      Math.sin(this.flash.age * 109) * 4 * (1 - clamp(this.flash.age * 7)) : 0;
    ctx.save();
    ctx.translate(this.x + bump, this.y);
    ctx.shadowColor = '#163b3266';
    ctx.shadowBlur = this.size * 0.085;
    ctx.shadowOffsetY = this.size * 0.035;
    this.box(0, 0, this.size, this.size, this.size * 0.066, '#214337');
    ctx.shadowColor = 'transparent';
    this.box(0, 0, this.size, this.size - 4, this.size * 0.066,
      this.gradient(0, this.size, [[0, '#759382'], [0.13, '#527764'], [1, '#2e5145']]));
    this.box(2, 2, this.size - 4, this.size - 7, this.size * 0.06,
      this.gradient(0, this.size, [[0, '#436557'], [1, '#284c40']]));
    const slot = this.gradient(this.rim, this.cell, [[0, '#0c2e286a'], [1, '#18382a30']]);
    for (let index = 0; index < game.board.length; index++) {
      const [x, y] = this.position(index);
      this.box(x, y + 1, this.cell, this.cell, this.cell * 0.16, '#a7cdb345');
      this.box(x, y, this.cell, this.cell, this.cell * 0.16, slot);
    }
    if (this.round) {
      const t = easeOut(clamp(this.round.age / SLIDE_TIME));
      for (const tile of this.round.turn.travel) {
        const [x, y] = this.position(tile.from);
        const [targetX, targetY] = this.position(tile.to);
        this.tile(tile.value, x + (targetX - x) * t, y + (targetY - y) * t);
      }
    } else {
      game.board.forEach((value, index) => {
        if (!value) return;
        const [x, y] = this.position(index);
        const age = this.flash?.age ?? 0;
        const spawned = index === this.flash?.spawned;
        const merged = this.flash?.merges.some(tile => tile.index === index);
        const appear = easeOut(clamp(age / 0.16));
        const idle = game.phase === 'ready' && !this.motion.matches ?
          1 + Math.sin(this.time * 1.7 + index * 0.7) * 0.025 : 1;
        const scale = spawned ? 0.5 + 0.5 * appear :
          merged ? 1 + 0.11 * Math.sin(Math.PI * clamp(age / 0.24)) : idle;
        this.tile(value, x, y, scale, spawned ? appear : 1);
      });
    }
    this.drawEffects();
    ctx.restore();
  }

  drawEffects() {
    const ctx = this.ctx;
    for (const particle of this.particles) {
      const [x, y] = this.position(particle.index);
      ctx.globalAlpha = 1 - particle.age / particle.life;
      this.box(x + this.cell / 2 + particle.dx * particle.age,
        y + this.cell / 2 + particle.dy * particle.age + 90 * particle.age ** 2,
        particle.radius * 2, particle.radius * 2, particle.radius, particle.color);
    }
    for (const label of this.labels) {
      const [x, y] = this.position(label.index);
      const offset = label.combo ? 22 : 0;
      const tx = x + this.cell / 2;
      const ty = y + this.cell * 0.38 - label.age * 44 - offset;
      ctx.globalAlpha = 1 - clamp((label.age - 0.34) / 0.41);
      ctx.font = (label.combo ? '750 12' : '850 17') + 'px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#1c4235';
      ctx.fillStyle = '#fff5cc';
      ctx.strokeText(label.text, tx, ty);
      ctx.fillText(label.text, tx, ty);
    }
    ctx.globalAlpha = 1;
  }
}
