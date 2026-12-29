import { WORLD, PALETTE } from './config.js';

const { width: W, height: H, landingY } = WORLD;
const { sky, rope, gold, mint, coral, ink } = PALETTE;

function line(ctx, a, b) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
}

function dot(ctx, x, y, radius, color) {
  circle(ctx, x, y, radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function gradient(ctx, x, y, x2, y2, colors) {
  const fill = ctx.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backplate = document.createElement('canvas');
    this.background = new Image();
    this.background.onload = () => this.paintBackplate();
    this.resize();
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.clear();
  }

  clear() {
    this.particles = [];
    this.labels = [];
    this.trail = [];
    this.shake = 0;
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.max(1, Math.round(clientWidth * ratio));
    this.canvas.height = Math.max(1, Math.round(clientHeight * ratio));
    this.backplate.width = this.canvas.width;
    this.backplate.height = this.canvas.height;
    this.paintBackplate();
  }

  paintBackplate() {
    const { width, height } = this.backplate;
    const ctx = this.backplate.getContext('2d');
    ctx.setTransform(width / W, 0, 0, height / H, 0, 0);
    ctx.fillStyle = gradient(ctx, 90, 160, 340, H, sky);
    ctx.fillRect(0, 0, W, H);
    if (this.background.naturalWidth) {
      const img = this.background;
      const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      const fittedW = img.naturalWidth * scale * W / width;
      const fittedH = img.naturalHeight * scale * H / height;
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = 0.36;
      ctx.drawImage(img, (W - fittedW) / 2, (H - fittedH) / 2, fittedW, fittedH);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    const haze = ctx.createRadialGradient(200, 370, 15, 200, 360, 295);
    haze.addColorStop(0, 'rgba(45,92,128,.47)');
    haze.addColorStop(0.56, 'rgba(20,51,82,.2)');
    haze.addColorStop(1, 'rgba(7,10,19,0)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, W, H);

    let seed = 7021;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let index = 0; index < 185; index += 1) {
      const x = 7 + random() * (W - 14);
      const y = 33 + random() * (H - 78);
      const bright = index % 19 === 0;
      ctx.globalAlpha = bright ? 0.52 : 0.12 + random() * 0.27;
      dot(ctx, x, y, bright ? 1.35 : 0.35 + random() * 0.65, index % 5 === 0 ? '#ffe1ad' : '#b0d4ee');
      if (bright) {
        ctx.globalAlpha = 0.22;
        ctx.fillRect(x - 3.5, y - 0.35, 7, 0.7);
        ctx.fillRect(x - 0.35, y - 3.5, 0.7, 7);
      }
    }
    ctx.globalAlpha = 1;

    const vignette = ctx.createRadialGradient(200, 335, 155, 200, 355, 426);
    vignette.addColorStop(0, 'rgba(6,9,17,0)');
    vignette.addColorStop(1, 'rgba(6,9,17,.72)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  }

  event(event) {
    const { x, y, type, value, combo } = event;
    if (type === 'grab' || type === 'pluck') return;
    const color = type === 'miss' ? coral : type === 'free' || type === 'land' ? mint : gold[2];
    const landing = type === 'land' || type === 'miss';
    const count = this.reducedMotion ? 0 : landing ? 40 : type === 'cut' ? 10 : 15;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 24 + Math.random() * (landing ? 190 : 104);
      const life = 0.22 + Math.random() * 0.53;
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
        life, duration: life, size: 0.8 + Math.random() * 2, color,
      });
    }
    if (this.particles.length > 380) this.particles.splice(0, this.particles.length - 380);
    if (value || type === 'free') {
      const caption = type === 'free' ? 'RIDER FREE' : type === 'cut' && combo > 1 ? `+${value}  ×${combo}` : `+${value}`;
      this.labels.push({ x, y: y - 12, life: landing ? 1.3 : 0.85, caption, color });
    }
    if (!this.reducedMotion) this.shake = Math.max(this.shake, landing ? 8 : type === 'cut' ? 2.7 : 3.5);
  }

  swipe(from, to) {
    this.trail.push({ from, to, life: 0.16 });
    if (this.trail.length > 24) this.trail.shift();
  }

  draw(game, time, dt) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backplate, 0, 0);
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const title = game.phase === 'title';
    ctx.save();
    if (this.shake > 0.05) {
      ctx.translate(Math.sin(time * 132) * this.shake, Math.cos(time * 146) * this.shake * 0.6);
      this.shake *= Math.exp(-dt * 16);
    }
    if (title) ctx.translate(0, 53 + (game.level.lift ?? 0) + Math.abs(game.level.slope ?? 0) / 2);
    this.drawReticle(title, time);
    if (!title && !game.level.sandbox) this.drawBay(game, time);
    this.drawAnchors(game, time);
    this.drawNet(game);
    this.drawRider(game.rider, game.bones);
    this.drawEffects(dt);
    ctx.restore();
  }

  drawReticle(title, time) {
    const { ctx } = this;
    const cy = title ? 344 : 365;
    ctx.save();
    ctx.strokeStyle = 'rgba(166,213,238,.115)';
    ctx.lineWidth = 0.8;
    for (const radius of [104, 136, 161]) {
      circle(ctx, 200, cy, radius);
      ctx.stroke();
    }
    ctx.setLineDash([2, 9]);
    line(ctx, { x: 200, y: cy - 169 }, { x: 200, y: cy + 164 });
    line(ctx, { x: 30, y: cy }, { x: 370, y: cy });
    ctx.setLineDash([]);
    for (let index = 0; index < 24; index += 1) {
      const angle = index * Math.PI / 12;
      const x = Math.cos(angle);
      const y = Math.sin(angle);
      const length = index % 6 === 0 ? 9 : 4;
      line(ctx, { x: 200 + x * 166, y: cy + y * 166 }, { x: 200 + x * (166 + length), y: cy + y * (166 + length) });
    }
    ctx.globalAlpha = 0.55 + Math.sin(time * 1.6) * 0.17;
    for (const [x, y] of [[61, cy - 61], [324, cy + 104], [309, cy - 102]]) {
      dot(ctx, x, y, 2, '#77c9d1');
      circle(ctx, x, y, 4.6);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawAnchors(game, time) {
    const { ctx } = this;
    const first = game.anchors[0];
    const last = game.anchors.at(-1);
    const beamY = Math.min(...game.anchors.map(anchor => anchor.y)) - 17;
    const beamL = first.x - 21;
    const beamR = last.x + 21;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(149,190,216,.21)';
    line(ctx, { x: 28, y: beamY + 1 }, { x: 372, y: beamY + 1 });
    ctx.fillStyle = gradient(ctx, 0, beamY - 4, 0, beamY + 6, ['#526277', '#222b40', '#101728']);
    ctx.beginPath();
    ctx.roundRect(beamL, beamY - 4, beamR - beamL, 9, 4);
    ctx.fill();
    ctx.stroke();
    for (const x of [beamL + 7, beamR - 7]) dot(ctx, x, beamY + 0.5, 1.2, '#8595a1');

    for (const anchor of game.anchors) {
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#1c2439';
      line(ctx, { x: anchor.x, y: beamY }, anchor);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#7d8592';
      line(ctx, { x: anchor.x - 1.5, y: beamY + 4 }, { x: anchor.x - 1.5, y: anchor.y - 2 });
      dot(ctx, anchor.x, anchor.y, 9.5, '#101728');
      ctx.strokeStyle = '#62728a';
      circle(ctx, anchor.x, anchor.y, 8);
      ctx.stroke();
      ctx.shadowColor = '#f8b25f';
      ctx.shadowBlur = 10 + Math.sin(time * 3 + anchor.x) * 3;
      dot(ctx, anchor.x, anchor.y, 4.1, gold[1]);
      ctx.shadowBlur = 0;
      dot(ctx, anchor.x - 1.1, anchor.y - 1.2, 1.5, gold[2]);
    }
    ctx.restore();
  }

  drawNet(game) {
    const { ctx } = this;
    const paths = { mesh: new Path2D(), hanger: new Path2D() };
    const remaining = new Set();
    const ends = [];
    for (const edge of game.ropes) {
      const { a, b, cut, kind, length } = edge;
      if (cut) {
        const distance = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
        const stub = Math.min(0.15, 5 / distance);
        ends.push([a, { x: a.x + (b.x - a.x) * stub, y: a.y + (b.y - a.y) * stub + 1 }]);
        ends.push([b, { x: b.x + (a.x - b.x) * stub, y: b.y + (a.y - b.y) * stub + 1 }]);
        continue;
      }
      remaining.add(a);
      remaining.add(b);
      const path = paths[kind];
      path.moveTo(a.x, a.y);
      path.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + Math.min(3.2, length * 0.075), b.x, b.y);
    }

    ctx.save();
    for (const [kind, path] of Object.entries(paths)) {
      const heavy = kind === 'hanger';
      const accent = heavy && game.mode === 'cut';
      ctx.strokeStyle = 'rgba(4,7,16,.68)';
      ctx.lineWidth = heavy ? 11 : 6.7;
      ctx.save();
      ctx.translate(1.7, 3.5);
      ctx.stroke(path);
      ctx.restore();

      ctx.strokeStyle = rope[0];
      ctx.lineWidth = heavy ? 9 : 5.7;
      ctx.stroke(path);
      ctx.strokeStyle = accent ? '#ec9a57' : rope[1];
      ctx.lineWidth = heavy ? 6.3 : 3.9;
      ctx.stroke(path);
      ctx.strokeStyle = accent ? gold[2] : rope[2];
      ctx.lineWidth = heavy ? 3 : 1.65;
      ctx.save();
      ctx.translate(-0.6, -0.65);
      ctx.stroke(path);
      ctx.strokeStyle = rope[3];
      ctx.lineWidth = 0.9;
      ctx.setLineDash([1.2, 4.1]);
      ctx.stroke(path);
      ctx.restore();
    }
    ctx.strokeStyle = rope[2];
    ctx.lineWidth = 1.8;
    for (const [from, to] of ends) line(ctx, from, to);

    for (const node of game.nodes) {
      if (!remaining.has(node)) continue;
      dot(ctx, node.x + 0.7, node.y + 1.4, 4.2, '#492d35');
      dot(ctx, node.x, node.y, 2.9, '#d49d6b');
      dot(ctx, node.x - 0.65, node.y - 0.9, 1.22, '#ffe1b5');
    }

    if (game.grab) {
      const { x, y } = game.grab.node;
      ctx.strokeStyle = mint;
      ctx.lineWidth = 1.5;
      ctx.shadowColor = mint;
      ctx.shadowBlur = 10;
      circle(ctx, x, y, 10);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.3;
      circle(ctx, x, y, 15);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawRider(rider, bones) {
    const { ctx } = this;
    const { head, chest, hip, footL, footR, gripL, gripR } = rider;
    ctx.save();
    ctx.strokeStyle = 'rgba(8,11,20,.69)';
    ctx.lineWidth = 13;
    ctx.save();
    ctx.translate(2, 3);
    for (const [a, b] of bones) line(ctx, a, b);
    dot(ctx, head.x, head.y, 17, '#101521');
    ctx.restore();

    ctx.shadowColor = 'rgba(255,161,65,.36)';
    ctx.shadowBlur = 12;
    ctx.strokeStyle = gold[0];
    ctx.lineWidth = 10;
    for (const [a, b] of bones) line(ctx, a, b);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = gradient(ctx, head.x - 27, head.y, head.x + 35, hip.y + 20, [gold[2], gold[1], gold[0]]);
    ctx.lineWidth = 7;
    for (const [a, b] of bones) line(ctx, a, b);
    ctx.strokeStyle = '#ffdb88';
    ctx.lineWidth = 2;
    ctx.save();
    ctx.translate(-0.9, -1);
    for (const [a, b] of bones) line(ctx, a, b);
    ctx.restore();

    for (const p of [footL, footR, gripL, gripR, hip]) {
      dot(ctx, p.x, p.y, 5, gold[0]);
      dot(ctx, p.x - 0.6, p.y - 0.6, 3.6, gold[1]);
      dot(ctx, p.x - 1.35, p.y - 1.3, 1.45, gold[2]);
    }

    ctx.translate(head.x, head.y);
    ctx.rotate(Math.atan2(head.x - chest.x, chest.y - head.y));
    const rim = ctx.createRadialGradient(-5, -7, 2, 1, 1, 18);
    rim.addColorStop(0, '#fff3bf');
    rim.addColorStop(0.48, '#ffc465');
    rim.addColorStop(0.84, '#db793b');
    rim.addColorStop(1, '#6f382e');
    dot(ctx, 0, 0, 16.5, rim);
    ctx.beginPath();
    ctx.roundRect(-9, -4, 19, 10, 5);
    ctx.fillStyle = gradient(ctx, 0, -5, 0, 8, ['#243249', '#141726']);
    ctx.fill();
    ctx.strokeStyle = '#eab276';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    dot(ctx, -3.6, 0.1, 1.2, mint);
    dot(ctx, 3.7, 0.1, 1.2, mint);
    ctx.restore();
  }

  drawBay(game, time) {
    const { ctx } = this;
    const [center, width] = game.level.bay;
    const x = center - width / 2;
    const y = landingY + 3;
    ctx.save();
    const glow = ctx.createRadialGradient(center, y + 1, 2, center, y + 1, width * 0.84);
    glow.addColorStop(0, game.released ? 'rgba(110,243,219,.35)' : 'rgba(110,243,219,.17)');
    glow.addColorStop(1, 'rgba(110,243,219,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(center - width, y - 70, width * 2, 104);

    ctx.strokeStyle = '#515c6d';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 5]);
    line(ctx, { x: 22, y }, { x: W - 22, y });
    ctx.setLineDash([]);
    ctx.fillStyle = gradient(ctx, 0, y, 0, y + 12, ['#76ceb9', '#315d65', '#192832']);
    ctx.beginPath();
    ctx.roundRect(x, y, width, 10, 4);
    ctx.fill();
    ctx.strokeStyle = mint;
    ctx.globalAlpha = 0.68 + Math.sin(time * 3) * 0.17;
    ctx.lineWidth = game.released ? 2.5 : 1.5;
    line(ctx, { x: x + 4, y }, { x: x + width - 4, y });
    for (const edge of [x, x + width]) {
      line(ctx, { x: edge, y: y - 11 }, { x: edge, y });
      dot(ctx, edge, y - 12, 1.9, mint);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = mint;
    ctx.font = '600 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('LANDING BAY', center, y + 29);
    ctx.restore();
  }

  drawEffects(dt) {
    const { ctx } = this;
    ctx.save();
    for (const particle of this.particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 175 * dt;
      ctx.globalAlpha = particle.life / particle.duration;
      dot(ctx, particle.x, particle.y, particle.size, particle.color);
    }
    this.particles = this.particles.filter(particle => particle.life > 0);
    for (const trail of this.trail) {
      trail.life -= dt;
      if (trail.life <= 0) continue;
      ctx.globalAlpha = trail.life / 0.16;
      ctx.strokeStyle = 'rgba(134,244,224,.36)';
      ctx.lineWidth = 9;
      line(ctx, trail.from, trail.to);
      ctx.strokeStyle = '#eefff5';
      ctx.lineWidth = 2.4;
      line(ctx, trail.from, trail.to);
    }
    this.trail = this.trail.filter(trail => trail.life > 0);
    ctx.textAlign = 'center';
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.shadowColor = '#0b1524';
    ctx.shadowBlur = 4;
    for (const label of this.labels) {
      label.life -= dt;
      if (label.life <= 0) continue;
      label.y -= 26 * dt;
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.fillStyle = label.color || ink;
      ctx.fillText(label.caption, Math.max(35, Math.min(W - 35, label.x)), label.y);
    }
    this.labels = this.labels.filter(label => label.life > 0);
    ctx.restore();
  }
}
