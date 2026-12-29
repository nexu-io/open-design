import { HEIGHT, WIDTH, heroes, palette, stages } from './config.js';

const TAU = Math.PI * 2;
const metal = ['#e0f5fe', '#607c98', '#24364d', '#10202f'];
const darkMetal = ['#536982', '#27374c', '#142236', '#0a1423'];

function gradient(ctx, x, y, ex, ey, ...colors) {
  const paint = ctx.createLinearGradient(x, y, ex, ey);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function poly(ctx, points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function orb(ctx, x, y, r, color, alpha = 1) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  const light = ctx.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, color);
  light.addColorStop(1, color + '00');
  ctx.fillStyle = light;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

function armor(ctx, color, role, portrait) {
  // Layered original armor silhouettes. The same suits appear in the title and in combat.
  const side = role === 'Volt' ? 44 : role === 'Bulwark' ? 53 : 39;
  const edge = '#a9c9e17d';
  const shell = gradient(ctx, -38, -44, 41, 68, ...metal);
  const joints = gradient(ctx, -24, -13, 31, 86, ...darkMetal);
  const enamel = gradient(ctx, -28, -44, 38, 35, '#effaff', color, '#25364e');
  if (!portrait) {
    orb(ctx, 0, 61, 56, color, .50);
    poly(ctx, [-29, 37, -14, 38, -23, 98, -39, 65], enamel);
    poly(ctx, [15, 38, 30, 37, 40, 64, 24, 98], enamel);
  }
  ctx.lineWidth = 1.5;
  poly(ctx, [-31,-14, -side-16,5, -side-24,61, -side-10,100, -36,85, -30,36,
    30,36, 36,85, side+10,100, side+24,61, side+16,5, 31,-14], joints, edge);
  poly(ctx, [-23,-19, 23,-19, 46,17, 37,54, 24,107, -23,107, -37,54, -46,17], joints, edge);
  for (const sign of [-1, 1]) {
    ctx.save();
    ctx.scale(sign, 1);
    poly(ctx, [29,-9, side+12,-3, side+25,16, side+15,39, 44,31, 34,16], shell, edge);
    poly(ctx, [40,-3, side+9,1, side+18,14, 45,12], enamel);
    poly(ctx, [54,42, side+21,49, side+17,74, 42,79, 40,65], shell, edge);
    poly(ctx, [7,24, 39,13, 32,45, 15,57, 5,47], shell, edge);
    poly(ctx, [10,31, 33,20, 27,32, 13,42], enamel);
    poly(ctx, [6,58, 25,54, 20,71, 7,76], shell);
    ctx.restore();
  }
  orb(ctx, 0, 40, 38, color, .55);
  poly(ctx, [0,24, 13,37, 9,51, 0,58, -9,51, -13,37], enamel, edge);
  poly(ctx, [0,31, 5,40, 0,48, -5,40], palette.white);
  const horn = role === 'Prism' ? -66 : -47;
  poly(ctx, [-31,-35, -34,horn, -17,-49, 0,-57, 18,-49, 34,horn, 31,-35,
    28,-5, 15,18, -15,18, -28,-5], shell, edge);
  poly(ctx, [-25,-30, -17,-43, 0,-48, 17,-43, 25,-30, 20,-14, 0,-8, -20,-14], joints);
  poly(ctx, [-26,-30, -10,-24, 0,-29, 10,-24, 26,-30, 20,-16, 0,-11, -20,-16], enamel);
  poly(ctx, [-19,-25, 0,-21, 19,-25, 15,-20, 0,-16, -15,-20], palette.white);
  poly(ctx, [-18,-9, 0,-5, 18,-9, 12,7, 0,12, -12,7], joints, edge);
  poly(ctx, [-7,-42, 0,-50, 7,-42, 0,-33], color);
}

function robot(ctx, enemy) {
  const { x, y, radius: r, kind, color, age, hp, maxHp, hit } = enemy;
  const wide = kind === 'boss' || kind === 'guard';
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.cos(age * 2) * (wide ? .04 : .12));
  ctx.scale(r / 29, r / 29);
  orb(ctx, 0, -8, 40, color, .28);
  const alloy = hit > 0 ? '#fff4dd' : gradient(ctx, 0, -30, 4, 25, '#c2c4d0', '#64647d', '#222536', '#141525');
  const outer = wide ? 37 : 30;
  ctx.lineWidth = 1;
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    poly(ctx, [10,-14, outer,-23, outer+3,-6, outer-2,10, 17,22, 12,12], '#111828', '#6c6686');
    poly(ctx, [14,-14, outer,-19, outer-6,0, 17,9], alloy, '#a995a1');
    poly(ctx, [22,-7, outer-4,-11, outer-7,-3, 22,4], color);
    if (wide) poly(ctx, [19,7, 30,3, 26,25, 19,29, 16,23], alloy, '#765d68');
    ctx.restore();
  }
  const crown = kind === 'ace' ? -33 : -24;
  poly(ctx, [-19,-11, -9,crown, 9,crown, 19,-11, 18,10, 9,23, -9,23, -18,10], alloy, '#bea5a6');
  poly(ctx, [-15,-3, 0,-9, 15,-3, 12,9, 0,13, -12,9], '#161521');
  poly(ctx, [-12,1, 0,-4, 12,1, 8,6, 0,9, -8,6], color);
  orb(ctx, 0, 3, 15, color, .65);
  ctx.fillStyle = '#fff3e6';
  ctx.fillRect(-5, 1, 10, 2);
  ctx.restore();
  if (wide || hp < maxHp) {
    const w = r * 1.45;
    ctx.fillStyle = '#0c1524';
    ctx.fillRect(x - w / 2, y + r + 8, w, 5);
    ctx.fillStyle = color;
    ctx.fillRect(x - w / 2, y + r + 8, w * Math.max(0, hp / maxHp), 3);
  }
}

function bolt(ctx, shot, hostile) {
  const angle = Math.atan2(shot.vy, shot.vx);
  const width = hostile ? shot.radius : 4;
  ctx.save();
  ctx.translate(shot.x, shot.y);
  ctx.rotate(angle);
  ctx.fillStyle = gradient(ctx, -37, 0, 8, 0, shot.color + '00', shot.color + '66', shot.color);
  ctx.beginPath();
  ctx.ellipse(-13, 0, 26, width * 1.6, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = hostile ? '#fff1d8' : palette.white;
  ctx.beginPath();
  ctx.ellipse(-1, 0, hostile ? 7 : 12, width * .65, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawSquad(ctx, state, t) {
  const { player: p, shield, beam, hurt } = state;
  if (beam > 0) {
    const w = 45 + 9 * Math.sin(t * 28);
    ctx.fillStyle = gradient(ctx, p.x - w, 0, p.x + w, 0,
      '#64eaff00', '#65eaffc9', '#fff', '#65eaffc9', '#64eaff00');
    ctx.fillRect(p.x - w, 0, w * 2, p.y);
    orb(ctx, p.x, p.y - 18, 84, palette.white, .75);
  }
  if (shield > 0) {
    const r = 79 + 3 * Math.sin(t * 10);
    orb(ctx, p.x, p.y, r * 1.5, palette.cyan, .27);
    ctx.strokeStyle = '#a6f5ff';
    ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      const angle = t * 2 + i * TAU / 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, angle, angle + 1.5);
      ctx.stroke();
    }
  }
  ctx.save();
  ctx.globalAlpha = hurt > 0 && Math.floor(t * 15) % 2 ? .5 : 1;
  for (const hero of heroes) {
    ctx.save();
    ctx.translate(p.x + hero.x, p.y + hero.y + Math.sin(t * 9 + hero.x) * 2);
    ctx.scale(.37, .37);
    ctx.rotate((p.tx - p.x) * .00055);
    armor(ctx, hero.color, hero.name, false);
    ctx.restore();
  }
  ctx.restore();
}

function titleArt(ctx, t, narrow) {
  const cx = narrow ? 645 : 926;
  const cy = narrow ? 345 : 344;
  const scale = narrow ? 2.87 : 2.27;
  orb(ctx, cx, cy, 335, '#4ad3fb', .39);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 3; i++) {
    const r = 154 + i * 39;
    ctx.strokeStyle = ['#a2ecff88', '#70c9ea72', '#d4ecf64d'][i];
    ctx.setLineDash(i === 2 ? [3, 10] : [r * 1.4, r * .7]);
    ctx.lineDashOffset = t * (i % 2 ? -16 : 10);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const hero of heroes) {
    ctx.save();
    const flank = hero.x !== 0;
    ctx.translate(hero.x * (narrow ? 3.75 : 3.3), (flank ? 8 : -52) + Math.sin(t * 2.2 + hero.x) * 5);
    const s = scale * (flank ? .89 : 1.12);
    ctx.scale(s, s);
    ctx.rotate(hero.x * .002);
    ctx.shadowColor = '#050a14';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 5;
    armor(ctx, hero.color, hero.name, true);
    ctx.restore();
  }
  ctx.restore();
  ctx.fillStyle = gradient(ctx, 0, narrow ? 470 : 518, 0, narrow ? 653 : 680, '#101a2a00', '#101a2a');
  ctx.fillRect(0, narrow ? 470 : 518, WIDTH, HEIGHT);
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const image = new Image();
  image.src = './assets/bg.jpg';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const backdrop = document.createElement('canvas');
  backdrop.width = WIDTH;
  backdrop.height = HEIGHT;
  const bg = backdrop.getContext('2d');
  const viewport = matchMedia('(max-width: 640px) and (orientation: portrait)');
  const embers = Array.from({ length: 56 }, (_, i) => ({
    x: (i * 139.79) % WIDTH, y: (i * 82.19) % HEIGHT, size: 1 + i % 3 * .55, speed: 10 + i % 8 * 8,
  }));
  let particles = [];
  let labels = [];
  let t = 0;
  let lastPaint = '';
  let currentMission;

  function paintBackdrop(data, ready, narrow) {
    const loaded = image.complete && image.naturalWidth > 0;
    const paint = [loaded, ready, narrow, data.level].join('/');
    if (paint === lastPaint) return;
    lastPaint = paint;
    bg.fillStyle = gradient(bg, 0, 0, WIDTH * .65, HEIGHT, '#101d35', '#37455d', '#825664', '#101827');
    bg.fillRect(0, 0, WIDTH, HEIGHT);
    if (loaded) {
      const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      bg.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    }
    bg.fillStyle = gradient(bg, 0, 0, 0, HEIGHT, '#08129b12', '#0a163934', '#101a2acc');
    bg.fillRect(0, 0, WIDTH, HEIGHT);
    orb(bg, 947, 359, 560, stages[data.level].tint, .27);
    bg.fillStyle = ready && !narrow
      ? gradient(bg, 0, 0, 940, 0, '#0a1427f8', '#0a1427db', '#0a142763', '#0a142700')
      : gradient(bg, 0, 0, 0, HEIGHT, '#08101d7d', '#08101d0c', '#08101d7e');
    bg.fillRect(0, 0, WIDTH, HEIGHT);
  }

  function burst(event) {
    const count = { spark: 5, break: 22, ultimate: 44, damage: 18 }[event.type];
    if (!count) return;
    const color = event.color || palette.cyan;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = (40 + Math.random() * 260) * (event.size > 50 ? 1.5 : 1);
      const life = .22 + Math.random() * .52;
      particles.push({ x: event.x, y: event.y, vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed, life, total: life, size: 1 + Math.random() * 3.5, color });
    }
    if (event.type === 'break') {
      const text = event.multiplier > 1 ? `+${event.points}   ×${event.multiplier}` : `+${event.points}`;
      labels.push({ x: event.x, y: Math.max(84, event.y), text, color, life: .9 });
    } else if (event.breach) {
      labels.push({ x: event.x, y: event.y - 34, text: 'LINE BREACHED', color, life: .9 });
    }
  }

  function effects(dt) {
    particles = particles.slice(-460).filter(p => p.life > 0);
    labels = labels.filter(p => p.life > 0);
    ctx.save();
    ctx.lineCap = 'round';
    for (const p of particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = Math.max(0, p.life / p.total);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - .034 * p.vx, p.y - .034 * p.vy);
      ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.font = '800 24px system-ui';
    ctx.shadowColor = '#09101b';
    ctx.shadowBlur = 7;
    for (const label of labels) {
      label.life -= dt;
      label.y -= 35 * dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 2.5));
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x, label.y);
    }
    ctx.restore();
  }

  return function render(data, phase, dt, events) {
    const ready = phase === 'ready';
    const paused = phase === 'paused';
    const narrow = viewport.matches;
    const reduce = motion.matches;
    if (!paused && !reduce) t += dt;
    if (currentMission !== data) {
      currentMission = data;
      particles = [];
      labels = [];
    }
    if (!reduce) events.forEach(burst);
    const bounds = canvas.getBoundingClientRect();
    const scale = Math.min(2, devicePixelRatio || 1);
    const width = Math.max(1, Math.round(bounds.width * scale));
    const height = Math.max(1, Math.round(bounds.height * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(width / WIDTH, 0, 0, height / HEIGHT, 0, 0);
    paintBackdrop(data, ready, narrow);
    ctx.drawImage(backdrop, 0, 0);
    for (const ember of embers) {
      const y = ((ember.y - t * ember.speed) % HEIGHT + HEIGHT) % HEIGHT;
      ctx.fillStyle = ember.speed > 40 ? '#ffc58fa0' : '#8ae8fb66';
      ctx.fillRect(ember.x + Math.sin(t + ember.y) * 14, y, ember.size, ember.size * 2.5);
    }
    if (ready) {
      titleArt(ctx, t, narrow);
      return;
    }
    ctx.save();
    if (data.shake && !reduce) ctx.translate(Math.sin(t * 118) * data.shake, Math.cos(t * 96) * data.shake * .6);
    data.enemies.forEach(enemy => robot(ctx, enemy));
    data.shots.forEach(shot => bolt(ctx, shot, false));
    data.threats.forEach(shot => bolt(ctx, shot, true));
    drawSquad(ctx, data, t);
    effects(paused ? 0 : dt);
    if (data.waveTime < -.16 && ['playing', 'paused'].includes(phase)) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0b182adb';
      ctx.fillRect(WIDTH / 2 - 165, HEIGHT * .36 - 30, 330, 58);
      ctx.fillStyle = palette.cyan;
      ctx.fillRect(WIDTH / 2 - 165, HEIGHT * .36 - 30, 330, 2);
      ctx.fillStyle = palette.white;
      ctx.font = '800 25px system-ui';
      ctx.fillText(`WAVE  ${data.wave + 1} / ${stages[data.level].waves.length}`, WIDTH / 2, HEIGHT * .36 + 8);
    }
    ctx.restore();
  };
}
