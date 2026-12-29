import { GUIDES, PALETTE } from './config.js';
import { handwriting } from './game.js';

function surface(canvas, width = canvas.clientWidth, height = canvas.clientHeight) {
  if (!width || !height) return null;
  const ratio = Math.min(window.devicePixelRatio || 1, 2, 8192 / height);
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
  return { ctx, width, height };
}

function fillBox(ctx, x, y, width, height, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fill();
}

function line(ctx, x, y, width, color, dash = []) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(width - x, y);
  ctx.stroke();
  ctx.setLineDash([]);
}

function trace(ctx, strokes, x, y, unit, color, weight) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  for (const path of strokes) {
    const [first, ...tail] = path;
    ctx.beginPath();
    if (!tail.length) {
      ctx.arc(x + first[0] * unit, y + first[1] * unit, weight / 2, 0, 2 * Math.PI);
      ctx.fill();
      continue;
    }
    ctx.moveTo(x + first[0] * unit, y + first[1] * unit);
    for (let i = 0; i < tail.length - 1; i++) {
      const [px, py] = tail[i];
      const [qx, qy] = tail[i + 1];
      ctx.quadraticCurveTo(x + px * unit, y + py * unit,
        x + (px + qx) * unit / 2, y + (py + qy) * unit / 2);
    }
    const last = tail.at(-1);
    ctx.lineTo(x + last[0] * unit, y + last[1] * unit);
    ctx.stroke();
  }
}

function geometry(width, height) {
  const size = Math.min(width, height * .98);
  return { x: (width - size) / 2, y: (height - size) / 2, unit: size / 100 };
}

function rules(ctx, width, y, unit) {
  line(ctx, 14, y + 17 * unit, width, PALETTE.rule);
  line(ctx, 14, y + 38 * unit, width, PALETTE.baseline, [4, 5]);
  line(ctx, 14, y + 72 * unit, width, PALETTE.baseline);
  line(ctx, 14, y + 91 * unit, width, PALETTE.rule);
}

export class Renderer {
  constructor({ backdrop, demo, drawing, output }, invalidate) {
    Object.assign(this, { backdrop, demo, drawing, output });
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.image = new Image();
    this.image.addEventListener('load', invalidate);
    this.image.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.age = 0;
  }

  background() {
    const frame = surface(this.backdrop);
    if (!frame) return;
    const { ctx, width, height } = frame;
    const fallback = ctx.createLinearGradient(0, 0, 0, height);
    fallback.addColorStop(0, '#26366e');
    fallback.addColorStop(.57, '#706ab3');
    fallback.addColorStop(1, '#db8b79');
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, width, height);
    if (this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale, h = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
    }
    const veil = ctx.createLinearGradient(0, 0, width, height);
    veil.addColorStop(0, '#0d1b55b3');
    veil.addColorStop(.56, '#39488665');
    veil.addColorStop(1, '#32296955');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, width, height);
  }

  title() {
    const frame = surface(this.demo);
    if (!frame) return;
    const { ctx, width, height } = frame;
    ctx.clearRect(0, 0, width, height);
    const glow = ctx.createRadialGradient(width * .51, height * .52, 0, width * .51, height * .52, width * .75);
    glow.addColorStop(0, '#fbfdfff5');
    glow.addColorStop(.58, '#e2edffba');
    glow.addColorStop(1, '#b6c7ee55');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    const size = Math.min(width * .65, height * .82);
    ctx.save();
    ctx.translate(width * .5, height * .54);
    const t = this.reduced.matches ? 0 : this.age;
    ctx.rotate(-.12 + Math.sin(t * 1.1) * .026);
    ctx.shadowColor = '#142d8850';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 12;
    fillBox(ctx, -size * .57 + 8, -size / 2 + 7, size * 1.14, size, 16, '#b9ccff');
    const paper = ctx.createLinearGradient(0, -size / 2, 0, size / 2);
    paper.addColorStop(0, '#ffffff');
    paper.addColorStop(1, '#eff4ff');
    fillBox(ctx, -size * .57, -size / 2, size * 1.14, size, 16, paper);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.translate(-size * .57, -size / 2);
    const unit = size / 100;
    rules(ctx, size * 1.14, -size * .03, unit);
    const ink = ctx.createLinearGradient(0, size * .3, 0, size * .74);
    ink.addColorStop(0, '#3178fa');
    ink.addColorStop(1, '#173fc6');
    ctx.shadowColor = '#164ae653';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    trace(ctx, GUIDES.a, size * .07, -size * .03, unit, ink, size * .056);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    trace(ctx, GUIDES.a, size * .067, -size * .036, unit, '#b4d6ff90', size * .013);
    ctx.restore();

    for (const [i, x, y] of [[0, .18, .38], [1, .79, .33], [2, .82, .68], [3, .19, .76]]) {
      const radius = 4 + (i % 2) * 3 + Math.sin(t * 2 + i) * 1.8;
      this.spark(ctx, width * x, height * y, radius, i % 2 ? PALETTE.warm : '#ffffff');
    }
  }

  spark(ctx, x, y, radius, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.quadraticCurveTo(x + 1, y - 1, x + radius, y);
    ctx.quadraticCurveTo(x + 1, y + 1, x, y + radius);
    ctx.quadraticCurveTo(x - 1, y + 1, x - radius, y);
    ctx.quadraticCurveTo(x - 1, y - 1, x, y - radius);
    ctx.fill();
  }

  point(event) {
    const rect = this.drawing.getBoundingClientRect();
    const { x, y, unit } = geometry(rect.width, rect.height);
    return [(event.clientX - rect.left - x) / unit, (event.clientY - rect.top - y) / unit];
  }

  burst(points, combo, position) {
    if (this.reduced.matches) return;
    this.shake = .23;
    this.popups.push({ points, combo, life: .92 });
    const { x, y, unit } = geometry(this.drawing.clientWidth, this.drawing.clientHeight);
    const originX = x + position[0] * unit, originY = y + position[1] * unit;
    for (let i = 0; i < 23; i++) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = 55 + Math.random() * 165;
      this.particles.push({
        x: originX, y: originY, vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity, life: .45 + Math.random() * .34,
        radius: 2 + Math.random() * 4,
        color: [PALETTE.ink, PALETTE.highlight, PALETTE.warm][i % 3],
      });
    }
  }

  animate(dt) {
    this.age += dt;
    this.shake = Math.max(0, this.shake - dt);
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 235;
    }
    for (const popup of this.popups) popup.life -= dt;
    this.particles = this.particles.filter(particle => particle.life > 0);
    this.popups = this.popups.filter(popup => popup.life > 0);
  }

  pad(game) {
    const frame = surface(this.drawing);
    if (!frame) return;
    const { ctx, width, height } = frame;
    const { settings } = game.profile;
    const { x, y, unit } = geometry(width, height);
    const guide = GUIDES[game.letter];
    const weight = settings.strokeWidth * unit * .57;
    ctx.fillStyle = settings.paper;
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    if (this.shake) ctx.translate(Math.sin(this.shake * 105) * this.shake * 16, 0);
    rules(ctx, width, y, unit);
    if (guide && game.stage.opacity) {
      ctx.globalAlpha = game.stage.opacity;
      trace(ctx, guide, x, y, unit, PALETTE.guide, Math.max(5, 5.8 * unit));
      ctx.globalAlpha = 1;
      ctx.beginPath();
      const [gx, gy] = guide[0][0];
      ctx.arc(x + gx * unit, y + gy * unit, Math.max(2.5, 1.45 * unit), 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.guide;
      ctx.fill();
    }
    ctx.shadowColor = '#173e9f43';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1.4;
    trace(ctx, game.strokes, x, y, unit, settings.ink, weight);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.globalAlpha = .22;
    trace(ctx, game.strokes, x, y - .65, unit, '#ffffff', Math.max(.7, weight * .24));
    ctx.restore();

    for (const particle of this.particles) {
      ctx.globalAlpha = Math.min(1, particle.life * 2);
      this.spark(ctx, particle.x, particle.y, particle.radius, particle.color);
    }
    this.popups.forEach((popup, i) => {
      const float = (1 - popup.life / .92) * 24;
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.textAlign = 'right';
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '800 19px system-ui';
      ctx.fillText('+' + popup.points, width - 15, 49 + i * 34 - float);
      if (popup.combo > 1) {
        ctx.font = '750 11px system-ui';
        ctx.fillText(popup.combo + '× combo', width - 15, 64 + i * 34 - float);
      }
    });
    ctx.globalAlpha = 1;
  }

  write(game) {
    const canvas = this.output;
    const container = canvas.parentElement;
    const { settings, glyphs } = game.profile;
    const width = container.clientWidth;
    if (!width) return false;
    const unit = settings.letterSize / 69;
    const weight = settings.strokeWidth * unit;
    const side = Math.min(17, width * .1);
    const row = settings.letterSize * 1.18;
    const tokens = handwriting(glyphs, game.text.trim());
    while (tokens.length && !tokens.at(-1).strokes) tokens.pop();
    const placements = [];
    let x = side, baseline = row;
    for (const token of tokens) {
      if (token.line) {
        x = side;
        baseline += row;
      } else if (token.space) {
        if (x > side) x += settings.letterSize * .24;
      } else {
        let left = 100, right = 0;
        for (const stroke of token.strokes) {
          for (const [px] of stroke) {
            left = Math.min(left, px);
            right = Math.max(right, px);
          }
        }
        const fit = Math.min(unit, (width - side * 2 - weight) / Math.max(1, right - left));
        const advance = (right - left) * fit + weight + settings.letterSize * .11;
        if (x > side && x + advance > width - side) {
          x = side;
          baseline += row;
        }
        placements.push({ strokes: token.strokes, x: x - left * fit + weight / 2, baseline, fit });
        x += advance;
      }
    }
    const height = Math.ceil(Math.max(container.clientHeight, baseline + row * .55));
    canvas.style.height = height + 'px';
    const { ctx } = surface(canvas, width, height);
    ctx.fillStyle = settings.paper;
    ctx.fillRect(0, 0, width, height);
    for (let y = row; y < height; y += row) line(ctx, side, y, width, PALETTE.rule);
    for (const placement of placements) {
      trace(ctx, placement.strokes, placement.x, placement.baseline - 72 * placement.fit, placement.fit, settings.ink, weight);
    }
    return placements.length > 0;
  }
}
