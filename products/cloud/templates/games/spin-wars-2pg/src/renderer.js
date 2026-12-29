import { PLAYERS, RULES, VIEW } from './config.js';

const TAU = Math.PI * 2;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.time = 0;
    this.reset();
  }

  reset() {
    this.particles = [];
    this.popups = [];
    this.waves = [];
    this.shake = 0;
    this.flash = 0;
  }

  resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  event(event) {
    const colors = PLAYERS[event.player];
    if (!colors) {
      if (event.type === 'count' && event.value === 0) this.flash = 0.68;
      return;
    }
    const { x, z, vx, vz, label, type } = event;
    const large = type === 'hit' || type === 'finish' || type === 'ringout';
    this.shake = Math.max(this.shake, large ? 3 + (event.force || 0) / 80 : 1);
    if (label) this.popups.push({ x, z, label, color: colors.light, life: 0.85 });
    if (type !== 'dash') this.waves.push({ x, z, color: colors.main, life: 0.37, large });
    const count = type === 'finish' ? 44 : large ? 25 : 12;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 30 + Math.random() * (large ? 185 : 92);
      const life = 0.18 + Math.random() * 0.36;
      this.particles.push({
        x, z, vx: Math.cos(angle) * speed - (vx || 0) * 0.25,
        vz: Math.sin(angle) * speed - (vz || 0) * 0.25,
        life, max: life, size: 1 + Math.random() * 2.4, color: i % 3 ? colors.main : colors.light,
      });
    }
    if (this.particles.length > 280) this.particles.splice(0, this.particles.length - 280);
    if (this.waves.length > 16) this.waves.shift();
  }

  paint(game, dt) {
    const ctx = this.ctx;
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt);
    this.shake *= Math.exp(-dt * 17);
    ctx.setTransform(this.canvas.width / VIEW.width, 0, 0, this.canvas.height / VIEW.height, 0, 0);
    this.backdrop();
    ctx.save();
    ctx.translate(VIEW.x, VIEW.y);
    if (!REDUCED && this.shake > 0.1) {
      ctx.translate(Math.sin(this.time * 122) * this.shake, Math.cos(this.time * 94) * this.shake * 0.7);
    }
    this.arena(game);
    if (game.phase === 'title') {
      game.players.forEach((player, index) => {
        const orbit = this.time * 0.62 + index * Math.PI;
        this.spinner({
          ...player, x: Math.cos(orbit) * 79, z: Math.sin(orbit) * 66,
          angle: this.time * (index ? -6 : 7), burst: 0,
        });
      });
    } else {
      game.players.forEach((player) => this.spinner(player));
    }
    this.effects(dt);
    ctx.restore();
    if (game.phase === 'playing' && (game.launch > 0 || this.flash > 0)) {
      const count = Math.max(1, Math.ceil(game.launch - 1e-9));
      this.count(game.launch > 0 ? String(count) : 'SPIN!', game.level.accent);
    }
  }

  backdrop() {
    const { ctx, background } = this;
    const { width, height } = VIEW;
    const base = ctx.createLinearGradient(0, 0, width * 0.7, height);
    base.addColorStop(0, '#0b1727');
    base.addColorStop(0.58, '#404759');
    base.addColorStop(1, '#142739');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    }
    const tint = ctx.createLinearGradient(0, 0, 0, height);
    tint.addColorStop(0, '#080f1c94');
    tint.addColorStop(0.44, '#10223550');
    tint.addColorStop(0.68, '#20203335');
    tint.addColorStop(1, '#080f1cf5');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, width, height);
    const falloff = ctx.createRadialGradient(VIEW.x, VIEW.y, 120, VIEW.x, VIEW.y, 375);
    falloff.addColorStop(0, '#06121c00');
    falloff.addColorStop(1, '#060d19ba');
    ctx.fillStyle = falloff;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 20; i += 1) {
      const x = (i * 101.3 + this.time * (2 + i % 4)) % width;
      const y = 146 + i * 83.7 % 395;
      ctx.globalAlpha = 0.18 + (1 + Math.sin(this.time * 1.4 + i)) * 0.14;
      ctx.fillStyle = i % 3 ? '#a7e9ff' : '#ffd3a4';
      ctx.fillRect(x, y, i % 4 ? 1 : 2, 1);
    }
    ctx.globalAlpha = 1;
  }

  circle(x, z, radius, fill, stroke, width = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, z, radius, 0, TAU);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }

  arc(radius, start, end, color, width) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(0, 0, radius, start, end);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  arena(game) {
    const ctx = this.ctx;
    const r = game.radius;
    const { accent } = game.level;
    ctx.save();
    ctx.shadowColor = '#010611db';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 15;
    this.circle(0, 6, r + 12, '#080f19');
    ctx.restore();
    const rim = ctx.createLinearGradient(0, -r, 0, r);
    rim.addColorStop(0, '#617582');
    rim.addColorStop(0.21, '#243b50');
    rim.addColorStop(0.72, '#0c1725');
    rim.addColorStop(1, '#465769');
    this.circle(0, 0, r + 12, rim, '#77939e84');
    this.circle(0, 0, r + 7, '#101b2b', '#040917', 2);
    const floor = ctx.createRadialGradient(-r * 0.31, -r * 0.44, 5, 0, 0, r);
    floor.addColorStop(0, '#344e60');
    floor.addColorStop(0.55, '#203447');
    floor.addColorStop(1, '#101c2e');
    this.circle(0, 0, r, floor, accent + 'b0', 1.4);
    ctx.save();
    ctx.clip();
    for (let i = -r; i <= r; i += 14) {
      ctx.beginPath();
      ctx.moveTo(-r, i);
      ctx.lineTo(r, i);
      ctx.moveTo(i, -r);
      ctx.lineTo(i, r);
      ctx.strokeStyle = '#b9e8ff0c';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    const rotation = this.time * (game.level.swirl ? game.level.swirl / 315 : 0.18);
    for (let i = 0; i < 12; i += 1) {
      const a = i * TAU / 12 + rotation;
      this.arc(r - 14, a, a + 0.17, accent + '58', 2);
      this.arc(r * 0.75, a - 0.04, a + 0.045, '#b9e8ff42', 1);
    }
    this.circle(0, 0, r * 0.75, null, '#b9e8ff23');
    this.circle(0, 0, r * 0.46, null, '#b9e8ff29');
    this.circle(0, 0, 29, null, '#b9e8ff22');
    this.circle(0, 0, 20, null, '#b9e8ff56');
    ctx.save();
    ctx.rotate(rotation);
    ctx.fillStyle = accent + '71';
    ctx.fillRect(-12, -0.5, 24, 1);
    ctx.fillRect(-0.5, -12, 1, 24);
    ctx.restore();
    ctx.restore();
    for (let i = 0; i < 8; i += 1) {
      const a = i * TAU / 8 + TAU / 16;
      this.arc(r + 4, a - 0.11, a + 0.11, i < 4 ? '#74edff' : '#ffad77', 2);
    }
    this.arc(r + 10, 3.8, 5.37, '#d8f3ff85', 1.3);
    this.arc(r + 10, 0.67, 2.46, '#93aab960', 1.3);

    for (const [x, z, radius] of game.level.bumpers) {
      this.circle(x, z + 3, radius + 2, '#0a1424');
      const steel = ctx.createLinearGradient(x, z - radius, x, z + radius);
      steel.addColorStop(0, '#b2c1cb');
      steel.addColorStop(0.35, '#5c7084');
      steel.addColorStop(1, '#273b4b');
      this.circle(x, z, radius, steel, '#a2bfd0');
      this.circle(x, z, radius * 0.61, '#162939', accent + '96');
      this.circle(x, z, 3, accent);
    }
    if (game.level.charge && (game.charge === 0 || game.phase === 'title')) {
      ctx.save();
      ctx.rotate(this.time * 1.8);
      ctx.shadowColor = '#a4ffe7';
      ctx.shadowBlur = 13;
      ctx.strokeStyle = '#baffeb';
      ctx.fillStyle = '#60f3c9';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-10, -10, 20, 20);
      ctx.fillRect(-4, -4, 8, 8);
      ctx.restore();
    }
  }

  spinner(player) {
    const ctx = this.ctx;
    const colors = PLAYERS[player.index];
    const { x, z } = player;
    const r = RULES.radius;
    const speed = Math.hypot(player.vx, player.vz);
    ctx.save();
    ctx.translate(x, z);
    if (speed > 65) {
      ctx.save();
      ctx.rotate(Math.atan2(player.vz, player.vx));
      const length = Math.min(56, speed * 0.15);
      const tail = ctx.createLinearGradient(-length, 0, 0, 0);
      tail.addColorStop(0, colors.main + '00');
      tail.addColorStop(1, colors.main + 'b0');
      ctx.fillStyle = tail;
      ctx.beginPath();
      ctx.moveTo(1, -r * 0.64);
      ctx.lineTo(-length, 0);
      ctx.lineTo(1, r * 0.64);
      ctx.fill();
      ctx.restore();
    }
    ctx.save();
    ctx.shadowColor = '#010715e5';
    ctx.shadowBlur = 11;
    ctx.shadowOffsetY = 6;
    this.circle(0, 2, r + 2, colors.dark);
    ctx.restore();
    const shell = ctx.createRadialGradient(-7, -9, 1, 0, 0, r + 1);
    shell.addColorStop(0, colors.light);
    shell.addColorStop(0.43, colors.main);
    shell.addColorStop(0.84, colors.shade);
    shell.addColorStop(1, colors.dark);
    this.circle(0, 0, r, shell, colors.main, 1.2);
    ctx.save();
    ctx.rotate(player.angle * (player.index ? -1 : 1));
    for (let i = 0; i < 3; i += 1) {
      ctx.rotate(TAU / 3);
      ctx.beginPath();
      ctx.moveTo(3, -5);
      ctx.quadraticCurveTo(11, -13, 16, -2);
      ctx.quadraticCurveTo(17, 5, 10, 9);
      ctx.quadraticCurveTo(13, 2, 3, -5);
      ctx.fillStyle = colors.dark;
      ctx.fill();
      this.arc(r - 2, -0.7, -0.15, colors.light, 1.6);
    }
    ctx.restore();
    const core = ctx.createLinearGradient(0, -8, 0, 8);
    core.addColorStop(0, colors.light);
    core.addColorStop(0.53, colors.main);
    core.addColorStop(1, colors.shade);
    this.circle(0, 0, 8.5, colors.dark);
    this.circle(0, 0, 6, core, colors.light, 0.8);
    this.arc(r, 3.72, 4.95, '#ffffffb0', 1.5);
    if (player.burst > 0) this.circle(0, 0, r + 5, null, colors.main + 'b0', 1.8);
    if (player.edge > 0.26) this.arc(r + 5, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, player.edge / 0.68), '#ffd495', 2);
    ctx.restore();
  }

  effects(dt) {
    const ctx = this.ctx;
    for (const wave of this.waves) {
      wave.life -= dt;
      const progress = 1 - wave.life / 0.37;
      ctx.globalAlpha = Math.max(0, 1 - progress) * 0.76;
      this.circle(wave.x, wave.z, 6 + progress * (wave.large ? 53 : 25), null, wave.color, 2 - progress);
    }
    ctx.lineCap = 'round';
    for (const particle of this.particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.x += particle.vx * dt;
      particle.z += particle.vz * dt;
      ctx.globalAlpha = Math.min(1, particle.life / particle.max);
      ctx.beginPath();
      ctx.moveTo(particle.x, particle.z);
      ctx.lineTo(particle.x - particle.vx * 0.026, particle.z - particle.vz * 0.026);
      ctx.strokeStyle = particle.color;
      ctx.lineWidth = particle.size;
      ctx.stroke();
    }
    for (const popup of this.popups) {
      popup.life -= dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, popup.life * 2.5));
      ctx.textAlign = 'center';
      ctx.font = '850 13px system-ui';
      const y = popup.z - 19 - (0.85 - popup.life) * 39;
      ctx.strokeStyle = '#101724';
      ctx.lineWidth = 3;
      ctx.strokeText(popup.label, popup.x, y);
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.label, popup.x, y);
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter((particle) => particle.life > 0);
    this.popups = this.popups.filter((popup) => popup.life > 0);
    this.waves = this.waves.filter((wave) => wave.life > 0);
  }

  count(label, accent) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(VIEW.x, VIEW.y);
    this.circle(0, 0, label.length > 1 ? 48 : 35, '#0a172aea', accent, 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${label.length > 1 ? 25 : 39}px system-ui`;
    ctx.fillStyle = '#f4fcff';
    ctx.fillText(label, 0, 1);
    ctx.restore();
  }
}
