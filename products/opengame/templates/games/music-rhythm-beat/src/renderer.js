import { FIELD, LANES, RULES, clamp } from './config.js';

const TAU = Math.PI * 2;

function gradient(ctx, y1, y2, stops) {
  const paint = ctx.createLinearGradient(0, y1, 0, y2);
  for (const [offset, color] of stops) paint.addColorStop(offset, color);
  return paint;
}

function quad(ctx, leftTop, rightTop, top, leftBottom, rightBottom, bottom) {
  ctx.beginPath();
  ctx.moveTo(leftTop, top);
  ctx.lineTo(rightTop, top);
  ctx.lineTo(rightBottom, bottom);
  ctx.lineTo(leftBottom, bottom);
  ctx.closePath();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.image = new Image();
    this.image.addEventListener('load', () => this.paintBackdrop());
    this.image.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.artTime = 0;
    this.width = 0;
    this.height = 0;
    this.reset();
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (!w || !h || (w === this.width && h === this.height && ratio === this.ratio)) return;
    Object.assign(this, { width: w, height: h, ratio, spawnY: h * FIELD.spawn, hitY: h * FIELD.hit, endY: h * FIELD.end });
    this.canvas.width = this.backdrop.width = Math.round(w * ratio);
    this.canvas.height = this.backdrop.height = Math.round(h * ratio);
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.paintBackdrop();
  }

  paintBackdrop() {
    const { backdrop, image, width: w, height: h, ratio } = this;
    if (!w || !h) return;
    this.dirty = true;
    const ctx = backdrop.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, h, [[0, '#0e1936'], [0.52, '#121130'], [1, '#22183c']]);
    ctx.fillRect(0, 0, w, h);
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale;
      const ih = image.naturalHeight * scale;
      ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    const glow = ctx.createRadialGradient(w * 0.5, h * 0.41, 0, w * 0.5, h * 0.41, h * 0.66);
    glow.addColorStop(0, '#2f3d8766');
    glow.addColorStop(0.55, '#0a10364a');
    glow.addColorStop(1, '#050712c5');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = gradient(ctx, 0, h, [[0, '#070a1aeb'], [0.25, '#070a1a12'], [0.76, '#070a1a16'], [1, '#070a1ae7']]);
    ctx.fillRect(0, 0, w, h);
  }

  reset() {
    this.flashes = LANES.map(() => 0);
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.callout = null;
  }

  laneWidth(y) {
    const depth = clamp((y - this.spawnY) / (this.hitY - this.spawnY), 0, 1);
    return this.width * (FIELD.topWidth + (FIELD.hitWidth - FIELD.topWidth) * depth) / LANES.length;
  }

  laneX(boundary, y) {
    return this.width / 2 + (boundary - LANES.length / 2) * this.laneWidth(y);
  }

  laneAt(x, y) {
    if (y < this.spawnY || y > this.height) return -1;
    const lane = Math.floor((x - this.laneX(0, y)) / this.laneWidth(y));
    return LANES[lane] ? lane : -1;
  }

  judgment({ type, lane, points, combo }) {
    if (type === 'Miss') {
      this.callout = { type, combo, life: 0.54 };
      return;
    }
    this.flashes[lane] = type === 'Tap' ? 0.4 : 1;
    if (type === 'Tap') return;
    this.callout = { type, combo, life: 0.72 };
    this.popups.push({ lane, points, life: 0.66 });
    if (this.reducedMotion.matches) return;
    if (type === 'Perfect') this.shake = Math.min(1, this.shake + (combo % 10 === 0 ? 1 : 0.42));
    const speed = type === 'Perfect' ? 155 : 105;
    for (let i = 0; i < (type === 'Perfect' ? 13 : 7); i++) {
      const angle = -Math.PI * (0.12 + 0.76 * Math.random());
      const velocity = speed * (0.45 + Math.random());
      this.particles.push({
        lane, x: (Math.random() - 0.5) * this.laneWidth(this.hitY) * 0.65, y: 0,
        vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity,
        size: 1.5 + Math.random() * 3, life: 0.24 + Math.random() * 0.28,
      });
    }
  }

  animate(dt) {
    this.artTime += dt;
    this.shake = Math.max(0, this.shake - dt * 4);
    for (let i = 0; i < this.flashes.length; i++) this.flashes[i] = Math.max(0, this.flashes[i] - dt * 3.8);
    if (this.callout) this.callout.life -= dt;
    for (const spark of this.particles) {
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy += 220 * dt;
      spark.life -= dt;
    }
    for (const popup of this.popups) popup.life -= dt;
    this.particles = this.particles.filter(spark => spark.life > 0);
    this.popups = this.popups.filter(popup => popup.life > 0);
  }

  draw(game, dt) {
    this.resize();
    const { ctx, width: w, height: h } = this;
    if (!w || !h) return;
    const title = game.phase === 'title';
    const moving = game.phase === 'playing' || (title && !this.reducedMotion.matches);
    if (!moving && this.lastPhase === game.phase && !this.dirty) return;
    this.lastPhase = game.phase;
    this.dirty = false;
    this.animate(moving ? dt : 0);
    ctx.drawImage(this.backdrop, 0, 0, w, h);
    ctx.save();
    if (this.shake && !this.reducedMotion.matches) {
      ctx.translate(Math.sin(this.artTime * 105) * this.shake * 3, Math.cos(this.artTime * 87) * this.shake * 2);
    }
    const { beat, firstBeat } = game.chart;
    const time = title ? this.reducedMotion.matches ? 0 : this.artTime : game.time - firstBeat;
    const pulse = (1 - ((time % beat + beat) % beat) / beat) ** 3;
    this.drawTrack(time, beat, game.stage, pulse);
    if (title) this.drawAttract(time, beat);
    else this.drawNotes(game);
    this.drawReceptors(title);
    if (!title) this.drawFeedback(game);
    ctx.restore();
  }

  drawTrack(time, beat, stage, pulse) {
    const { ctx, spawnY, hitY, endY, width: w } = this;
    const accent = stage.accent;
    const fieldPaint = gradient(ctx, spawnY, endY, [[0, '#111c3a35'], [0.47, '#10132de1'], [1, '#111735ef']]);
    quad(ctx, this.laneX(0, spawnY), this.laneX(4, spawnY), spawnY, this.laneX(0, endY), this.laneX(4, endY), endY);
    ctx.fillStyle = fieldPaint;
    ctx.fill();

    for (let lane = 0; lane < LANES.length; lane++) {
      const color = LANES[lane].color;
      quad(ctx, this.laneX(lane, spawnY), this.laneX(lane + 1, spawnY), spawnY,
        this.laneX(lane, hitY), this.laneX(lane + 1, hitY), hitY);
      ctx.fillStyle = gradient(ctx, spawnY, hitY, [[0, color + '05'], [0.6, color + '12'], [1, color + '22']]);
      ctx.fill();
      if (!this.flashes[lane]) continue;
      ctx.globalAlpha = this.flashes[lane];
      ctx.fillStyle = gradient(ctx, spawnY, hitY, [[0, color + '00'], [0.48, color + '00'], [1, color + '8c']]);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    const length = hitY - spawnY;
    const scroll = ((time / beat) % 1 + 1) % 1;
    const visibleBeats = stage.approach / beat;
    for (let i = 0; i <= Math.ceil(visibleBeats); i++) {
      const depth = 1 - (i + 1 - scroll) / visibleBeats;
      if (depth <= 0) continue;
      const y = spawnY + depth * length;
      ctx.fillStyle = accent + '64';
      ctx.globalAlpha = 0.27 + depth * 0.42;
      ctx.fillRect(this.laneX(0, y), y, this.laneWidth(y) * 4, 1);
    }
    ctx.globalAlpha = 1;

    for (let i = 0; i <= LANES.length; i++) {
      const edge = i === 0 || i === LANES.length;
      ctx.strokeStyle = gradient(ctx, spawnY, endY, [[0, accent + '38'], [0.7, accent + (edge ? 'ac' : '51')], [1, accent + '46']]);
      ctx.lineWidth = edge ? 1.8 : 1;
      ctx.beginPath();
      ctx.moveTo(this.laneX(i, spawnY), spawnY);
      ctx.lineTo(this.laneX(i, hitY), hitY);
      ctx.lineTo(this.laneX(i, endY), endY);
      ctx.stroke();
    }

    const rail = ctx.createLinearGradient(w * 0.045, 0, w * 0.955, 0);
    rail.addColorStop(0, LANES[0].color);
    rail.addColorStop(0.52, '#f2dcff');
    rail.addColorStop(1, LANES[3].color);
    ctx.fillStyle = rail;
    ctx.shadowColor = accent;
    ctx.shadowBlur = 11 + pulse * 13;
    ctx.fillRect(this.laneX(0, hitY) - 3, hitY - 1, this.laneWidth(hitY) * 4 + 6, 2 + pulse);
    ctx.shadowBlur = 0;
  }

  drawAttract(time, beat) {
    for (let i = 0; i < 13; i++) {
      const travel = ((time / (beat * 5) + i / 13) % 1 + 1) % 1;
      const y = this.spawnY + (this.hitY - this.spawnY) * travel;
      this.drawNote((i * 3 + Math.floor(i / 4)) % 4, y, 0.53 + travel * 0.38);
    }
  }

  drawNotes(game) {
    const { notes } = game.chart;
    const { approach } = game.stage;
    for (let i = game.cursor; i < notes.length; i++) {
      const note = notes[i];
      const delta = note.time - game.time;
      if (delta > approach) break;
      if (note.judged) continue;
      const travel = 1 - delta / approach;
      const y = this.spawnY + (this.hitY - this.spawnY) * travel;
      this.drawNote(note.lane, Math.min(this.endY - 8, y), clamp(travel * 4, 0, 1) * (delta < 0 ? 0.62 : 1));
    }
  }

  drawNote(lane, y, alpha) {
    const { ctx } = this;
    const style = LANES[lane];
    const span = this.laneWidth(y);
    const x = this.laneX(lane, y) + span * 0.12;
    const depth = clamp((y - this.spawnY) / (this.hitY - this.spawnY), 0, 1);
    const h = 9 + depth * 8;
    const w = span * 0.76;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = gradient(ctx, y - h * 2.8, y, [[0, style.color + '00'], [1, style.color + '5e']]);
    quad(ctx, x + w * 0.1, x + w * 0.9, y - h * 2.8, x, x + w, y);
    ctx.fill();

    ctx.shadowColor = style.color;
    ctx.shadowBlur = 12;
    ctx.fillStyle = gradient(ctx, y - h / 2, y + h / 2, [[0, style.light], [0.28, style.color], [0.55, style.color], [1, style.ink]]);
    ctx.beginPath();
    ctx.roundRect(x, y - h / 2, w, h, Math.min(5, h / 2));
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffffa8';
    ctx.fillRect(x + 5, y - h * 0.32, w - 10, 1);
    ctx.fillStyle = style.light;
    ctx.fillRect(x + w * 0.39, y - 1, w * 0.22, 2);
    ctx.globalAlpha = 1;
  }

  drawReceptors(title) {
    const { ctx, hitY, endY, width } = this;
    const padY = hitY + 10;
    const h = Math.max(22, endY - padY - 4);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 ' + Math.round(clamp(width * 0.043, 12, 19)) + 'px system-ui, sans-serif';
    LANES.forEach((style, lane) => {
      const x = this.laneX(lane, hitY) + 4;
      const w = this.laneWidth(hitY) - 8;
      const hot = this.flashes[lane];
      ctx.fillStyle = gradient(ctx, padY, padY + h, [[0, style.ink + 'c4'], [0.4, style.ink + '58'], [1, '#0b122d']]);
      ctx.strokeStyle = style.color + '9c';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, padY, w, h, 8);
      ctx.fill();
      ctx.stroke();
      if (hot) {
        ctx.globalAlpha = hot * 0.7;
        ctx.fillStyle = style.color;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = style.light;
      ctx.fillRect(x + w * 0.28, padY + 6, w * 0.44, 2);
      if (!title) ctx.fillText(style.key, x + w / 2, padY + h * 0.56);
    });
  }

  drawFeedback(game) {
    const { ctx, hitY, width: w, height: h } = this;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const spark of this.particles) {
      ctx.globalAlpha = Math.min(1, spark.life * 3.7);
      ctx.fillStyle = LANES[spark.lane].light;
      const x = this.laneX(spark.lane + 0.5, hitY) + spark.x;
      const y = hitY + spark.y;
      ctx.beginPath();
      ctx.moveTo(x, y - spark.size * 1.7);
      ctx.lineTo(x + spark.size, y);
      ctx.lineTo(x, y + spark.size * 1.7);
      ctx.lineTo(x - spark.size, y);
      ctx.fill();
    }
    ctx.font = '800 14px system-ui, sans-serif';
    for (const popup of this.popups) {
      ctx.globalAlpha = Math.min(1, popup.life * 3.7);
      ctx.fillStyle = LANES[popup.lane].light;
      ctx.strokeStyle = '#101429';
      ctx.lineWidth = 3;
      const x = this.laneX(popup.lane + 0.5, hitY);
      const y = hitY - 21 - (this.reducedMotion.matches ? 0 : (0.66 - popup.life) * 77);
      ctx.strokeText('+' + popup.points, x, y);
      ctx.fillText('+' + popup.points, x, y);
    }
    ctx.globalAlpha = 1;

    if (game.time < game.chart.firstBeat) {
      const remaining = (game.chart.firstBeat - game.time) / game.chart.beat;
      const count = Math.ceil(remaining);
      this.banner(count === RULES.countInBeats ? 'READY' : count, 'FIND THE BEAT', w * 0.5, h * 0.385,
        '#cbfaff', clamp(w * 0.123, 24, 54), 1);
    } else if (this.callout?.life > 0) {
      const { type, combo, life } = this.callout;
      const colors = { Perfect: '#9cf9ff', Good: '#d5b5ff', Miss: '#ffabc8' };
      const lift = this.reducedMotion.matches ? 0 : (1 - life / 0.72) * 16;
      this.banner(type.toUpperCase(), combo > 1 ? combo + ' COMBO' : '', w * 0.5, h * 0.39 - lift,
        colors[type], clamp(w * 0.09, 23, 44), Math.min(1, life * 4.4));
    }
  }

  banner(title, subtitle, x, y, color, size, opacity) {
    const { ctx } = this;
    ctx.globalAlpha = opacity;
    ctx.font = 'italic 950 ' + size + 'px system-ui, sans-serif';
    ctx.strokeStyle = '#10132e';
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.strokeText(title, x, y);
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillText(title, x, y);
    ctx.shadowBlur = 0;
    if (subtitle) {
      ctx.font = '800 13px system-ui, sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeText(subtitle, x, y + size * 0.72);
      ctx.fillText(subtitle, x, y + size * 0.72);
    }
    ctx.globalAlpha = 1;
  }
}
