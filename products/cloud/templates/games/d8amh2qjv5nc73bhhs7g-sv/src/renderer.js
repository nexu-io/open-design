import { ENDLESS, HAZARDS, PALETTES, SKINS, STAGES, WORLD } from './config.js';

const W = WORLD.width;
const mod = (value, span) => ((value % span) + span) % span;
const fract = value => value - Math.floor(value);
const hash = value => fract(Math.sin(value * 127.1 + 16.7) * 43758.5453);
const FONT = 'system-ui, sans-serif';

export function loadArt(src) {
  const image = new Image();
  const art = { image, ready: false, failed: false };
  image.addEventListener('load', () => { art.ready = true; }, { once: true });
  image.addEventListener('error', () => { art.failed = true; }, { once: true });
  image.src = src;
  return art;
}

export function createRenderer(canvas, skins) {
  const ctx = canvas.getContext('2d');
  const background = loadArt('./assets/bg.jpg');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const popups = [];
  let height = 800;
  let scale = 1;
  let clock = 0;
  let shake = 0;
  let flash = 0;
  let dust = 0;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(2.5, window.devicePixelRatio || 1);
    if (!rect.width || !rect.height) return;
    canvas.width = Math.round(rect.width * ratio);
    canvas.height = Math.round(rect.height * ratio);
    height = canvas.height / (canvas.width / W);
    scale = canvas.width / W;
  }

  function box(x, y, w, h, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function oval(x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function path(points, fill) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function text(value, x, y, color, font, align = 'center') {
    ctx.fillStyle = color;
    ctx.font = font + ' ' + FONT;
    ctx.textAlign = align;
    ctx.fillText(value, x, y);
  }

  function gradient(y, bottom, ...colors) {
    const fill = ctx.createLinearGradient(0, y, 0, bottom);
    colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
    return fill;
  }

  function scenery(scroll, floor, palette, title) {
    ctx.fillStyle = gradient(0, height, '#183747', palette.sky, '#12383b');
    ctx.fillRect(-14, -14, W + 28, height + 28);
    if (background.ready) {
      const image = background.image;
      const fit = Math.max((W + 18) / image.naturalWidth, (height + 18) / image.naturalHeight);
      const w = image.naturalWidth * fit;
      const h = image.naturalHeight * fit;
      ctx.drawImage(image, (W - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(0, floor, '#10273ade', palette.sky + '77', palette.far + '4d');
    ctx.fillRect(-14, -14, W + 28, height + 28);

    const sunX = title ? 282 : 276;
    const sunY = title ? floor * 0.56 : floor * 0.50;
    const sun = ctx.createRadialGradient(sunX, sunY, 14, sunX, sunY, 128);
    sun.addColorStop(0, palette.warm + '99');
    sun.addColorStop(1, palette.warm + '00');
    oval(sunX, sunY, 128, 128, sun);
    oval(sunX, sunY, 33, 33, palette.warm + 'b8');
    for (let i = 0; i < 5; i++) {
      const y = sunY + 12 + i * 6;
      ctx.fillStyle = palette.sky + '30';
      ctx.fillRect(sunX - 46, y, 92, 1.5);
    }

    skyline(scroll * 0.14, floor - 44, palette.far + '93', palette.warm + '70', 52, 0);
    skyline(scroll * 0.28, floor - 25, palette.near + 'ec', palette.rail + '64', 71, 30);

    for (let i = 0; i < 23; i++) {
      const x = mod(hash(i + 80) * 455 - scroll * (0.17 + hash(i + 2) * 0.25), 430) - 20;
      const y = floor * (0.26 + hash(i + 44) * 0.72);
      const alpha = 0.22 + Math.sin(clock * 1.5 + i) * 0.16;
      ctx.globalAlpha = alpha;
      oval(x, y, i % 4 === 0 ? 2.2 : 1, i % 4 === 0 ? 2.2 : 1, palette.warm);
    }
    ctx.globalAlpha = 1;
  }

  function skyline(scroll, base, fill, light, spacing, seed) {
    const index = Math.floor(scroll / spacing);
    const offset = mod(scroll, spacing);
    for (let i = -1; i <= Math.ceil(W / spacing) + 1; i++) {
      const n = index + i + seed;
      const x = i * spacing - offset;
      const y = base - 20 - hash(n) * 79 - hash(n + 90) * 31;
      const w = spacing * (0.55 + hash(n + 12) * 0.31);
      path([[x, base + 51], [x, y + 9], [x + 7, y + 9], [x + 7, y], [x + w - 8, y],
        [x + w, y + 10], [x + w, base + 51]], fill);
      if (hash(n + 19) > 0.42) {
        ctx.fillStyle = fill;
        ctx.fillRect(x + w * 0.6, y - 14, 2, 15);
        oval(x + w * 0.6 + 1, y - 14, 2, 2, light);
      }
      ctx.fillStyle = light;
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 3; col++) {
          if (hash(n * 15 + row * 3 + col) > 0.44) ctx.fillRect(x + 8 + col * 9, y + 17 + row * 10, 4, 2);
        }
      }
    }
  }

  function bridge(y, scroll, palette) {
    ctx.fillStyle = gradient(y - 48, y + 13, '#112c3760', '#0d3039ca');
    ctx.fillRect(-15, y - 48, W + 30, 61);
    ctx.fillStyle = palette.rail + '73';
    ctx.fillRect(-15, y - 50, W + 30, 2);
    ctx.fillStyle = '#163d46';
    ctx.fillRect(-15, y - 47, W + 30, 4);
    for (let x = -mod(scroll * 0.77, 74); x < W + 35; x += 74) {
      path([[x - 2, y - 48], [x + 4, y - 48], [x + 20, y - 4], [x + 14, y - 4]], '#152d37ee');
      box(x - 5, y - 51, 13, 4, 2, palette.rail + 'b8');
    }
    path([[-14, y], [W + 14, y], [W + 24, y + 46], [-24, y + 46]],
      gradient(y, y + 48, '#587780', '#304954', '#20353e'));
    ctx.fillStyle = palette.rail + 'a8';
    ctx.fillRect(-14, y, W + 28, 1);
    ctx.fillStyle = '#a9d9d65c';
    ctx.fillRect(-14, y + 5, W + 28, 1);
    for (let x = -mod(scroll, 64) - 10; x < W + 40; x += 64) {
      path([[x, y + 7], [x + 1, y + 7], [x + 9, y + 41], [x + 7, y + 41]], '#b3e2d723');
      path([[x + 10, y + 29], [x + 42, y + 29], [x + 44, y + 32], [x + 11, y + 32]], palette.rail + '7d');
    }
    ctx.fillStyle = gradient(y + 45, height + 12, '#112933', '#0b222a', '#091a20');
    ctx.fillRect(-14, y + 45, W + 28, height - y + 68);
    ctx.fillStyle = palette.rail + 'bb';
    ctx.fillRect(-14, y + 45, W + 28, 2);
    for (let x = -mod(scroll, 106) - 10; x < W + 115; x += 106) {
      box(x + 11, y + 58, 51, 3, 1.5, palette.rail + '31');
      box(x + 11, y + 58, 17, 3, 1.5, palette.rail + '8c');
      path([[x + 80, y + 49], [x + 83, y + 49], [x + 65, y + 94], [x + 62, y + 94]], '#6da2a52b');
    }
  }

  function portrait(index, x, y, radius) {
    const skin = SKINS[index];
    const art = skins[index];
    oval(x + 2, y + 5, radius + 4, radius + 4, '#091c29c9');
    oval(x, y, radius + 4, radius + 4, gradient(y - radius, y + radius, '#f7fff6', skin.color, '#243f53'));
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#193744';
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    if (art.ready) {
      const image = art.image;
      const size = Math.min(image.naturalWidth, image.naturalHeight);
      ctx.drawImage(image, (image.naturalWidth - size) / 2, 0, size, size,
        x - radius, y - radius, radius * 2, radius * 2);
    } else if (art.failed) {
      path([[x, y - radius * .63], [x + radius * .63, y], [x, y + radius * .63], [x - radius * .63, y]], skin.color);
      oval(x, y, radius * .18, radius * .18, '#193744');
    }
    ctx.fillStyle = gradient(y - radius, y + radius, '#fff6', '#ffffff00', '#0727304d');
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    ctx.restore();
  }

  function limb(points, line, width) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    ctx.lineTo(...points[1]);
    ctx.lineTo(...points[2]);
    ctx.strokeStyle = '#0a2531';
    ctx.lineWidth = width + 3;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.strokeStyle = line;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function runner(state, x, floor, title) {
    const skin = SKINS[state.skin];
    const sliding = state.slide > 0 && !title;
    const lift = title ? 0 : state.height;
    const stride = Math.sin((title ? clock * 9 : state.distance * .055));
    const swing = title ? (motion.matches ? 0 : stride) : state.jumps ? .62 : stride;
    const size = title ? 1.73 : 1;
    const y = floor - lift;
    oval(x + 4, floor + 5, size * (24 - Math.min(lift / 13, 10)), 6 * size, '#06172064');
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    if (sliding) {
      limb([[-15, -12], [4, -7], [24, -5]], '#71a693', 9);
      box(18, -9, 15, 6, 3, skin.color);
      ctx.save();
      ctx.translate(-7, -13);
      ctx.rotate(.3);
      box(-16, -9, 30, 16, 7, gradient(-10, 9, skin.color, '#3f827b', '#19434e'));
      ctx.restore();
      portrait(state.skin, 12, -16, 13);
    } else {
      const bob = -Math.abs(swing) * 3;
      const shoe = (sign, fill) => {
        const step = swing * sign;
        const toeX = step * 20 + (state.jumps ? sign * 7 : 0);
        const toeY = -3 - Math.max(0, step * 9) - (state.jumps ? 8 : 0);
        limb([[-3, -22 + bob], [step * 15 + 4, -13 + bob], [toeX, toeY]], fill, 8);
        box(toeX - 3, toeY - 2, 13, 6, 3, skin.color);
      };
      shoe(-1, '#315768');
      limb([[1, -32 + bob], [-11 - swing * 9, -22 + bob], [-12 - swing * 18, -29 + bob]], '#46756f', 6);
      shoe(1, '#76b4a3');
      ctx.save();
      ctx.translate(2, -27 + bob);
      ctx.rotate(.32);
      box(-12, -14, 22, 25, 7, gradient(-14, 12, skin.color, '#5eac9a', '#214758'), '#0a2531');
      box(-10, -6, 17, 3, 1.5, '#e8fff7a0');
      ctx.restore();
      limb([[5, -32 + bob], [-2 + swing * 9, -23 + bob], [11 + swing * 15, -26 + bob]], '#91c8b6', 7);
      portrait(state.skin, 8, -43 + bob, title ? 29 : 16);
    }
    ctx.restore();
  }

  function hazard(obstacle, x, y, guide) {
    const { top, bottom, width, color, label } = HAZARDS[obstacle.kind];
    const left = x - width / 2;
    const ceiling = y - top;
    const depth = top - bottom;
    oval(x + 5, y + 5, width * .7, 6, '#06172382');

    if (obstacle.kind === 'S') {
      box(left + width - 2, ceiling - 6, 9, top + 7, 3, gradient(ceiling, y, '#56787f', '#18343e'));
      box(left + width, y - 11, 5, 9, 2, color);
    }
    box(left + 3, ceiling + 3, width + 4, depth, 7, '#0b2331d9');
    box(left, ceiling, width, depth, 6, gradient(ceiling, ceiling + depth, color, '#284d58', '#152d39'), color + '83');
    box(left + 4, ceiling + 4, width - 8, 3, 1.5, '#ffffff92');
    box(left + 4, ceiling + depth - 7, width - 8, 3, 1.5, color);
    const symbol = obstacle.kind === 'S' ? '↓' : obstacle.kind === 'V' ? '↑↑' : '↑';
    text(symbol, x, ceiling + Math.min(depth - 9, 29), '#f4fff7', '900 21px');
    if (obstacle.kind === 'V') {
      for (let i = 0; i < 4; i++) box(left + 8, ceiling + 40 + i * 12, width - 16, 2, 1, color + '96');
    }
    if (!guide) return;
    const tagWidth = label.length * 5.5 + 17;
    box(x - tagWidth / 2, ceiling - 26, tagWidth, 17, 5, '#102a36ed', color + '88');
    text(label, x, ceiling - 14, color, '800 9px');
  }

  function marker(x, y, palette) {
    box(x - 4, y - 114, 8, 115, 3, palette.rail);
    box(x - 44, y - 120, 88, 26, 5, '#112c39', palette.rail);
    text('FINISH', x, y - 102, palette.rail, '850 12px');
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 ? '#122d39' : '#edfdf3';
      ctx.fillRect(x - 8 + (i % 2) * 8, y + Math.floor(i / 2) * 8, 8, 8);
      ctx.fillStyle = i % 2 ? '#edfdf3' : '#122d39';
      ctx.fillRect(x - 8 + ((i + 1) % 2) * 8, y + Math.floor(i / 2) * 8, 8, 8);
    }
  }

  function burst(x, y, color, count) {
    if (motion.matches) return;
    for (let i = 0; i < count; i++) {
      const life = .25 + Math.random() * .47;
      particles.push({ x, y, vx: -120 + Math.random() * 220, vy: -127 + Math.random() * 173,
        life, max: life, color, size: 1.2 + Math.random() * 3.4 });
    }
  }

  function feedback(event, state, points) {
    const y = height - Math.min(151, height * .23);
    const x = WORLD.runnerX;
    const skin = SKINS[state.skin];
    if (event === 'start') {
      particles.length = popups.length = 0;
      dust = shake = flash = 0;
    } else if (event === 'jump' || event === 'double' || event === 'land' || event === 'slide') {
      const color = event === 'slide' ? '#ffc383' : skin.color;
      burst(x, y - state.height, color, event === 'land' ? 6 : 11);
    } else if (event === 'clear' || event === 'win') {
      burst(x + 40, y - 30, '#a3ffcb', event === 'win' ? 36 : 12);
      const label = event === 'win' ? 'FINISH BONUS' : state.combo > 1 ? state.combo + '× COMBO' : 'CLEAN!';
      popups.push({ x: x + 38, y: y - 115, text: '+' + points, label, life: 1.03 });
    } else if (event === 'crash') {
      shake = motion.matches ? 0 : .28;
      flash = motion.matches ? 0 : .24;
      burst(x + 20, y - 26, '#ff9b81', 28);
    }
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 275 * dt;
      ctx.globalAlpha = p.life / p.max;
      oval(p.x, p.y, p.size, p.size, p.color);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) { popups.splice(i, 1); continue; }
      if (!motion.matches) p.y -= dt * 43;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      box(p.x - 45, p.y - 25, 90, 33, 8, '#0b2932e8');
      text(p.text, p.x, p.y - 9, '#b7ffcf', '900 16px');
      text(p.label, p.x, p.y + 2, '#e8fff4', '800 8px');
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, dt) {
    const title = state.phase === 'title';
    const paused = state.phase === 'paused';
    if (!paused) clock += dt;
    const course = STAGES[state.stage] ?? ENDLESS;
    const palette = PALETTES[course.palette];
    const y = title ? height * (height < 710 ? .63 : .657) : height - Math.min(151, height * .23);
    const scroll = title ? (motion.matches ? 0 : clock * 68) : state.distance;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.save();
    if (shake > 0) {
      shake = Math.max(0, shake - dt);
      ctx.translate(Math.sin(clock * 95) * shake * 24, Math.cos(clock * 126) * shake * 16);
    }
    scenery(scroll, y, palette, title);
    bridge(y, scroll, palette);
    if (title) {
      const x = W * .55;
      path([[x - 132, y - 16], [x + 53, y - 109], [x + 93, y - 110], [x - 105, y - 20]], palette.rail + '34');
      path([[x - 117, y - 12], [x + 59, y - 80], [x + 71, y - 81], [x - 107, y - 11]], '#dcffee63');
      runner(state, x, y, true);
    } else {
      for (const obstacle of state.obstacles) {
        const x = WORLD.runnerX + obstacle.x - state.distance;
        if (x > -55 && x < W + 55) hazard(obstacle, x, y, !obstacle.cleared && x > WORLD.runnerX + 25);
      }
      const endX = WORLD.runnerX + state.finish - state.distance;
      if (endX > -55 && endX < W + 55) marker(endX, y, palette);
      if (state.phase === 'playing' && !state.jumps) {
        dust += dt;
        if (dust >= .055) {
          burst(WORLD.runnerX - 17, y, state.slide > 0 ? '#ffc38f' : palette.rail, state.slide > 0 ? 4 : 1);
          dust = 0;
        }
      }
      runner(state, WORLD.runnerX, y, false);
    }
    effects(paused ? 0 : dt);
    ctx.restore();
    if (flash > 0) {
      flash = Math.max(0, flash - dt);
      ctx.fillStyle = 'rgba(255,118,91,' + flash * 1.6 + ')';
      ctx.fillRect(0, 0, W, height);
    }
  }

  return { draw, feedback, resize };
}
