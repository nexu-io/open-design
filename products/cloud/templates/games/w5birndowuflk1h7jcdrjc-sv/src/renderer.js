const TAU = Math.PI * 2;
const ink = (hue, light, alpha) => `hsla(${hue}, 97%, ${light}%, ${alpha})`;

export class Renderer {
  constructor(canvas, reducedMotion = false) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.background = null;
    this.backdropDirty = true;
    this.reducedMotion = reducedMotion;
    this.stars = Array.from({ length: 134 }, (_, i) => ({
      x: (i * 0.61803398875 + 0.14) % 1,
      y: (i * 0.41421356237 + 0.28) % 1,
      size: i % 17 === 0 ? 1.55 : i % 4 === 0 ? 0.85 : 0.46,
      phase: i * 1.8,
    }));
  }

  resize(width, height) {
    this.width = width;
    this.height = height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    this.backdropDirty = true;
  }

  setBackground(image) {
    this.background = image;
    this.backdropDirty = true;
  }

  paintBackdrop(level) {
    const { width: w, height: h, dpr, background } = this;
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const base = ctx.createLinearGradient(0, 0, w * 0.33, h);
    base.addColorStop(0, '#110e21');
    base.addColorStop(0.48, '#171329');
    base.addColorStop(1, '#080b17');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    if (background) {
      const scale = Math.max(w / background.naturalWidth, h / background.naturalHeight);
      const bw = background.naturalWidth * scale;
      const bh = background.naturalHeight * scale;
      ctx.globalAlpha = 0.12;
      ctx.drawImage(background, (w - bw) / 2, (h - bh) / 2, bw, bh);
      ctx.globalAlpha = 1;
    }

    const wash = ctx.createRadialGradient(w * 0.57, h * 0.51, 4, w * 0.57, h * 0.51, Math.max(w, h) * 0.69);
    wash.addColorStop(0, ink(level.hues[0], 33, 0.31));
    wash.addColorStop(0.48, '#1711305c');
    wash.addColorStop(1, '#050712ea');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#bca6f01d';
    for (let y = 29; y < h - 18; y += 21) {
      for (let x = 29; x < w - 18; x += 21) ctx.fillRect(x, y, 1, 1);
    }
    this.backdropDirty = false;
    this.backdropLevel = level;
  }

  render(game, time) {
    const { ctx, width: w, height: h, dpr } = this;
    if (this.backdropDirty || this.backdropLevel !== game.level) this.paintBackdrop(game.level);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, w, h);
    const motionTime = this.reducedMotion ? 0 : time;
    this.drawStars(motionTime);

    if (game.phase === 'ready') {
      this.drawAperture(game.level, motionTime);
      return;
    }

    ctx.save();
    const shift = this.reducedMotion ? 0 : game.shake;
    ctx.translate(Math.sin(game.time * 108) * shift, Math.cos(game.time * 91) * shift * 0.65);
    ctx.globalCompositeOperation = 'lighter';
    for (const ripple of game.ripples) this.drawRipple(ripple, game.level);
    for (const stroke of game.strokes) this.drawStroke(stroke, game);
    for (const particle of game.particles) this.drawParticle(particle);
    ctx.globalCompositeOperation = 'source-over';
    for (const popup of game.popups) this.drawPopup(popup);
    ctx.restore();
  }

  drawStars(time) {
    const { ctx, width, height } = this;
    for (const star of this.stars) {
      const alpha = 0.16 + (Math.sin(time * 0.92 + star.phase) + 1) * 0.13;
      const x = star.x * width;
      const y = star.y * height;
      ctx.fillStyle = ink(star.phase % 2 < 1 ? 267 : 26, 87, alpha);
      ctx.fillRect(x, y, star.size, star.size);
      if (star.size > 1) {
        ctx.fillRect(x - 2, y + 0.48, 5, 0.55);
        ctx.fillRect(x + 0.48, y - 2, 0.55, 5);
      }
    }
  }

  drawAperture(level, time) {
    const { ctx, width: w, height: h } = this;
    const wide = w >= 760 && w / h >= 1.2;
    const radius = Math.min(w * (wide ? 0.2 : 0.385), h * (wide ? 0.35 : 0.215));
    const x = w * (wide ? 0.625 : 0.5);
    const y = h * (wide ? 0.465 : 0.505);
    ctx.save();
    ctx.translate(x, y);

    const aura = ctx.createRadialGradient(0, 0, radius * 0.2, 0, 0, radius * 1.62);
    aura.addColorStop(0, ink(level.hues[0], 46, 0.12));
    aura.addColorStop(0.62, ink(level.hues[1], 48, 0.21));
    aura.addColorStop(1, ink(level.hues[1], 48, 0));
    ctx.fillStyle = aura;
    ctx.fillRect(-radius * 1.65, -radius * 1.65, radius * 3.3, radius * 3.3);

    ctx.rotate(-0.29);
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = '#dbc6ff4a';
    ctx.setLineDash([1, 7]);
    ctx.beginPath();
    ctx.ellipse(0, 0, radius * 1.34, radius * 1.04, 0, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#dbc6ff2b';
    for (const offset of [0, Math.PI]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.46, radius * 1.14, 0, offset + 0.22, offset + 2.13);
      ctx.stroke();
    }

    const foil = ctx.createLinearGradient(-radius, -radius * 0.75, radius, radius * 0.73);
    foil.addColorStop(0, ink(level.hues[2], 72, 0.48));
    foil.addColorStop(0.19, ink(level.hues[1], 70, 0.44));
    foil.addColorStop(0.42, ink(level.hues[0], 67, 0.25));
    foil.addColorStop(0.57, ink(level.hues[3], 82, 0.45));
    foil.addColorStop(0.79, ink(level.hues[0], 72, 0.41));
    foil.addColorStop(1, ink(level.hues[2], 79, 0.58));

    ctx.globalCompositeOperation = 'screen';
    for (let strand = 0; strand < 56; strand++) {
      const t = strand / 55;
      const phase = t * TAU;
      ctx.beginPath();
      for (let i = 0; i <= 160; i++) {
        const a = i / 160 * TAU;
        const twist = a * 3 + phase + time * 0.41;
        const lobe = Math.sin(a * 2 - time * 0.2);
        const r = radius * (0.79 + Math.cos(twist) * 0.21 + lobe * 0.09);
        const px = Math.cos(a) * r + Math.sin(twist) * radius * 0.042;
        const py = Math.sin(a) * r * 0.72 + Math.sin(twist) * radius * 0.22;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.lineWidth = strand % 8 === 0 ? 1.1 : 0.57;
      ctx.globalAlpha = 0.57 + 0.36 * Math.cos(phase) ** 2;
      ctx.strokeStyle = foil;
      if (strand % 8 === 0) {
        ctx.shadowColor = ink(level.hues[strand % 3], 62, 0.9);
        ctx.shadowBlur = 12;
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < 9; i++) {
      const a = i * 2.399 + time * (i % 3 + 1) * 0.11;
      const r = radius * (0.76 + (i % 4) * 0.149);
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r * 0.69;
      const light = ctx.createRadialGradient(px, py, 0, px, py, 8);
      light.addColorStop(0, ink(level.hues[i % 4], 95, 0.8));
      light.addColorStop(0.22, ink(level.hues[i % 4], 74, 0.48));
      light.addColorStop(1, ink(level.hues[i % 4], 61, 0));
      ctx.fillStyle = light;
      ctx.fillRect(px - 8, py - 8, 16, 16);
    }
    ctx.restore();
  }

  ribbonPath(stroke, game, arm, age) {
    const { width: w, height: h, level } = game;
    const points = stroke.points;
    const rotation = arm * TAU / level.arms;
    const motion = this.reducedMotion ? 0 : game.time;
    return points.map((point, i) => {
      const before = points[Math.max(0, i - 1)];
      const after = points[Math.min(points.length - 1, i + 1)];
      const dx = after.x - before.x;
      const dy = after.y - before.y;
      const length = Math.hypot(dx, dy) || 1;
      const drift = Math.sin(point.s * 0.032 - motion * 3.8 + stroke.seed + arm) * level.wave;
      const wobble = drift * (0.16 + age * 0.37);
      let x = point.x - dy / length * wobble;
      let y = point.y + dx / length * wobble;
      if (arm && level.shape === 'mirror') {
        x = w - x + (arm - 1) * 25 * Math.cos(point.s * 0.013 + motion);
        y += (arm - 1) * 25 * Math.sin(point.s * 0.017 + motion);
      } else if (arm && level.shape === 'fan') {
        x += Math.cos(rotation) * (21 + age * 11) + wobble;
        y += Math.sin(rotation) * (21 + age * 11) - wobble;
      } else if (arm) {
        const nx = x / w - 0.5;
        const ny = y / h - 0.5;
        const tilt = rotation + Math.sin(age) * (level.arms / 21);
        x = (nx * Math.cos(tilt) - ny * Math.sin(tilt) + 0.5) * w;
        y = (nx * Math.sin(tilt) + ny * Math.cos(tilt) + 0.5) * h;
      }
      return { x, y };
    });
  }

  trace(points, offset = 0) {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y + offset);
    for (let i = 1; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      ctx.quadraticCurveTo(a.x, a.y + offset, (a.x + b.x) / 2, (a.y + b.y) / 2 + offset);
    }
    const last = points.at(-1);
    ctx.lineTo(last.x, last.y + offset);
  }

  drawStroke(stroke, game) {
    const { ctx } = this;
    const { level } = game;
    const age = stroke.released === null ? 0 : game.time - stroke.released;
    const alpha = Math.max(0, 1 - age / level.life) ** 1.7;
    const head = stroke.points.at(-1);
    if (stroke.points.length < 2) {
      this.glow(head.x, head.y, level.hues[0], 17, alpha);
      return;
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let arm = level.arms - 1; arm >= 0; arm--) {
      const path = this.ribbonPath(stroke, game, arm, age);
      const start = path[0];
      const end = path.at(-1);
      const colorEnd = Math.hypot(end.x - start.x, end.y - start.y) > 15
        ? end
        : path.reduce((far, point) => {
          const distance = (p) => (p.x - start.x) ** 2 + (p.y - start.y) ** 2;
          return distance(point) > distance(far) ? point : far;
        }, start);
      const opacity = alpha * (arm ? 0.47 : 1);
      const width = level.width * (arm ? 0.65 : 1) * (0.68 + alpha * 0.32);
      const gradient = ctx.createLinearGradient(start.x, start.y, colorEnd.x + 0.01, colorEnd.y);
      level.hues.forEach((_, index) => {
        gradient.addColorStop(index / 3, ink(level.hues[(index + arm) % 4], 60 + index * 6, 1));
      });
      this.trace(path);
      ctx.strokeStyle = gradient;
      ctx.globalAlpha = opacity * 0.12;
      ctx.lineWidth = width * 2.2;
      ctx.stroke();
      ctx.globalAlpha = opacity * 0.43;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.globalAlpha = opacity * 0.65;
      ctx.lineWidth = width * 0.45;
      ctx.stroke();
      this.trace(path, -width * 0.19);
      ctx.globalAlpha = opacity * 0.8;
      ctx.lineWidth = Math.max(0.85, width * 0.088);
      ctx.strokeStyle = '#fff0ff';
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (stroke.released === null) this.glow(end.x, end.y, level.hues[(arm + 3) % 4], width * 1.38, opacity);
    }
  }

  glow(x, y, hue, size, alpha) {
    const { ctx } = this;
    const light = ctx.createRadialGradient(x, y, 0, x, y, size);
    light.addColorStop(0, ink(hue, 98, alpha));
    light.addColorStop(0.17, ink(hue, 83, alpha * 0.82));
    light.addColorStop(1, ink(hue, 53, 0));
    ctx.fillStyle = light;
    ctx.fillRect(x - size, y - size, size * 2, size * 2);
  }

  drawRipple(ripple, level) {
    const { ctx } = this;
    for (let ring = 0; ring < 3; ring++) {
      const t = (ripple.age - ring * 0.08) / 0.72;
      if (t <= 0 || t >= 1) continue;
      ctx.strokeStyle = ink(level.hues[ring], 75, (1 - t) ** 2 * 0.72);
      ctx.lineWidth = 2 - t * 1.3;
      ctx.beginPath();
      ctx.ellipse(ripple.x, ripple.y, 4 + ripple.radius * t, 3 + ripple.radius * t * 0.83, -0.27, 0, TAU);
      ctx.stroke();
    }
  }

  drawParticle(particle) {
    const { ctx } = this;
    const alpha = 1 - particle.age / particle.life;
    ctx.fillStyle = ink(particle.hue, 72 + alpha * 22, alpha * 0.85);
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size * (0.4 + alpha * 0.6), 0, TAU);
    ctx.fill();
  }

  drawPopup(popup) {
    const { ctx, width, height } = this;
    const x = Math.max(42, Math.min(width - 42, popup.x));
    const y = Math.max(112, Math.min(height - 60, popup.y - 25)) - popup.age * 28;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1.15 - popup.age) * 2.6);
    ctx.font = '760 17px system-ui';
    ctx.textAlign = 'center';
    ctx.shadowColor = '#1c0b33';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#fff3fa';
    ctx.fillText(`+${popup.gain}`, x, y);
    if (popup.combo > 1) {
      ctx.font = '700 11px system-ui';
      ctx.fillStyle = '#f1c5ff';
      ctx.fillText(`${popup.combo}× COMBO`, x, y + 16);
    }
    ctx.restore();
  }
}
