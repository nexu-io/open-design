(() => {
  'use strict';
  const C = window.GolfConfig;
  const P = C.palette;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const oval = (ctx, x, y, rx, ry, color) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };
  const box = (ctx, x, y, w, h, radius) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
  };
  const fillBox = (ctx, x, y, w, h, radius, color) => {
    box(ctx, x, y, w, h, radius);
    ctx.fillStyle = color;
    ctx.fill();
  };
  const gradient = (ctx, x, y, x2, y2, colors) => {
    const paint = ctx.createLinearGradient(x, y, x2, y2);
    colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
    return paint;
  };
  const random = index => {
    const value = Math.sin(index * 127.1 + 31.7) * 43758.5453;
    return value - Math.floor(value);
  };

  class GolfRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.background = new Image();
      this.background.src = './assets/bg.jpg';
      this.surface = document.createElement('canvas');
      this.surface.width = 1248;
      this.surface.height = 780;
      this.surfaceLevel = null;
      this.reset();
    }

    reset() {
      this.particles = [];
      this.popups = [];
      this.trail = [];
      this.shake = 0;
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.width = rect.width;
      this.height = rect.height;
      this.ratio = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.max(1, Math.round(rect.width * this.ratio));
      this.canvas.height = Math.max(1, Math.round(rect.height * this.ratio));
    }

    layout(preview) {
      const w = this.width;
      const h = this.height;
      const tall = w < h;
      const boardWidth = tall ? w * 0.88 : w * (preview ? 0.635 : 0.78);
      const boardHeight = tall ? h * (preview ? 0.30 : 0.46) : h * (preview ? 0.64 : 0.65);
      const scale = Math.min(boardWidth / 916, boardHeight / 430);
      const centerX = tall ? w * 0.50 : w * (preview ? 0.644 : 0.50);
      const centerY = tall ? h * (preview ? 0.295 : 0.56) : h * (preview ? 0.53 : 0.56);
      this.view = { scale, x: centerX - 352 * scale, y: centerY - 193 * scale };
    }

    project(x, z) {
      const view = this.view;
      return { x: view.x + (x - z * 0.21) * view.scale, y: view.y + z * 0.84 * view.scale };
    }

    unproject(x, y) {
      const view = this.view;
      const z = (y - view.y) / (0.84 * view.scale);
      return { x: (x - view.x) / view.scale + z * 0.21, z };
    }

    scenery(ctx, preview, time) {
      const w = this.width;
      const h = this.height;
      ctx.fillStyle = gradient(ctx, 0, 0, w * 0.25, h, [P.sky, P.sea, '#637044', P.shade]);
      ctx.fillRect(0, 0, w, h);
      const img = this.background;
      if (img.naturalWidth) {
        const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
        const iw = img.naturalWidth * scale;
        const ih = img.naturalHeight * scale;
        ctx.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
      }
      ctx.fillStyle = gradient(ctx, 0, 0, 0, h, ['#09252072', '#0e3d3b44', '#193f2f99', '#08231cf5']);
      ctx.fillRect(0, 0, w, h);
      if (preview) {
        const tall = w < h;
        const mask = tall
          ? gradient(ctx, 0, h * 0.39, 0, h, ['#09282000', '#092820ef', '#091f18'])
          : gradient(ctx, 0, 0, w * 0.70, 0, ['#081f19', '#0b2a21f2', '#0d2d26a2', '#0e382200']);
        ctx.fillStyle = mask;
        ctx.fillRect(0, 0, w, h);
      }
      for (let i = 0; i < 19; i += 1) {
        const x = ((random(i + 21) * w + time * (8 + i % 3)) % w);
        const y = h * (0.15 + random(i + 72) * 0.78) + Math.sin(time + i * 1.7) * 8;
        ctx.globalAlpha = 0.23 + 0.14 * Math.sin(time * 2 + i);
        oval(ctx, x, y, i % 4 === 0 ? 2.3 : 1.2, 1.2, P.gold);
      }
      ctx.globalAlpha = 1;
    }

    buildSurface(level) {
      this.surfaceLevel = level;
      const ctx = this.surface.getContext('2d');
      ctx.setTransform(1.5, 0, 0, 1.5, 24, 24);
      ctx.clearRect(-16, -16, 832, 520);
      const w = C.width;
      const h = C.depth;
      const r = C.rail;
      fillBox(ctx, -4, 23, w + 8, h + 3, 27, P.soil);
      fillBox(ctx, -4, 12, w + 8, h + 5, 29, gradient(ctx, 0, 0, w * 0.55, h + 14, [P.soilLight, '#855737', '#573b2b']));
      for (let i = 0; i < 29; i += 1) {
        const x = 12 + i * 27;
        const y = 464 + random(i) * 12;
        oval(ctx, x, y, 2 + random(i + 78) * 5, 1.3, '#e4ad685c');
      }
      fillBox(ctx, -5, -5, w + 10, h + 10, 30, gradient(ctx, 0, 0, w * .56, h, [P.edge, P.fringe, '#254e2a']));
      fillBox(ctx, 0, 0, w, h, 26, gradient(ctx, 0, 0, w, h, [P.grassLight, P.grass, P.grassDark]));
      ctx.save();
      box(ctx, r, r, w - 2 * r, h - 2 * r, 9);
      ctx.clip();
      ctx.fillStyle = gradient(ctx, 0, 20, w * 0.12, h, [P.fairwayLight, '#79b447', P.fairwayDark]);
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#eaff9f17';
      for (let x = -48; x < w; x += 100) ctx.fillRect(x, 0, 49, h);
      for (let i = 0; i < 2450; i += 1) {
        ctx.fillStyle = i % 2 ? '#fff9bf24' : '#23442026';
        ctx.fillRect(random(i + 191) * w, random(i + 8534) * h, 0.8 + random(i + 86) * 2, 0.75);
      }
      ctx.restore();
      box(ctx, r, r, w - 2 * r, h - 2 * r, 9);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#315b29a0';
      ctx.stroke();
      box(ctx, r + 4, r + 4, w - 2 * r - 8, h - 2 * r - 8, 7);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#d9f5a56e';
      ctx.stroke();
      for (let i = 0; i < 175; i += 1) this.tuft(ctx, i);
      for (const patch of level.sand) this.hazard(ctx, patch, false);
      for (const patch of level.water) this.hazard(ctx, patch, true);
      for (const wall of level.walls) this.bumper(ctx, wall);

      const [tx, tz] = level.tee;
      oval(ctx, tx, tz + 4, 34, 20, '#213f244a');
      oval(ctx, tx, tz, 34, 20, '#c9e58b');
      oval(ctx, tx, tz, 31, 17, '#79ab52');
      oval(ctx, tx - 26, tz + 4, 4, 4, P.cream);
      oval(ctx, tx + 26, tz + 4, 4, 4, P.cream);
      const [px, pz] = level.pin;
      oval(ctx, px, pz, 43, 37, '#dfed9c47');
      oval(ctx, px, pz, 35, 30, '#c2e9834c');
      oval(ctx, px, pz, C.cupRadius + 2, C.cupRadius + 2, '#d0eb9f');
      oval(ctx, px, pz, C.cupRadius - 1, C.cupRadius - 1, '#193726');
      oval(ctx, px + 1, pz - 2, 11, 9, '#0c211a');
    }

    tuft(ctx, i) {
      const side = i % 4;
      const a = random(i + 721);
      const b = 4 + random(i + 970) * 19;
      const x = side === 0 ? b : side === 1 ? C.width - b : 14 + a * (C.width - 28);
      const y = side === 2 ? b : side === 3 ? C.depth - b : 14 + a * (C.depth - 28);
      ctx.strokeStyle = i % 3 ? '#e0ee94a0' : '#204d2e70';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x - 3, y - 3);
      ctx.lineTo(x, y + 2);
      ctx.lineTo(x + 3, y - 5 - a * 3);
      ctx.stroke();
      if (i % 8 === 0) {
        oval(ctx, x + 2, y - 4, 3.2, 2.4, i % 16 ? P.cream : P.coral);
        oval(ctx, x + 2, y - 4, 1.2, 1.1, P.gold);
      }
    }

    hazard(ctx, { x, y, rx, ry }, water) {
      oval(ctx, x, y + 3, rx + 4, ry + 4, '#31562977');
      oval(ctx, x, y, rx + 2, ry + 2, water ? '#b9d994' : '#e4b26b');
      oval(ctx, x, y, rx, ry, gradient(ctx, x - rx * 0.3, y - ry, x, y + ry,
        water ? [P.waterDark, '#379c88', P.waterLight] : [P.sandDark, P.sandLight, '#f6d687']));
      for (let i = 0; i < (water ? 11 : 44); i += 1) {
        const angle = random(i + 75) * Math.PI * 2;
        const ring = Math.sqrt(random(i + 347)) * 0.78;
        const dx = x + Math.cos(angle) * ring * rx;
        const dy = y + Math.sin(angle) * ring * ry;
        oval(ctx, dx, dy, water ? 3 + random(i) * 10 : 0.9 + random(i) * 2, water ? 0.9 : 0.8,
          water ? '#cafcec8b' : '#98613469');
      }
    }

    bumper(ctx, { x, y, w, h }) {
      fillBox(ctx, x - 3, y + 4, w + 10, h + 9, 5, '#23482568');
      fillBox(ctx, x, y, w, h + 7, 5, P.bumperDark);
      fillBox(ctx, x, y - 4, w, h, 4, gradient(ctx, x, y, x + w, y, ['#edca82', P.bumperLight, '#ad7741']));
      fillBox(ctx, x + 4, y + 1, 2, h - 10, 1, '#fff0b49e');
      for (let z = y + 17; z < y + h - 7; z += 25) {
        oval(ctx, x + w / 2, z, 2, 2, '#815433');
        oval(ctx, x + w / 2 - .5, z - .5, 0.75, 0.75, P.cream);
      }
    }

    effect(event, combo) {
      const { type, x, z, value } = event;
      const count = { putt: 11, bank: 10, splash: 28, cup: 39, win: 28 }[type] || 0;
      if (!reduced.matches) {
        for (let i = 0; i < count; i += 1) {
          const angle = Math.random() * Math.PI * 2;
          const velocity = 25 + Math.random() * 110;
          this.particles.push({
            x, z, vx: Math.cos(angle) * velocity, vz: Math.sin(angle) * velocity,
            size: 1.5 + Math.random() * 3, life: .32 + Math.random() * .72,
            color: type === 'splash' ? (i % 2 ? '#81eadf' : '#e0fff1') : [P.gold, P.cream, P.coral, P.edge][i % 4],
          });
        }
        if (type === 'bank' || type === 'splash' || type === 'cup') this.shake = type === 'bank' ? value * 4 : 5;
      }
      if (type === 'splash') this.popups.push({ x, z, text: 'WATER  +1 STROKE', life: 1.15 });
      if (type === 'cup') this.popups.push({ x, z, text: 'SUNK!', life: 1.1 });
      if (type === 'win') this.popups.push({ x, z, text: combo > 1 ? `+${value}  ·  ${combo}× STREAK` : `+${value}`, life: 1.55 });
    }

    draw(game, dt, time, aim) {
      if (!this.width || !this.height) return;
      const preview = game.phase === 'ready';
      this.layout(preview);
      const ctx = this.ctx;
      const view = this.view;
      ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
      this.scenery(ctx, preview, time);
      if (this.surfaceLevel !== game.level) this.buildSurface(game.level);
      const shake = this.shake;
      this.shake = Math.max(0, shake - dt * 24);
      ctx.save();
      ctx.translate(view.x + Math.sin(time * 97) * shake, view.y + Math.cos(time * 81) * shake);
      ctx.transform(view.scale, 0, -0.21 * view.scale, 0.84 * view.scale, 0, 0);
      ctx.save();
      ctx.shadowColor = '#051c15b9';
      ctx.shadowBlur = 28 * view.scale;
      ctx.shadowOffsetY = 22 * view.scale;
      fillBox(ctx, 0, 13, C.width, C.depth + 8, 29, '#123b25');
      ctx.restore();
      ctx.drawImage(this.surface, -16, -16, 832, 520);
      const ball = game.ball;
      if (!preview && !reduced.matches && game.moving && !game.resetTime && !game.sinkTime && game.phase === 'playing') {
        this.trail.push({ x: ball.x, z: ball.z, life: 0.24 });
        if (this.trail.length > 18) this.trail.shift();
      }
      this.trail = this.trail.filter(point => (point.life -= dt) > 0);
      for (const point of this.trail) {
        ctx.globalAlpha = point.life * 1.8;
        oval(ctx, point.x, point.z, 2 + point.life * 13, 2 + point.life * 10, P.cream);
      }
      ctx.globalAlpha = 1;
      if (preview) {
        const [x, z] = game.level.pin;
        this.guide(ctx, ball, x - ball.x, z - ball.z, 0.76, time, true);
      } else if (aim && game.readyForShot()) {
        this.guide(ctx, ball, aim.x, aim.z, aim.power, time, false);
      }

      if (preview || (game.readyForShot() && !aim)) {
        const pulse = (Math.sin(time * 3) + 1) / 2;
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = `rgba(255, 245, 181, ${0.46 - pulse * 0.27})`;
        ctx.beginPath();
        ctx.ellipse(ball.x, ball.z, 16 + pulse * 8, 14 + pulse * 7, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (game.phase !== 'win' && game.resetTime <= 0) this.ball(ctx, ball, game.sinkTime ? game.sinkTime / 0.33 : 1);
      this.flag(ctx, game.level.pin, time);
      for (const particle of this.particles) {
        particle.x += particle.vx * dt;
        particle.z += particle.vz * dt;
        particle.vz += 44 * dt;
        particle.life -= dt;
        ctx.globalAlpha = Math.min(1, Math.max(0, particle.life * 2.8));
        oval(ctx, particle.x, particle.z, particle.size, particle.size * 0.8, particle.color);
      }
      this.particles = this.particles.filter(particle => particle.life > 0);
      ctx.restore();

      this.popups = this.popups.filter(popup => (popup.life -= dt) > 0);
      for (const popup of this.popups) {
        const { x, y } = this.project(popup.x, popup.z);
        const center = Math.max(77, Math.min(this.width - 77, x));
        ctx.save();
        ctx.globalAlpha = Math.min(1, popup.life * 3);
        ctx.font = '900 13px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const width = ctx.measureText(popup.text).width + 22;
        const top = y - 46 - (1.55 - popup.life) * 16;
        fillBox(ctx, center - width / 2, top, width, 24, 8, '#102b24');
        ctx.fillStyle = P.gold;
        ctx.fillText(popup.text, center, top + 12);
        ctx.restore();
      }
    }

    guide(ctx, ball, x, z, power, time, preview) {
      const length = Math.hypot(x, z);
      if (length < 1) return;
      const distance = preview ? length * .87 : 49 + 205 * power;
      const spacing = preview ? 22 : 12;
      for (let d = 23; d < distance; d += spacing) {
        const px = ball.x + x / length * d;
        const pz = ball.z + z / length * d;
        if (px < C.rail || px > C.width - C.rail || pz < C.rail || pz > C.depth - C.rail) break;
        ctx.globalAlpha = preview ? .64 + Math.sin(d * .048 - time * 3) * .20 : .94 - d / distance * .54;
        oval(ctx, px, pz, preview ? 3.3 : 3.8, preview ? 3.3 : 3.8, P.cream);
      }
      ctx.globalAlpha = 1;
    }

    ball(ctx, ball, size) {
      const { x, z } = ball;
      const r = C.ballRadius * Math.max(0.05, size);
      oval(ctx, x + 3, z + 4, r + 2, r * .72, '#19331f88');
      const shine = ctx.createRadialGradient(x - r * .35, z - r * .46, .3, x, z, r * 1.25);
      shine.addColorStop(0, '#ffffff');
      shine.addColorStop(.55, '#f9f6dd');
      shine.addColorStop(1, '#8da49d');
      oval(ctx, x, z - 2, r, r * 1.13, shine);
      oval(ctx, x - r * .35, z - r * .65, r * .22, r * .13, '#ffffff');
      if (size > .6) {
        oval(ctx, x + 3, z - 3, 1, .7, '#a5b5a9');
        oval(ctx, x + 4, z, 1, .7, '#a5b5a9');
      }
    }

    flag(ctx, [x, z], time) {
      const lift = Math.sin(time * 3.8) * 5;
      ctx.strokeStyle = '#25483164';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x, z);
      ctx.lineTo(x + 49, z + 23);
      ctx.stroke();
      ctx.strokeStyle = P.cream;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(x, z);
      ctx.lineTo(x - 9, z - 65);
      ctx.stroke();
      ctx.fillStyle = gradient(ctx, x, z - 70, x + 56, z - 38, ['#fff7ae', '#ffce5f', '#f18449']);
      ctx.beginPath();
      ctx.moveTo(x - 8, z - 64);
      ctx.bezierCurveTo(x + 10, z - 73, x + 30, z - 55 + lift, x + 55, z - 61 + lift);
      ctx.bezierCurveTo(x + 37, z - 53 + lift, x + 17, z - 36, x - 5, z - 39);
      ctx.closePath();
      ctx.fill();
      oval(ctx, x - 9, z - 66, 3, 3, P.cream);
    }
  }

  window.GolfRenderer = GolfRenderer;
})();
