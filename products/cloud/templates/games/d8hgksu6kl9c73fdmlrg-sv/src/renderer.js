import { COLORS, FIELD, RULES } from './config.js';

const { width, height } = FIELD;
const { ink, white, lime, cyan, violet, rose, amber } = COLORS;
const TAU = Math.PI * 2;

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function ring(ctx, x, y, radius, color, line = 1, start = 0, end = TAU) {
  ctx.beginPath();
  ctx.arc(x, y, radius, start, end);
  ctx.lineWidth = line;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function gradient(ctx, y1, y2, ...colors) {
  const paint = ctx.createLinearGradient(0, y1, 0, y2);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function glow(ctx, x, y, size, color) {
  const paint = ctx.createRadialGradient(x, y, 0, x, y, size);
  paint.addColorStop(0, color);
  paint.addColorStop(1, 'transparent');
  ctx.fillStyle = paint;
  ctx.fillRect(x - size, y - size, size * 2, size * 2);
}

function ship(ctx, x, y, scale, angle, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  glow(ctx, 0, 16, 33, '#9eff7460');
  const flame = 29 + Math.sin(time * 37) * 5;
  polygon(ctx, [[-8, 12], [8, 12], [0, flame]], gradient(ctx, 12, flame, white, lime, '#a1ff4b00'));
  ctx.shadowColor = '#020410';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 4;
  const wing = [[0, -27], [9, -9], [23, 8], [21, 19], [8, 13], [0, 18], [-8, 13], [-21, 19], [-23, 8], [-9, -9]];
  polygon(ctx, wing, gradient(ctx, -27, 19, '#effbff', '#7c9bfa', '#1b235b'), '#b2c7ff');
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  polygon(ctx, [[-21, 15], [-14, 0], [-7, -6], [-9, 10]], '#273869');
  polygon(ctx, [[21, 15], [14, 0], [7, -6], [9, 10]], '#5268ba');
  polygon(ctx, [[0, -29], [8, -6], [6, 11], [0, 16], [-6, 11], [-8, -6]], gradient(ctx, -29, 16, white, lime, '#639315'), '#edffa5');
  polygon(ctx, [[0, -17], [4, -5], [0, 4], [-4, -5]], gradient(ctx, -17, 4, '#eefaff', '#4f70af', '#10142d'));
  polygon(ctx, [[-20, 10], [-12, 5], [-15, 12]], cyan);
  polygon(ctx, [[20, 10], [12, 5], [15, 12]], cyan);
  ctx.restore();
}

function enemySprite(ctx, enemy) {
  const { type, x, y, angle } = enemy;
  const tint = type === 'sweeper' ? violet : type === 'lancer' ? amber : rose;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle + Math.PI / 2);
  ctx.shadowColor = tint;
  ctx.shadowBlur = 12;
  if (type === 'bolt') {
    ctx.fillStyle = tint;
    ctx.beginPath();
    ctx.ellipse(0, 2, 4, 9, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = white;
    ctx.fillRect(-1, -3, 2, 6);
  } else {
    const body = type === 'lancer'
      ? [[0, -17], [12, 10], [3, 8], [0, 13], [-3, 8], [-12, 10]]
      : [[0, -13], [7, -8], [12, -10], [16, 5], [10, 11], [0, 6], [-10, 11], [-16, 5], [-12, -10], [-7, -8]];
    polygon(ctx, body, gradient(ctx, -14, 12, tint, '#43224f', ink), tint);
    ctx.shadowBlur = 0;
    polygon(ctx, [[0, -8], [4, -1], [0, 5], [-4, -1]], tint);
    ctx.fillStyle = white;
    ctx.fillRect(-1, -5, 2, 4);
  }
  ctx.restore();
}

function bossSprite(ctx, boss, time) {
  const { x, y, fireIn, flash } = boss;
  ctx.save();
  ctx.translate(x, y);
  const tint = boss.fan > 3 ? violet : rose;
  glow(ctx, 0, 0, 78, tint + '48');
  ring(ctx, 0, 0, 52, tint + '9c', 1.5, time, time + 1.8);
  ring(ctx, 0, 0, 52, tint + '9c', 1.5, time + Math.PI, time + Math.PI + 1.8);
  if (fireIn < 0.72) ring(ctx, 0, 0, 59 + fireIn * 22, tint, 2);
  ctx.shadowColor = tint;
  ctx.shadowBlur = 14;
  polygon(ctx, [[0, -32], [21, -21], [49, -25], [40, 14], [18, 28], [0, 40], [-18, 28], [-40, 14], [-49, -25], [-21, -21]],
    flash > 0 ? white : gradient(ctx, -32, 40, '#c4b7ff', '#5a2a6b', '#171731'), tint);
  ctx.shadowBlur = 0;
  for (const sign of [-1, 1]) {
    polygon(ctx, [[18 * sign, -15], [41 * sign, -19], [31 * sign, 10], [18 * sign, 19]], '#262448');
    polygon(ctx, [[24 * sign, -8], [38 * sign, -13], [31 * sign, 4]], tint);
  }
  polygon(ctx, [[0, -22], [15, 9], [0, 28], [-15, 9]], gradient(ctx, -22, 28, white, tint, '#783a8d'));
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  backdrop.width = width * 2;
  backdrop.height = height * 2;
  const bg = backdrop.getContext('2d');
  bg.scale(2, 2);
  const background = new Image();
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const popups = [];
  const specks = Array.from({ length: 44 }, (_, i) => ({
    x: i * 137.53 % width, y: i * 97.91 % height, speed: 12 + i % 6 * 8,
  }));
  let time = 0;
  let shake = 0;
  let flare = 0;
  let banner = null;
  let scaleX = 1;
  let scaleY = 1;

  function paintBackdrop() {
    bg.fillStyle = gradient(bg, 0, height, '#1b1e35', '#0a1221', '#0c151f');
    bg.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const cover = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * cover;
      const h = background.naturalHeight * cover;
      bg.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    }
    bg.fillStyle = gradient(bg, 0, height, '#100f21bd', '#0c112958', '#080c18ec');
    bg.fillRect(0, 0, width, height);
    glow(bg, 225, 334, 210, '#6c53d731');
    glow(bg, 208, 501, 145, '#6ac29616');
  }

  paintBackdrop();
  background.onload = paintBackdrop;
  background.src = './assets/bg.jpg';

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(bounds.width * density));
    canvas.height = Math.max(1, Math.round(bounds.height * density));
    scaleX = canvas.width / width;
    scaleY = canvas.height / height;
  }

  function reset() {
    particles.length = 0;
    popups.length = 0;
    shake = 0;
    flare = 0;
    banner = null;
  }

  const effects = {
    orb: [lime, 12, 86, 0],
    charged: [lime, 24, 120, 2],
    burst: [rose, 14, 137, 1],
    hit: [rose, 26, 164, 8],
    super: [lime, 42, 250, 9],
    bossHit: [violet, 30, 204, 9],
    clear: [lime, 32, 192, 4],
    loss: [rose, 32, 190, 7],
    win: [lime, 32, 190, 4],
  };

  function effect({ type, x, y, label }) {
    if (type === 'stage' || type === 'clear') {
      banner = { label, life: type === 'stage' ? 1.15 : 1.6 };
      if (type === 'stage') return;
    }
    const spec = effects[type];
    if (!spec) return;
    const [color, count, speed, impulse] = spec;
    shake = Math.max(shake, impulse);
    if (type === 'super' || type === 'hit') flare = 0.24;
    if (label && type !== 'clear') popups.push({ x, y: y - 12, label, color, life: 0.85 });
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const rate = speed * (0.3 + Math.random() * 0.7);
      particles.push({ x, y, vx: Math.cos(angle) * rate, vy: Math.sin(angle) * rate, life: 0.3 + Math.random() * 0.45, color });
    }
    if (particles.length > 260) particles.splice(0, particles.length - 260);
  }

  function atmosphere() {
    for (const [i, star] of specks.entries()) {
      const y = (star.y + time * star.speed) % height;
      ctx.fillStyle = i % 4 === 0 ? '#b8beff6b' : '#9ad7f739';
      ctx.fillRect(star.x, y, i % 4 === 0 ? 1.6 : 1, i % 4 === 0 ? 4 : 2);
    }
  }

  function idleScene() {
    const x = width / 2;
    const y = 375;
    glow(ctx, x, y, 130, '#503edc55');
    glow(ctx, x, y + 24, 82, '#9dff582e');
    ring(ctx, x, y, 110, '#ada0ff50');
    ring(ctx, x, y, 91, '#ada0ff35');
    ring(ctx, x, y, 73, '#c8ff7045');
    ring(ctx, x, y, 110, '#b9aaffdb', 2, -2.82, -2.2);
    ring(ctx, x, y, 110, '#b9aaffdb', 2, 0.12, 0.78);
    ring(ctx, x, y, 91, '#dfff74ce', 2, time * 0.8, time * 0.8 + 0.84);
    for (let i = 0; i < 40; i += 1) {
      const angle = i / 40 * TAU;
      const inner = i % 5 === 0 ? 117 : 120;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(angle) * inner, y + Math.sin(angle) * inner);
      ctx.lineTo(x + Math.cos(angle) * 124, y + Math.sin(angle) * 124);
      ctx.strokeStyle = i % 5 === 0 ? '#d4c5ff9c' : '#c1b2ff3d';
      ctx.stroke();
    }
    for (const [i, angle] of [-2.65, -0.55, 2.37].entries()) {
      const radius = 119 + Math.sin(time * 1.5 + i) * 7;
      enemySprite(ctx, {
        x: x + Math.cos(angle) * radius, y: y + Math.sin(angle) * radius,
        angle: angle + Math.PI, type: ['seeker', 'lancer', 'sweeper'][i],
      });
    }
    ship(ctx, x, y - 5 + Math.sin(time * 2.5) * 4, 2.05, 0.27 + Math.sin(time * 1.6) * 0.07, time);
  }

  function arena(game) {
    const { player, orbs, hostiles, boss, pulse, shield, immunity, elapsed } = game;
    for (const orb of orbs) {
      const float = Math.sin(time * 5 + orb.x) * 2;
      ctx.save();
      if (orb.life < 2) ctx.globalAlpha = 0.52 + Math.sin(time * 20) * 0.35;
      glow(ctx, orb.x, orb.y, 25, '#beff7060');
      ring(ctx, orb.x, orb.y, 14 + Math.sin(time * 5 + orb.x) * 2, '#d8ff646b');
      ctx.translate(orb.x, orb.y + float);
      polygon(ctx, [[0, -9], [7, 0], [0, 9], [-7, 0]], gradient(ctx, -9, 9, white, lime, '#4b8b28'), '#e8ffaa');
      ctx.restore();
    }
    if (boss) bossSprite(ctx, boss, time);
    for (const enemy of hostiles) enemySprite(ctx, enemy);
    if (game.phase !== 'gameover') {
      ctx.save();
      if (immunity > 0 && elapsed > 1.5 && !reduced.matches) ctx.globalAlpha = 0.6 + Math.sin(time * 22) * 0.33;
      ship(ctx, player.x, player.y, 0.78, player.tilt, time);
      ctx.restore();
    }
    if (shield > 0) {
      glow(ctx, player.x, player.y, 43, '#a9ff6850');
      ring(ctx, player.x, player.y, 26, lime, 1.4, time * 2, time * 2 + 5.3);
    }
    if (pulse) {
      const opacity = 1 - pulse.radius / RULES.shockRadius;
      ctx.save();
      ctx.globalAlpha = opacity;
      ring(ctx, pulse.x, pulse.y, pulse.radius, lime, 5 + opacity * 6);
      ring(ctx, pulse.x, pulse.y, Math.max(0, pulse.radius - 13), white, 2);
      ctx.restore();
    }
  }

  function drawEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const particle = particles[i];
      particle.life -= dt;
      if (particle.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      ctx.globalAlpha = Math.min(1, particle.life * 2);
      ctx.fillStyle = particle.color;
      ctx.fillRect(particle.x, particle.y, 2.5, 2.5);
    }
    ctx.textAlign = 'center';
    ctx.font = '800 17px system-ui';
    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const popup = popups[i];
      popup.life -= dt;
      if (popup.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      popup.y -= dt * 39;
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.label, popup.x, popup.y);
    }
    ctx.globalAlpha = 1;
    if (banner && banner.life > 0) {
      banner.life -= dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, banner.life * 3));
      ctx.fillStyle = '#101422e8';
      ctx.fillRect(52, 306, 328, 73);
      ctx.fillStyle = lime;
      ctx.fillRect(52, 306, 328, 1);
      ctx.font = '800 23px system-ui';
      ctx.fillStyle = white;
      ctx.fillText(banner.label.toUpperCase(), width / 2, 351, 304);
      ctx.globalAlpha = 1;
    }
  }

  function draw(game, dt) {
    const frozen = game.phase === 'paused';
    const motion = reduced.matches ? 0 : dt;
    if (!frozen) time += motion;
    shake = Math.max(0, shake - dt * 32);
    flare = Math.max(0, flare - dt);
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.drawImage(backdrop, 0, 0, width, height);
    atmosphere();
    ctx.save();
    if (shake && motion) ctx.translate(Math.sin(time * 99) * shake, Math.cos(time * 77) * shake * 0.6);
    if (game.phase === 'title') idleScene();
    else if (game.player) arena(game);
    drawEffects(frozen ? 0 : dt);
    ctx.restore();
    if (flare && motion) {
      ctx.fillStyle = 'rgba(213,255,136,' + flare * 0.4 + ')';
      ctx.fillRect(0, 0, width, height);
    }
  }

  return { resize, reset, effect, draw };
}
