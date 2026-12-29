import { FIELD, PHYSICS as P } from './config.js';
import { clamp, insideArea, nearestRoute } from './game.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function oval(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function box(ctx, x, y, w, h, radius, color) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = color;
  ctx.fill();
}

function line(ctx, points, color, width) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke();
}

function vertical(ctx, y, end, top, bottom) {
  const gradient = ctx.createLinearGradient(0, y, 0, end);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  return gradient;
}

function plant(ctx, x, y, size, p, random) {
  oval(ctx, x + 4, y + 6, size * 1.38, size * .86, '#143a2d70', -.23);
  for (let i = 0; i < 6; i++) {
    const angle = i / 6 * TAU + random() * .38;
    const dx = Math.cos(angle) * size * .53, dy = Math.sin(angle) * size * .46;
    oval(ctx, x + dx, y + dy, size * .73, size * .43, i % 2 ? p.leaves : p.edge, angle);
    oval(ctx, x + dx * 1.12 - 1, y + dy * 1.12 - 1.5, size * .4, size * .18, p.glint + 'ad', angle);
  }
  oval(ctx, x, y - 1, size * .27, size * .23, '#c1cc78');
}

function drawHazards(ctx, hole, random) {
  for (const { x, y, rx, ry } of hole.sand) {
    oval(ctx, x + 2, y + 4, rx + 3, ry + 3, '#5f663cb0');
    oval(ctx, x, y, rx + 2, ry + 2, '#fce6a5');
    oval(ctx, x, y, rx, ry, vertical(ctx, y - ry, y + ry, '#f7d58b', '#c68d55'));
    for (let i = 0; i < 90; i++) {
      const angle = random() * TAU, radius = Math.sqrt(random()) * .94;
      oval(ctx, x + Math.cos(angle) * rx * radius, y + Math.sin(angle) * ry * radius, 1.2, .6, i % 2 ? '#fff0bcad' : '#b77e4c86', -.25);
    }
  }
  for (const { x, y, rx, ry } of hole.water) {
    oval(ctx, x + 2, y + 4, rx + 6, ry + 5, '#233b36a0');
    oval(ctx, x, y, rx + 5, ry + 4, '#9fd2a5');
    oval(ctx, x, y, rx + 2, ry + 2, '#428c77');
    oval(ctx, x, y, rx, ry, vertical(ctx, y - ry, y + ry, '#72d8d2', '#1a657e'));
  }
  for (const { x, y, w, h } of hole.walls) {
    box(ctx, x + 2, y + 4, w + 2, h + 3, 5, '#183b328c');
    box(ctx, x, y, w, h, 4, vertical(ctx, y, y + h, '#fff1c8', '#948271'));
    box(ctx, x + 2, y + 2, w - 4, h - 6, 3, '#e1cfac');
    const count = Math.round(Math.max(w, h) / 14);
    for (let i = 1; i < count; i++) {
      if (w > h) box(ctx, x + w * i / count, y + 3, 1, h - 7, .5, '#aa9079');
      else box(ctx, x + 3, y + h * i / count, w - 6, 1, .5, '#aa9079');
    }
  }
}

function paintField(ctx, hole) {
  const p = hole.palette;
  const random = randomFrom(hole.seed);
  box(ctx, 14, 14, W - 28, H - 16, 65, '#14262065');
  box(ctx, 11, 8, W - 22, H - 23, 62, vertical(ctx, 16, H, p.rim, p.bark));
  box(ctx, 13, 7, W - 26, H - 29, 60, '#c2ac72');
  box(ctx, 16, 9, W - 32, H - 33, 58, vertical(ctx, 9, H, p.rough, p.edge));

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(17, 10, W - 34, H - 35, 57);
  ctx.clip();
  for (let i = 0; i < 900; i++) {
    const x = 19 + random() * (W - 38), y = 12 + random() * (H - 35);
    oval(ctx, x, y, .65 + random() * 2, .55, i % 3 ? '#defb9b24' : '#071c191f', -.75);
  }

  const inner = hole.route;
  const width = hole.width * 2;
  line(ctx, inner.map(({ x, y }) => ({ x: x + 2, y: y + 5 })), '#142f2c80', width + 14);
  line(ctx, inner, p.edge, width + 12);
  line(ctx, inner, p.shade, width + 7);
  line(ctx, inner, p.light, width + 2);
  line(ctx, inner, vertical(ctx, 40, 500, p.light, p.grass), width);

  // A canvas mask keeps angled mowing stripes within the rounded fairway.
  const stripe = document.createElement('canvas');
  stripe.width = W * 2;
  stripe.height = H * 2;
  const sc = stripe.getContext('2d');
  sc.scale(2, 2);
  sc.save();
  sc.rotate(-.23);
  for (let y = -35; y < H + 100; y += 29) {
    sc.fillStyle = (y + 35) % 58 ? '#3f73392b' : '#dcfd9b1c';
    sc.fillRect(-150, y, W + 300, 29);
  }
  sc.restore();
  sc.globalCompositeOperation = 'destination-in';
  line(sc, inner, '#fff', width - 2);
  ctx.drawImage(stripe, 0, 0, W, H);

  for (let i = 0; i < 820; i++) {
    const x = 20 + random() * (W - 40), y = 10 + random() * (H - 30);
    const distance = nearestRoute(x, y, inner).distance;
    if (distance < hole.width - 2) {
      oval(ctx, x, y, .7 + random() * 1.5, .52, i % 2 ? '#e4ffa039' : '#315b3d23', -.52);
    } else if (distance > hole.width + 16 && x > 35 && x < W - 35 && y > 29 && y < H - 47 && i % 8 === 0) {
      plant(ctx, x, y, 4.5 + random() * 7, p, random);
      if (i % 16 === 0) oval(ctx, x + 6, y - 5, 2, 2, i % 3 ? '#ffcb79' : '#f6efbf');
    }
  }

  const { cup, tee } = hole;
  oval(ctx, cup.x, cup.y, 29, 27, p.green + 'ba');
  oval(ctx, cup.x, cup.y, 21, 20, '#d7ff9b26');
  oval(ctx, tee.x, tee.y, 26, 18, '#b1df8052');
  for (const dx of [-22, 22]) {
    oval(ctx, tee.x + dx, tee.y + 5, 4.8, 3.4, '#234e3867');
    oval(ctx, tee.x + dx, tee.y + 3, 3.8, 2.8, '#f8d897');
  }
  drawHazards(ctx, hole, random);
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const cache = document.createElement('canvas');
  cache.width = W * 2;
  cache.height = H * 2;
  const fieldCtx = cache.getContext('2d');
  const sky = new Image();
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [], ripples = [], popups = [], trail = [];
  let view, oldHole, time = 0, shake = 0, trailTimer = 0;

  function resize(shell) {
    const w = innerWidth, h = innerHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    const rect = shell.getBoundingClientRect();
    const top = h < 460 ? 103 : 111;
    const bottom = h < 460 ? 76 : 94;
    const available = Math.max(60, h - top - bottom);
    const scale = Math.min((rect.width - 8) / W, available / H);
    view = { w, h, dpr, scale, x: rect.left + (rect.width - W * scale) / 2, y: top + (available - H * scale) / 2 };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  function toField(x, y) {
    return { x: (x - view.x) / view.scale, y: (y - view.y) / view.scale };
  }

  function clearEffects() {
    particles.length = ripples.length = popups.length = trail.length = 0;
    shake = 0;
  }

  function event(type, data) {
    if (type === 'start') return clearEffects();
    if (!['shot', 'bounce', 'water', 'cup'].includes(type)) return;
    const water = type === 'water', cup = type === 'cup';
    const colors = water ? ['#a8f5ec', '#5acbd9', '#f3ffef'] : ['#fffce4', '#ffd177', '#c7f58d', '#ffac65'];
    if (!reduceMotion.matches) {
      const count = cup ? 40 : water ? 20 : type === 'shot' ? 11 : 7;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * TAU, v = 20 + Math.random() * (cup ? 145 : 85);
        const life = .34 + Math.random() * (cup ? .83 : .35);
        particles.push({ x: data.x, y: data.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 25,
          life, max: life, size: 1 + Math.random() * 2.4, color: colors[i % colors.length] });
      }
      shake = Math.max(shake, cup || water ? 4 : (data.power ?? 0) * 3);
    }
    ripples.push({ x: data.x, y: data.y, life: cup ? .85 : .5, max: cup ? .85 : .5, water });
    if (cup || water) {
      const bonus = cup ? '+' + data.points + (data.streak > 1 ? ' · ' + data.streak + ' cleared' : '') : '';
      popups.push({ x: data.x, y: data.y, life: 1.55, text: cup ? data.label : '+1 stroke', bonus });
    }
  }

  function advanceEffects(dt, state) {
    shake *= Math.exp(-dt * 18);
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 82;
    }
    for (const list of [ripples, popups, trail]) {
      for (let i = list.length - 1; i >= 0; i--) {
        list[i].life -= dt;
        if (list[i].life <= 0) list.splice(i, 1);
      }
    }
    trailTimer -= dt;
    if (!reduceMotion.matches && state.phase === 'playing' && state.moving && !state.splash && trailTimer <= 0) {
      if (Math.hypot(state.ball.vx, state.ball.vy) > 100) trail.push({ x: state.ball.x, y: state.ball.y, life: .19 });
      trailTimer = .022;
    }
  }

  function drawBackdrop() {
    const { w, h } = view;
    ctx.fillStyle = vertical(ctx, 0, h, '#27395f', '#d0a156');
    ctx.fillRect(0, 0, w, h);
    if (sky.complete && sky.naturalWidth) {
      const scale = Math.max(w / sky.naturalWidth, h / sky.naturalHeight);
      const width = sky.naturalWidth * scale, height = sky.naturalHeight * scale;
      ctx.drawImage(sky, (w - width) / 2, (h - height) / 2, width, height);
    }
    const tint = ctx.createLinearGradient(0, 0, 0, h);
    tint.addColorStop(0, '#0d182a68');
    tint.addColorStop(.51, '#34293d14');
    tint.addColorStop(1, '#182d24d9');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 19; i++) {
      const x = ((i * 97 + Math.sin(time * .7 + i) * 13) % w + w) % w;
      const y = h * (.19 + (i * 37 % 75) / 100) + Math.cos(time + i) * 12;
      ctx.globalAlpha = .24 + Math.sin(time * 1.3 + i) * .19;
      oval(ctx, x, y, 1.5 + i % 3, 1 + i % 2, '#fff0ad');
    }
    ctx.globalAlpha = 1;
  }

  function drawWater(hole) {
    for (const a of hole.water) {
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(a.x, a.y, a.rx - 2, a.ry - 2, 0, 0, TAU);
      ctx.clip();
      for (let i = 0; i < 7; i++) {
        const x = a.x + (((time * 10 + i * 16) % 90) - 45);
        const y = a.y + Math.sin(i * 9.3) * a.ry;
        oval(ctx, x, y, 3 + i % 5 * 2, .9, i % 2 ? '#e1fff28c' : '#9de9e75d', -.12);
      }
      ctx.restore();
    }
  }

  function drawPin(cup) {
    oval(ctx, cup.x + 6, cup.y - 2, 17, 4, '#275b3667', -.26);
    oval(ctx, cup.x, cup.y, 10.5, 9, '#d6e991');
    oval(ctx, cup.x, cup.y + 1, 8.6, 7, '#172d29');
    oval(ctx, cup.x - 1, cup.y + 3, 5.5, 3, '#365346');
    line(ctx, [{ x: cup.x, y: cup.y }, { x: cup.x, y: cup.y - 38 }], '#194339', 3.6);
    line(ctx, [{ x: cup.x - .5, y: cup.y - 2 }, { x: cup.x - .5, y: cup.y - 38 }], '#fdf0bc', 1.5);
    const wave = Math.sin(time * 4) * 3;
    ctx.beginPath();
    ctx.moveTo(cup.x, cup.y - 38);
    ctx.quadraticCurveTo(cup.x + 12, cup.y - 41 + wave, cup.x + 27, cup.y - 31 + wave);
    ctx.quadraticCurveTo(cup.x + 15, cup.y - 21, cup.x, cup.y - 24);
    ctx.fillStyle = vertical(ctx, cup.y - 39, cup.y - 22, '#ffdb8c', '#f37449');
    ctx.fill();
    oval(ctx, cup.x - .4, cup.y - 39, 2.8, 2.5, '#fff2c3');
  }

  function drawAim(ball, aim, hole) {
    if (!aim) return;
    const pull = Math.hypot(aim.x, aim.y);
    if (pull < 1) return;
    const nx = aim.x / pull, ny = aim.y / pull;
    const power = clamp(pull / P.pull, 0, 1);
    const marker = { x: ball.x - nx * power * P.pull, y: ball.y - ny * power * P.pull };
    line(ctx, [marker, ball], '#203a3292', 5);
    line(ctx, [marker, ball], '#ffe0a2c2', 1.4);
    oval(ctx, marker.x, marker.y, 5, 5, '#ffda8b');
    for (let i = 1; i <= 6 + power * 10; i++) {
      const x = ball.x + nx * (10 + i * 8), y = ball.y + ny * (10 + i * 8);
      if (nearestRoute(x, y, hole.route).distance >= hole.width ||
          hole.walls.some((w) => x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h) ||
          hole.water.some((a) => insideArea(x, y, a))) break;
      ctx.globalAlpha = Math.max(.18, .94 - i * .045);
      oval(ctx, x, y, Math.max(1.2, 3.7 - i * .15), Math.max(1.2, 3.7 - i * .15), power > .83 ? '#ffdc92' : '#fffbe6');
    }
    ctx.globalAlpha = 1;
  }

  function drawBall(state, aim) {
    if (state.phase === 'victory' || state.splash) return;
    const { x, y } = state.ball;
    const moving = state.moving && state.phase !== 'title';
    if (!moving && !aim) {
      const pulse = (Math.sin(time * 4) + 1) / 2;
      ctx.beginPath();
      ctx.arc(x, y, 11 + 3 * pulse, 0, TAU);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = '#fff4c6';
      ctx.globalAlpha = .65 - pulse * .29;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    drawAim(state.ball, aim, state.hole);
    oval(ctx, x + 3, y + 4, 7.5, 5, '#18362980', -.2);
    const sheen = ctx.createRadialGradient(x - 2, y - 3, 0, x, y, 7);
    sheen.addColorStop(0, '#ffffff');
    sheen.addColorStop(.55, '#f8f6db');
    sheen.addColorStop(1, '#a6b7a7');
    oval(ctx, x, y, P.ball, P.ball, sheen);
    oval(ctx, x - 2, y - 2.5, 1.65, 1.2, '#fff', -.4);
    oval(ctx, x + 2.8, y + 1.7, .8, .66, '#8ba18d90');
  }

  function drawEffects() {
    for (const t of trail) {
      ctx.globalAlpha = t.life * 2.3;
      oval(ctx, t.x, t.y, 2 + t.life * 13, 2 + t.life * 13, '#fff9d8');
    }
    for (const r of ripples) {
      ctx.globalAlpha = r.life / r.max;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, 6 + (1 - r.life / r.max) * 36, 5 + (1 - r.life / r.max) * 24, 0, 0, TAU);
      ctx.strokeStyle = r.water ? '#bafaed' : '#ffe8a4';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    for (const p of particles) {
      ctx.globalAlpha = p.life / p.max;
      oval(ctx, p.x, p.y, p.size, p.size * .66, p.color, p.x * .04);
    }
    for (const p of popups) {
      ctx.globalAlpha = clamp(p.life * 2, 0, 1);
      ctx.font = '800 20px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      const y = p.y - 36 - (1.55 - p.life) * 23;
      ctx.strokeStyle = '#18332b';
      ctx.fillStyle = '#ffe5a4';
      ctx.strokeText(p.text, p.x, y);
      ctx.fillText(p.text, p.x, y);
      if (p.bonus) {
        ctx.font = '750 12px system-ui';
        ctx.strokeText(p.bonus, p.x, y + 16);
        ctx.fillText(p.bonus, p.x, y + 16);
      }
    }
    ctx.globalAlpha = 1;
  }

  function render(state, aim, dt) {
    if (state.hole !== oldHole) {
      oldHole = state.hole;
      fieldCtx.setTransform(2, 0, 0, 2, 0, 0);
      fieldCtx.clearRect(0, 0, W, H);
      paintField(fieldCtx, state.hole);
    }
    const elapsed = state.phase === 'paused' ? 0 : dt;
    if (!reduceMotion.matches) time += elapsed;
    advanceEffects(elapsed, state);
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    drawBackdrop();
    ctx.translate(view.x, view.y);
    ctx.scale(view.scale, view.scale);
    if (shake > .2) ctx.translate(Math.cos(time * 97) * shake, Math.sin(time * 113) * shake);
    ctx.drawImage(cache, 0, 0, W, H);
    drawWater(state.hole);
    drawPin(state.hole.cup);
    drawEffects();
    drawBall(state, aim);
  }

  return { resize, render, toField, event, clearEffects, sky };
}
