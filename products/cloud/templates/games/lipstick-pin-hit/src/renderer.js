import { MUZZLE, PIN_TIP, RADIUS, TAU, WIDTH, stages } from './config.js';

const X = WIDTH / 2;
const gold = '#ffd799';
const pearl = '#fff0db';
const confetti = [gold, '#ffabc3', '#fff1ce', '#ec5784', '#cba0ff'];

function gradient(ctx, x1, y1, x2, y2, stops) {
  const fill = ctx.createLinearGradient(x1, y1, x2, y2);
  stops.forEach(([position, color]) => fill.addColorStop(position, color));
  return fill;
}

function disk(ctx, x, y, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function ring(ctx, radius, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.stroke();
}

function sparkle(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * 0.16, y, x + size, y);
  ctx.quadraticCurveTo(x, y + size * 0.16, x, y + size);
  ctx.quadraticCurveTo(x - size * 0.16, y, x - size, y);
  ctx.quadraticCurveTo(x, y - size * 0.16, x, y - size);
  ctx.fill();
}

function lipstick(ctx, palette, blocked) {
  const metal = gradient(ctx, -8, 0, 8, 0, [
    [0, '#572230'], [0.23, '#ffc780'], [0.39, '#fff0c6'],
    [0.56, '#bf764c'], [0.83, '#f5b57a'], [1, '#562332'],
  ]);
  const shell = gradient(ctx, -8, 0, 8, 0, [
    [0, '#170c1b'], [0.24, '#4d2942'], [0.39, '#79506a'],
    [0.49, '#49253d'], [0.82, '#1b0c23'], [1, '#34152b'],
  ]);
  ctx.save();
  ctx.shadowColor = '#20091f';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = blocked ? shell : gradient(ctx, -6, 0, 6, 0, [
    [0, palette.dark], [0.3, palette.light], [0.51, palette.color], [1, palette.dark],
  ]);
  ctx.beginPath();
  ctx.moveTo(-6, 29);
  ctx.lineTo(-6, blocked ? 8 : 3);
  ctx.quadraticCurveTo(-6, -2, 0, 1);
  ctx.lineTo(5, blocked ? 7 : 10);
  ctx.quadraticCurveTo(6, 12, 6, 17);
  ctx.lineTo(6, 29);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = shell;
  ctx.beginPath();
  ctx.roundRect(-8, 24, 16, 28, [2, 2, 4, 4]);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = metal;
  ctx.fillRect(-7.3, 21, 14.6, 9);
  ctx.fillStyle = blocked ? '#946a84' : palette.light;
  ctx.fillRect(-5, 33, 1.2, 14);
  ctx.fillStyle = '#e1a571';
  ctx.fillRect(-7, 47, 14, 1);
  ctx.restore();
}

function makeWheel(palette) {
  const sprite = document.createElement('canvas');
  const bound = 234;
  sprite.width = sprite.height = bound * 2;
  const ctx = sprite.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(bound / 2, bound / 2);
  const edge = gradient(ctx, -77, -90, 84, 97, [
    [0, '#6d2739'], [0.16, '#e4966e'], [0.27, pearl], [0.41, '#a55440'],
    [0.6, gold], [0.76, '#843e40'], [0.92, '#e9a47a'], [1, '#542138'],
  ]);
  ctx.shadowColor = '#150514';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  disk(ctx, 0, 3, RADIUS, '#632e38');
  ctx.shadowColor = 'transparent';
  disk(ctx, 0, 0, RADIUS, edge);
  disk(ctx, 0, 0, 92, '#45192e');
  disk(ctx, 0, 0, 89, edge);
  const glaze = ctx.createRadialGradient(-35, -48, 5, 0, 4, 100);
  glaze.addColorStop(0, palette.light);
  glaze.addColorStop(0.37, palette.color);
  glaze.addColorStop(0.77, palette.dark);
  glaze.addColorStop(1, palette.ink);
  disk(ctx, 0, 0, 86, glaze);
  ring(ctx, 82, '#ffe1bc78');
  ring(ctx, 74, '#ffdfbc40');
  ring(ctx, 63, '#3b10235e');
  for (let i = 0; i < 48; i += 1) {
    const angle = i * TAU / 48;
    const x = Math.cos(angle);
    const y = Math.sin(angle);
    ctx.strokeStyle = i % 4 === 0 ? '#ffdfb9be' : '#ffdfb957';
    ctx.beginPath();
    ctx.moveTo(x * (i % 4 === 0 ? 76 : 78), y * (i % 4 === 0 ? 76 : 78));
    ctx.lineTo(x * 81, y * 81);
    ctx.stroke();
    ctx.save();
    ctx.rotate(angle);
    ctx.fillStyle = i % 2 === 0 ? '#ffd49b13' : '#310b2224';
    ctx.beginPath();
    ctx.moveTo(33, 0);
    ctx.lineTo(63, -4);
    ctx.lineTo(68, 0);
    ctx.lineTo(63, 4);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = edge;
  ctx.beginPath();
  ctx.roundRect(-23, -23, 46, 46, 9);
  ctx.fill();
  ctx.fillStyle = palette.ink;
  ctx.beginPath();
  ctx.roundRect(-20, -20, 40, 40, 7);
  ctx.fill();
  ctx.restore();
  sparkle(ctx, 0, 0, 19, gold);
  disk(ctx, 0, 0, 2.6, pearl);
  for (let i = 0; i < 4; i += 1) {
    ctx.rotate(TAU / 4);
    disk(ctx, 0, 49, 3.2, '#421226');
    disk(ctx, 0, 48.3, 2, gold);
  }
  return sprite;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const photo = new Image();
  photo.src = './assets/bg.jpg';
  const backdrop = document.createElement('canvas');
  const background = backdrop.getContext('2d');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const wheels = new Map();
  const particles = [];
  const popups = [];
  let height = 740;
  let scale = 1;
  let wheelY = 220;
  let clock = 0;
  let shake = 0;
  let flash = 0;
  let recoil = 0;
  let failedTip = null;
  let backgroundReady = false;

  function paintBackdrop() {
    const loaded = photo.complete && photo.naturalWidth > 0;
    if (loaded) {
      const factor = Math.max(WIDTH / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * factor;
      const h = photo.naturalHeight * factor;
      background.drawImage(photo, (WIDTH - w) / 2, (height - h) / 2, w, h);
    }
    background.fillStyle = gradient(background, 0, 0, WIDTH, height, [
      [0, loaded ? '#1b1026f2' : '#241025'], [0.37, loaded ? '#4b172dec' : '#512037'],
      [0.76, loaded ? '#271023f7' : '#301226'], [1, '#190e1f'],
    ]);
    background.fillRect(0, 0, WIDTH, height);
    const light = background.createRadialGradient(X, height * 0.29, 12, X, height * 0.29, WIDTH * 0.68);
    light.addColorStop(0, '#d7547747');
    light.addColorStop(1, '#d7547700');
    background.fillStyle = light;
    background.fillRect(0, 0, WIDTH, height);

    // A fine-grained finish keeps the gradient from looking flat, including without the photo.
    for (let i = 0; i < 6100; i += 1) {
      const x = ((i * 93.27) % WIDTH);
      const y = ((i * i * 161.13) % height);
      background.fillStyle = i % 2 ? '#ffe5da11' : '#12071827';
      background.fillRect(x, y, 0.8, 0.8);
    }
    backgroundReady = true;
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(bounds.width * density));
    canvas.height = Math.max(1, Math.round(bounds.height * density));
    scale = canvas.width / WIDTH;
    height = canvas.height / scale;
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    background.setTransform(scale, 0, 0, scale, 0, 0);
    backgroundReady = false;
  }

  photo.addEventListener('load', () => { backgroundReady = false; });

  function burst(y, amount, color) {
    const count = reducedMotion.matches ? Math.min(8, amount) : amount;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 55 + Math.random() * 165;
      const life = 0.33 + Math.random() * 0.58;
      particles.push({
        x: X, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: 1.4 + Math.random() * 3.8, life, duration: life,
        color: color || confetti[i % confetti.length],
      });
    }
  }

  function onEvent(type, data, palette) {
    switch (type) {
      case 'shoot':
        recoil = 1;
        break;
      case 'stick':
        burst(wheelY + RADIUS, 22, palette.light);
        popups.push({
          text: data.combo > 1 ? `+${data.points}  ·  ${data.combo}× COMBO` : `+${data.points}`,
          y: wheelY + RADIUS + 27, life: 0.8,
        });
        shake = 2;
        break;
      case 'clash':
        burst(wheelY + data.tip, 38, '#ff647f');
        shake = 10;
        flash = 0.65;
        failedTip = data.tip;
        break;
      case 'clear':
        burst(wheelY + RADIUS * 0.6, 42);
        flash = 0.24;
        break;
      case 'victory':
        for (const offset of [-60, 0, 60]) burst(wheelY + offset, 39);
        flash = 0.47;
        break;
      case 'round':
        failedTip = null;
        shake = 0;
        recoil = 0;
        break;
    }
  }

  function decorations(state, title) {
    ctx.strokeStyle = '#ffd8ab30';
    ctx.lineWidth = 0.7;
    const top = Math.max(63, wheelY - 151);
    const bottom = Math.min(height - 36, wheelY + (title ? 129 : 258));
    for (const x of [24, WIDTH - 24]) {
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      sparkle(ctx, x, top, 4, '#ffd89cbb');
      sparkle(ctx, x, bottom, 4, '#ffd89cbb');
    }
    for (let i = 0; i < 26; i += 1) {
      const angle = i * 2.39996;
      const radius = 112 + (i % 5) * 10;
      const alpha = 0.16 + (Math.sin(clock * 1.35 + i * 2.1) + 1) * 0.27;
      ctx.globalAlpha = alpha;
      sparkle(ctx, X + Math.cos(angle) * radius, wheelY + Math.sin(angle) * radius * 0.88,
        i % 6 ? 1.8 : 5, i % 3 ? gold : stages[state.stage].palette.light);
    }
    ctx.globalAlpha = 1;
  }

  function drawWheel(state, palette, title) {
    ctx.save();
    ctx.translate(X, wheelY);
    ctx.strokeStyle = '#ffd6a73a';
    ctx.lineWidth = 1;
    ctx.setLineDash([1, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, 151, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    if (!wheels.has(palette)) wheels.set(palette, makeWheel(palette));
    ctx.rotate(state.angle);
    ctx.drawImage(wheels.get(palette), -117, -117, 234, 234);

    const pins = title ? [
      { angle: 0.22 }, { angle: 1.58 }, { angle: 2.7 },
      { angle: 3.73 }, { angle: 4.62 }, { angle: 5.62 },
    ] : state.pins;
    for (const pin of pins) {
      ctx.save();
      ctx.rotate(pin.angle - Math.PI / 2);
      ctx.translate(0, PIN_TIP);
      lipstick(ctx, palette, pin.obstacle);
      ctx.restore();
    }
    ctx.restore();

    ctx.save();
    ctx.translate(X - 59, wheelY - 57);
    const shimmer = reducedMotion.matches ? 0.65 : 0.65 + Math.sin(clock * 1.6) * 0.3;
    ctx.globalAlpha = shimmer;
    sparkle(ctx, 0, 0, 13, pearl);
    sparkle(ctx, 116, 103, 6, gold);
    ctx.restore();
  }

  function drawLauncher(state, palette) {
    const active = state.remaining > 0 && state.phase !== 'gameover';
    const base = wheelY + MUZZLE + 41;
    ctx.strokeStyle = '#ffcb9a55';
    ctx.setLineDash([2, 7]);
    ctx.beginPath();
    ctx.moveTo(X, wheelY + RADIUS + 8);
    ctx.lineTo(X, wheelY + MUZZLE - 9);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.save();
    ctx.translate(X, base);
    ctx.scale(1, 0.39);
    disk(ctx, 0, 0, 27, '#1d0d205c');
    ring(ctx, 27, '#ffda9866');
    ring(ctx, 34, '#ffda983b');
    ctx.restore();

    const tip = state.shot?.tip ?? failedTip ?? MUZZLE + recoil * 8;
    if (active || failedTip !== null) {
      ctx.save();
      ctx.translate(X, wheelY + tip);
      if (failedTip !== null) ctx.rotate(-0.48);
      if (state.shot) {
        ctx.fillStyle = gradient(ctx, 0, 15, 0, 66, [[0, '#ffc5b685'], [1, '#ff84ac00']]);
        ctx.fillRect(-2.5, 15, 5, 51);
      }
      lipstick(ctx, palette, false);
      ctx.restore();
    }
  }

  function drawEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 115 * dt;
      ctx.globalAlpha = p.life / p.duration;
      sparkle(ctx, p.x, p.y, p.size, p.color);
    }
    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      p.y -= dt * 42;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.font = '700 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#391229';
      ctx.lineWidth = 4;
      ctx.strokeText(p.text, X, p.y);
      ctx.fillStyle = pearl;
      ctx.fillText(p.text, X, p.y);
    }
    ctx.globalAlpha = 1;
  }

  function render(state, dt) {
    const title = state.phase === 'title';
    const moving = !reducedMotion.matches;
    const palette = stages[state.stage].palette;
    if (moving) clock += dt;
    wheelY = height * (title ? 0.272 : 0.355);
    if (!backgroundReady) paintBackdrop();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(backdrop, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    shake = Math.max(0, shake - dt * 32);
    flash = Math.max(0, flash - dt * 1.9);
    recoil = Math.max(0, recoil - dt * 5);
    ctx.save();
    if (moving && shake > 0) ctx.translate(Math.sin(clock * 88) * shake, Math.cos(clock * 107) * shake * 0.59);
    decorations(state, title);
    if (!title) drawLauncher(state, palette);
    drawWheel(state, palette, title);
    drawEffects(state.phase === 'paused' ? 0 : dt);
    ctx.restore();
    if (flash > 0 && moving) {
      ctx.fillStyle = `rgba(255,159,174,${flash * 0.25})`;
      ctx.fillRect(0, 0, WIDTH, height);
    }
  }

  function reset() {
    particles.length = popups.length = 0;
    failedTip = null;
    shake = flash = recoil = 0;
  }

  resize();
  return { render, resize, onEvent, reset };
}
