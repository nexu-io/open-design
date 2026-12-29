import { FIELD, PALETTE as P, RULES } from './config.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function orbSprite(size, bright, mid, dark, gem = false) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.translate(64, 64);
  const glow = ctx.createRadialGradient(0, 0, size * .32, 0, 0, size * 2.35);
  glow.addColorStop(0, bright + 'a0');
  glow.addColorStop(.45, mid + '45');
  glow.addColorStop(1, mid + '00');
  ctx.fillStyle = glow;
  circle(ctx, 0, 0, size * 2.35);
  ctx.fill();

  const body = ctx.createRadialGradient(-size * .36, -size * .52, 1, 0, 0, size * 1.12);
  body.addColorStop(0, '#fff8e7');
  body.addColorStop(.32, bright);
  body.addColorStop(.65, mid);
  body.addColorStop(1, dark);
  ctx.fillStyle = body;
  ctx.shadowColor = '#07040d';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 5;
  if (gem) {
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(size * .84, 0);
    ctx.lineTo(0, size);
    ctx.lineTo(-size * .84, 0);
    ctx.closePath();
  } else circle(ctx, 0, 0, size);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = bright;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  if (gem) {
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(size * .23, size * .14);
    ctx.lineTo(0, size);
    ctx.moveTo(-size * .84, 0);
    ctx.lineTo(size * .84, 0);
    ctx.strokeStyle = '#fff3d775';
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.ellipse(-size * .31, -size * .46, size * .29, size * .13, -.42, 0, TAU);
    ctx.fillStyle = '#fff6edb0';
    ctx.fill();
  }
  return { canvas, size };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = W * 2;
    this.backdrop.height = H * 2;
    this.background = new Image();
    this.background.onload = () => this.paintBackdrop();
    this.paintBackdrop();
    this.background.src = './assets/bg.jpg';
    this.sprites = {
      player: orbSprite(24, P.mint, '#66d8d5', P.teal),
      hazard: orbSprite(24, '#ffaea0', P.salmon, P.red),
      energy: orbSprite(24, P.amber, '#ffa34f', P.orange, true),
    };
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.particles = [];
    this.popups = [];
    this.trail = [];
    this.clock = 0;
    this.shake = 0;
    this.flash = 0;
    this.waveFlash = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const aspect = rect.width / Math.max(rect.height, 1);
    this.visibleHeight = Math.max(H, W / aspect);
    this.offsetY = (this.visibleHeight - H) / 2;
    this.paintBackdrop();
  }

  point(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * W / rect.width,
      y: (clientY - rect.top) * this.visibleHeight / rect.height - this.offsetY,
    };
  }

  paintBackdrop() {
    const height = this.visibleHeight || H;
    this.backdrop.height = Math.round(height * 2);
    const ctx = this.backdrop.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    const fill = ctx.createLinearGradient(0, 0, W * .35, height);
    fill.addColorStop(0, P.dark);
    fill.addColorStop(.52, P.sunset);
    fill.addColorStop(1, '#110e1b');
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, W, height);
    const image = this.background;
    if (image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.globalAlpha = .78;
      ctx.drawImage(image, (W - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const tint = ctx.createLinearGradient(0, 0, 0, height);
    tint.addColorStop(0, '#130d1be8');
    tint.addColorStop(.34, '#25132a8c');
    tint.addColorStop(.59, '#421f2f34');
    tint.addColorStop(1, '#120e1bf5');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, W, height);

    const vignette = ctx.createRadialGradient(W / 2, height * .53, 35, W / 2, height * .53, height * .62);
    vignette.addColorStop(0, '#160d1c00');
    vignette.addColorStop(1, '#160d1cc9');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, height);
  }

  clearEffects() {
    this.particles = [];
    this.popups = [];
    this.trail = [];
    this.flash = this.shake = this.waveFlash = 0;
  }

  sprite(type, x, y, radius, angle = 0) {
    const ctx = this.ctx;
    const { canvas, size } = this.sprites[type];
    const extent = radius * canvas.width / size / 2;
    if (angle) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.drawImage(canvas, -extent, -extent, extent * 2, extent * 2);
      ctx.restore();
    } else ctx.drawImage(canvas, x - extent, y - extent, extent * 2, extent * 2);
  }

  event(type, data) {
    if (type === 'start') this.clearEffects();
    if (type === 'wave') this.waveFlash = 1.35;
    if (type !== 'capture' && type !== 'hit') return;

    const { x, y } = data;
    const hit = type === 'hit';
    const color = hit ? P.salmon : P.amber;
    const count = this.reduced.matches ? 5 : hit ? 22 : 18;
    for (let i = 0; i < count; i++) {
      const angle = i / count * TAU + Math.random() * .28;
      const speed = 35 + Math.random() * 145;
      this.particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: .33 + Math.random() * .38, radius: 1 + Math.random() * 2.5, color });
    }
    const caption = hit ? 'SHIELD LOST' : '+' + data.points + (data.combo > 1 ? '  ×' + data.combo : '');
    this.popups.push({ x: Math.max(54, Math.min(W - 54, x)), y, life: .85, color, text: caption });
    if (data.objective) this.popups.push({ x: W / 2, y: 146, life: 1.65, color, text: 'QUOTA MET · HOLD ON' });
    this.flash = hit ? .26 : 0;
    this.shake = hit && !this.reduced.matches ? 7 : 0;
  }

  advance(dt, game) {
    this.clock += dt;
    if (game.phase === 'paused') return;
    if (game.phase === 'playing' && Math.hypot(game.player.vx, game.player.vy) > 18 && !this.reduced.matches) {
      this.trail.push({ x: game.player.x, y: game.player.y, life: .19 });
      if (this.trail.length > 18) this.trail.shift();
    }
    for (const dot of this.particles) {
      dot.x += dot.vx * dt;
      dot.y += dot.vy * dt;
      dot.vy += dt * 58;
      dot.life -= dt;
    }
    for (const label of this.popups) {
      label.y -= dt * 27;
      label.life -= dt;
    }
    for (const dot of this.trail) dot.life -= dt;
    this.particles = this.particles.filter(dot => dot.life > 0);
    this.popups = this.popups.filter(label => label.life > 0);
    this.trail = this.trail.filter(dot => dot.life > 0);
    this.flash = Math.max(0, this.flash - dt);
    this.shake *= Math.exp(-dt * 16);
    this.waveFlash = Math.max(0, this.waveFlash - dt);
  }

  grid() {
    const ctx = this.ctx;
    ctx.lineWidth = .65;
    ctx.strokeStyle = '#ffd0ad16';
    ctx.beginPath();
    for (let x = 27; x < W - 18; x += 28) {
      ctx.moveTo(x, 94);
      ctx.lineTo(x, 685);
    }
    for (let y = 97; y < 690; y += 28) {
      ctx.moveTo(19, y);
      ctx.lineTo(W - 19, y);
    }
    ctx.stroke();
    ctx.strokeStyle = '#ffd3b33b';
    ctx.strokeRect(19.5, 88.5, W - 39, 601);
    ctx.fillStyle = '#ffd3b385';
    for (const x of [19, W - 20]) for (const y of [88, 688]) ctx.fillRect(x - 1, y - 1, 4, 4);
  }

  rings(x, y, radius, time) {
    const ctx = this.ctx;
    const aura = ctx.createRadialGradient(x, y, 0, x, y, radius * 1.35);
    aura.addColorStop(0, '#ff9f6a41');
    aura.addColorStop(.62, '#eb615823');
    aura.addColorStop(1, '#ff664400');
    ctx.fillStyle = aura;
    circle(ctx, x, y, radius * 1.35);
    ctx.fill();
    for (const scale of [.41, .73, 1, 1.21]) {
      ctx.strokeStyle = scale === 1 ? '#ffd5ac76' : '#ffd5ac3c';
      ctx.lineWidth = scale === 1 ? 1.3 : .7;
      circle(ctx, x, y, radius * scale);
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(time * .14);
    for (let i = 0; i < 48; i++) {
      ctx.rotate(TAU / 48);
      ctx.fillStyle = i % 6 === 0 ? '#ffd2aba0' : '#ffd2ab4e';
      ctx.fillRect(-.5, radius + 8, 1, i % 6 === 0 ? 7 : 3);
    }
    ctx.restore();
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      const angle = time * .37 + i * TAU / 3;
      ctx.arc(x, y, radius * 1.21, angle, angle + .32);
      ctx.strokeStyle = '#ff897bc5';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  title(level) {
    const ctx = this.ctx;
    const t = this.reduced.matches ? 0 : this.clock;
    const x = W / 2;
    const y = 444;
    this.rings(x, y, 102, t);
    ctx.strokeStyle = '#ffd1ac44';
    ctx.lineWidth = .8;
    ctx.beginPath();
    ctx.moveTo(x - 142, y);
    ctx.lineTo(x + 142, y);
    ctx.moveTo(x, y - 137);
    ctx.lineTo(x, y + 137);
    ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const angle = i * TAU / 8 + t * (i % 2 ? -.23 : .35) + level * .19;
      const r = i % 2 ? 102 : 75;
      this.sprite(i % 4 === 1 ? 'energy' : 'hazard', x + Math.cos(angle) * r, y + Math.sin(angle) * r, i % 3 === 0 ? 9 : 6, angle);
    }
    for (let i = 0; i < 28; i++) {
      const px = 20 + (i * 137.09) % 350;
      const py = 292 + ((i * 79.1 - t * (4 + i % 5)) % 320 + 320) % 320;
      ctx.globalAlpha = .25 + (1 + Math.sin(t + i)) * .24;
      ctx.fillStyle = i % 3 ? P.amber : P.salmon;
      circle(ctx, px, py, .8 + i % 3 * .45);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.sprite('energy', x, y, 31 + Math.sin(t * 2.1) * 1.8);
  }

  warning(shot, left) {
    const ctx = this.ctx;
    const speed = Math.hypot(shot.vx, shot.vy);
    const vx = shot.vx / speed;
    const vy = shot.vy / speed;
    const x = Math.max(15, Math.min(W - 15, shot.x));
    const y = Math.max(FIELD.top, Math.min(FIELD.bottom, shot.y));
    const alpha = .35 + .58 * (1 - left / RULES.warningTime);
    ctx.strokeStyle = P.salmon;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + vx * 38, y + vy * 38);
    ctx.lineTo(x + vx * 28 - vy * 5, y + vy * 28 + vx * 5);
    ctx.moveTo(x + vx * 38, y + vy * 38);
    ctx.lineTo(x + vx * 28 + vy * 5, y + vy * 28 - vx * 5);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  playfield(game) {
    const ctx = this.ctx;
    const { player, node } = game;
    if (game.phase === 'playing' || game.phase === 'paused') {
      const pulse = this.reduced.matches ? 0 : Math.sin(game.elapsed * 5);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#ffe6a387';
      circle(ctx, node.x, node.y, 18 + pulse * 3);
      ctx.stroke();
      this.sprite('energy', node.x, node.y, 12 + pulse);
    }

    for (const pattern of game.patterns) for (const shot of pattern.shots) this.warning(shot, pattern.left);
    for (const shot of game.projectiles) {
      const streak = ctx.createLinearGradient(shot.x, shot.y, shot.x - shot.vx * .17, shot.y - shot.vy * .17);
      streak.addColorStop(0, '#ff614fa0');
      streak.addColorStop(1, '#ff614f00');
      ctx.strokeStyle = streak;
      ctx.lineWidth = shot.radius * .85;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(shot.x - shot.vx * .17, shot.y - shot.vy * .17);
      ctx.lineTo(shot.x, shot.y);
      ctx.stroke();
      this.sprite('hazard', shot.x, shot.y, shot.radius);
    }
    ctx.lineCap = 'butt';

    for (const dot of this.trail) {
      ctx.globalAlpha = dot.life * 1.5;
      this.sprite('player', dot.x, dot.y, 4 + dot.life * 22);
    }
    ctx.globalAlpha = game.grace && !this.reduced.matches ? .5 + .5 * Math.abs(Math.cos(game.grace * 22)) : 1;
    ctx.strokeStyle = game.grace ? P.salmon : '#aef5ebac';
    ctx.lineWidth = 1.15;
    circle(ctx, player.x, player.y, 15);
    ctx.stroke();
    this.sprite('player', player.x, player.y, 10.5);
    ctx.globalAlpha = 1;

    for (const dot of this.particles) {
      ctx.globalAlpha = Math.min(1, dot.life * 2.3);
      ctx.fillStyle = dot.color;
      circle(ctx, dot.x, dot.y, dot.radius);
      ctx.fill();
    }
    for (const label of this.popups) {
      ctx.globalAlpha = Math.min(1, label.life * 3);
      this.label(label.text, label.x, label.y - 17, label.color, 13);
    }
    if (this.waveFlash > 0) {
      ctx.globalAlpha = Math.min(1, this.waveFlash * 2);
      this.label('WAVE 0' + (game.wave + 1), W / 2, 116, P.white, 13);
    }
    ctx.globalAlpha = 1;
  }

  label(text, x, y, color, size) {
    const ctx = this.ctx;
    ctx.font = '850 ' + size + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#200e1d';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  draw(game, dt) {
    this.advance(dt, game);
    const ctx = this.ctx;
    const height = this.visibleHeight || H;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / height, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, W, height);
    ctx.save();
    ctx.translate(0, this.offsetY || 0);
    if (this.shake > .1) ctx.translate(Math.sin(this.clock * 119) * this.shake, Math.cos(this.clock * 147) * this.shake / 2);
    if (game.phase === 'title') this.title(game.level);
    else {
      this.grid();
      this.playfield(game);
    }
    ctx.restore();
    if (this.flash > 0 && !this.reduced.matches) {
      ctx.fillStyle = 'rgba(255, 54, 73, ' + this.flash * .48 + ')';
      ctx.fillRect(0, 0, W, height);
    }
  }
}
