import { FIELD, PALETTE } from './config.js';
import { TAU, colorAt } from './game.js';

const center = FIELD.center;
const ink = '#111629';
const white = '#f4faff';
const gold = '#ffe7a2';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const dust = Array.from({ length: 70 }, (_, i) => ({
  x: ((i * 119.37 + 19) % FIELD.width),
  y: (i * 73.83) % 960,
  radius: .45 + (i % 5) * .2,
}));

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
}

function symbol(ctx, x, y, hue, size) {
  ctx.beginPath();
  if (hue === 0) {
    ctx.arc(x, y, size * .8, 0, TAU);
  } else if (hue === 1) {
    ctx.moveTo(x, y - size);
    ctx.lineTo(x + size, y);
    ctx.lineTo(x, y + size);
    ctx.lineTo(x - size, y);
    ctx.closePath();
  } else if (hue === 2) {
    ctx.moveTo(x, y - size);
    ctx.lineTo(x + size, y + size * .7);
    ctx.lineTo(x - size, y + size * .7);
    ctx.closePath();
  } else {
    ctx.rect(x - size * .72, y - size * .72, size * 1.44, size * 1.44);
  }
  ctx.stroke();
}

function star(ctx, x, y, size) {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const a = i * Math.PI / 5 - Math.PI / 2;
    const r = size * (i % 2 ? .46 : 1);
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}

function glow(ctx, x, y, radius, color) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  light.addColorStop(1, 'transparent');
  ctx.fillStyle = light;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function drawOrb(ctx, x, y, radius, hue, lean = 0) {
  const palette = PALETTE[hue];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1 - lean * .47, 1 + lean);
  glow(ctx, 0, 0, radius * 3.4, palette.color + '55');
  const body = ctx.createRadialGradient(-radius * .4, -radius * .55, 0, 0, 0, radius);
  body.addColorStop(0, white);
  body.addColorStop(.27, palette.light);
  body.addColorStop(.62, palette.color);
  body.addColorStop(1, palette.shade);
  circle(ctx, 0, 0, radius);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.strokeStyle = palette.light;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = '#102139bb';
  ctx.lineWidth = 1.25;
  symbol(ctx, 0, .4, hue, radius * .38);
  ctx.restore();
}

function arc(ctx, x, y, radius, start, end) {
  ctx.beginPath();
  ctx.arc(x, y, radius, start, end);
  ctx.stroke();
}

function drawRing(ctx, y, ring, opacity, hero = false) {
  const { radius, colors, angle } = ring;
  const width = hero ? 20 : FIELD.stroke;
  const quarter = TAU / colors.length;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = '#020412aa';
  ctx.lineWidth = width + 8;
  circle(ctx, center, y + 3, radius);
  ctx.stroke();
  for (let i = 0; i < colors.length; i += 1) {
    const palette = PALETTE[colors[i]];
    const from = angle + i * quarter + .015;
    const to = from + quarter - .03;
    const mid = (from + to) / 2;
    ctx.strokeStyle = palette.color + '27';
    ctx.lineWidth = width + 13;
    arc(ctx, center, y, radius, from, to);
    const enamel = ctx.createRadialGradient(center, y, radius - width / 2, center, y, radius + width / 2);
    enamel.addColorStop(0, palette.shade);
    enamel.addColorStop(.23, palette.color);
    enamel.addColorStop(.64, palette.color);
    enamel.addColorStop(.83, palette.light);
    enamel.addColorStop(1, palette.shade);
    ctx.strokeStyle = enamel;
    ctx.lineWidth = width;
    arc(ctx, center, y, radius, from, to);
    ctx.strokeStyle = palette.light + 'd0';
    ctx.lineWidth = .9;
    arc(ctx, center, y, radius + width * .34, from + .03, to - .03);
    ctx.strokeStyle = ink + 'cc';
    ctx.lineWidth = 1.25;
    symbol(ctx, center + Math.cos(mid) * radius, y + Math.sin(mid) * radius, colors[i], hero ? 4.8 : 3.5);
  }
  ctx.restore();
}

function drawStarRing(ctx, y, scale, time) {
  ctx.save();
  ctx.translate(center, y);
  ctx.scale(scale, scale);
  glow(ctx, 0, 0, 34, '#ffc36961');
  ctx.strokeStyle = '#ffd68578';
  ctx.lineWidth = 1;
  circle(ctx, 0, 0, 17);
  ctx.stroke();
  ctx.strokeStyle = gold;
  ctx.lineWidth = 1.4;
  arc(ctx, 0, 0, 20, time * 1.2, time * 1.2 + Math.PI * .58);
  arc(ctx, 0, 0, 20, time * 1.2 + Math.PI, time * 1.2 + Math.PI * 1.58);
  const metal = ctx.createLinearGradient(0, -11, 0, 11);
  metal.addColorStop(0, '#fff9da');
  metal.addColorStop(.48, '#ffdb7b');
  metal.addColorStop(1, '#d98847');
  ctx.fillStyle = metal;
  star(ctx, 0, 0, 11.5);
  ctx.fill();
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const photo = new Image();
  photo.src = './assets/bg.jpg';
  const width = FIELD.width;
  let height = 694;
  let scale = 1;
  let camera = 0;
  let time = 0;
  let shake = 0;
  let pulse = 0;
  let trailClock = 0;
  let lastGame;
  let jumpOnReset = true;
  const particles = [];
  const popups = [];
  const trail = [];

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    scale = canvas.width / FIELD.width;
    height = canvas.height / scale;
    jumpOnReset = true;
  }

  function backdrop() {
    const sky = ctx.createLinearGradient(0, 0, width, height);
    sky.addColorStop(0, '#192740');
    sky.addColorStop(.47, '#15182e');
    sky.addColorStop(1, '#090e1b');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    if (photo.complete && photo.naturalWidth) {
      const cover = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * cover;
      const h = photo.naturalHeight * cover;
      ctx.globalAlpha = .17;
      ctx.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    glow(ctx, width * .3, height * .25, width * .82, '#5c77d234');
    glow(ctx, width * .8, height * .55, width * .72, '#613ca832');
    const vignette = ctx.createLinearGradient(0, 0, 0, height);
    vignette.addColorStop(0, '#08111c22');
    vignette.addColorStop(.5, '#0b102219');
    vignette.addColorStop(1, '#080d1ce5');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#c4d5fd15';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const x of [24, 76, center, width - 76, width - 24]) {
      ctx.moveTo(x + .5, 0);
      ctx.lineTo(x + .5, height);
    }
    const offset = (camera * .18) % 64;
    for (let y = offset; y < height; y += 64) {
      ctx.moveTo(0, y + .5);
      ctx.lineTo(width, y + .5);
    }
    ctx.stroke();
    for (const point of dust) {
      const y = ((point.y + camera * .3) % height + height) % height;
      ctx.fillStyle = point.radius > 1 ? '#b9d9ff86' : '#d8e6ff43';
      circle(ctx, point.x, y, point.radius);
      ctx.fill();
    }
  }

  function titleScene() {
    const y = Math.min(height * .333, height - 236);
    const radius = Math.min(102, height * .143);
    const t = reduced.matches ? .9 : time;
    glow(ctx, center, y, radius * 1.85, '#9884ff46');
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#c2d4ff34';
    circle(ctx, center, y, radius + 33);
    ctx.stroke();
    circle(ctx, center, y, radius - 31);
    ctx.stroke();
    ctx.strokeStyle = '#bed3ff61';
    for (let i = 0; i < 48; i += 1) {
      const a = i * TAU / 48;
      const r = radius + 24;
      const tip = r + (i % 4 === 0 ? 8 : 3);
      ctx.beginPath();
      ctx.moveTo(center + Math.cos(a) * r, y + Math.sin(a) * r);
      ctx.lineTo(center + Math.cos(a) * tip, y + Math.sin(a) * tip);
      ctx.stroke();
    }
    drawRing(ctx, y, { radius, angle: t * .29 + .2, colors: [0, 2, 1, 3] }, 1, true);
    drawStarRing(ctx, y, 1.48, t);
    const a = t * -.7 + 1.5;
    const orbit = radius + 35;
    for (let i = 14; i > 0; i -= 1) {
      const past = a + i * .044;
      ctx.fillStyle = '#a9fce9';
      ctx.globalAlpha = (15 - i) * .027;
      circle(ctx, center + Math.cos(past) * orbit, y + Math.sin(past) * orbit, 7 - i * .35);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    drawOrb(ctx, center + Math.cos(a) * orbit, y + Math.sin(a) * orbit, 11, 0);
  }

  function burst(event, count) {
    for (let i = 0; i < count; i += 1) {
      const direction = Math.random() * TAU;
      const power = 20 + Math.random() * (event.type === 'hop' ? 60 : 160);
      const life = .22 + Math.random() * .5;
      particles.push({
        x: event.x, y: event.y, vx: Math.cos(direction) * power,
        vy: Math.sin(direction) * power, life, span: life,
        color: event.type === 'star' && i % 2 === 0 ? gold : PALETTE[(event.color + (event.type === 'win' ? i : 0)) % PALETTE.length].light,
        radius: 1 + Math.random() * 2.7,
      });
    }
  }

  function handle(events) {
    for (const event of events) {
      const { type, points, combo, x, y, shifted } = event;
      if (!reduced.matches) burst(event, { hop: 5, star: 16, clear: 20, loss: 29, win: 56 }[type]);
      if (type === 'loss' || type === 'clear') shake = reduced.matches ? 0 : type === 'loss' ? 7 : 3;
      if (type === 'star') pulse = .35;
      if (points) {
        const label = type === 'star' ? shifted ? '+50  /  SHIFT' : '+50  /  STAR' : combo > 1 ? '+' + points + '  /  ×' + combo : '+' + points;
        popups.push({ x: x + (type === 'star' ? 24 : -25), y: y + 12, type, life: .9, label });
      }
    }
  }

  function effects(dt, project) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= 140 * dt;
      ctx.fillStyle = p.color;
      ctx.globalAlpha = p.life / p.span;
      ctx.fillRect(p.x, project(p.y), p.radius, p.radius * 1.6);
    }
    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.font = '800 12px system-ui, sans-serif';
      ctx.textAlign = p.type === 'star' ? 'left' : 'right';
      ctx.fillStyle = p.type === 'star' ? gold : '#b7ffec';
      ctx.fillText(p.label, p.x, project(p.y) - (reduced.matches ? 0 : (.9 - p.life) * 35));
    }
    ctx.globalAlpha = 1;
  }

  function playScene(game, dt) {
    const player = game.player;
    const project = y => Math.min(height * .8, height - 90) + FIELD.start + camera - y;
    const active = game.rings[game.index];
    ctx.save();
    ctx.translate(Math.sin(time * 93) * shake, Math.cos(time * 77) * shake * .65);
    ctx.strokeStyle = '#b9cef23b';
    ctx.setLineDash([2, 6]);
    ctx.beginPath();
    ctx.moveTo(center, 90);
    ctx.lineTo(center, height - 20);
    ctx.stroke();
    ctx.setLineDash([]);
    const padY = project(game.floor) + FIELD.orb + 2;
    if (padY < height + 10) {
      glow(ctx, center, padY, 34, PALETTE[player.color].color + '40');
      ctx.fillStyle = '#101827';
      ctx.beginPath();
      ctx.roundRect(center - 37, padY, 74, 6, 3);
      ctx.fill();
      ctx.fillStyle = PALETTE[player.color].light;
      ctx.fillRect(center - 28, padY, 56, 1.5);
    }
    game.rings.forEach((ring, index) => {
      const y = project(ring.y);
      if (y + ring.radius + 30 < 0 || y - ring.radius - 30 > height) return;
      const opacity = index === game.index ? 1 : index < game.index ? .27 : .55;
      if (ring === active) {
        const entry = player.y <= ring.y - ring.radius + FIELD.stroke;
        const angle = entry ? Math.PI / 2 : -Math.PI / 2;
        const bandY = y + (entry ? ring.radius : -ring.radius);
        const targetHue = entry ? player.color : ring.colors[2];
        const match = colorAt(ring, angle) === targetHue;
        ctx.fillStyle = match ? PALETTE[targetHue].light : '#c6d6fc66';
        for (const offset of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(center + 23 * offset, bandY);
          ctx.lineTo(center + 30 * offset, bandY - 4);
          ctx.lineTo(center + 30 * offset, bandY + 4);
          ctx.closePath();
          ctx.fill();
        }
      }
      drawRing(ctx, y, ring, opacity);
      if (ring.star) {
        ctx.globalAlpha = opacity;
        drawStarRing(ctx, y, 1, game.time);
        ctx.globalAlpha = 1;
      }
    });
    if (game.phase === 'playing' && !reduced.matches) {
      trailClock += dt;
      if (trailClock > .024) {
        trailClock = 0;
        trail.push({ y: player.y, hue: player.color });
        if (trail.length > 9) trail.shift();
      }
    }
    if (game.phase === 'playing') {
      trail.forEach((point, i) => {
        ctx.globalAlpha = .19 * (i + 1) / trail.length;
        ctx.fillStyle = PALETTE[point.hue].color;
        circle(ctx, center, project(point.y), 1.8 + i * .7);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
    }
    effects(dt, project);
    if (pulse > 0 && !reduced.matches) {
      ctx.strokeStyle = PALETTE[player.color].light;
      ctx.globalAlpha = pulse * 1.8;
      circle(ctx, player.x, project(player.y), 10 + (1 - pulse / .35) * 29);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (game.phase !== 'gameover') {
      const lean = game.phase === 'playing' && !reduced.matches ? Math.max(-.14, Math.min(.23, player.velocity / 1700)) : 0;
      drawOrb(ctx, player.x, project(player.y), FIELD.orb, player.color, lean);
    }
    ctx.restore();
  }

  function draw(game, dt) {
    if (lastGame !== game) {
      lastGame = game;
      camera = 0;
      shake = 0;
      pulse = 0;
      trailClock = 0;
      trail.length = particles.length = popups.length = 0;
      jumpOnReset = true;
    }
    if (game.phase !== 'paused') time += dt;
    const target = Math.max(0, game.high - FIELD.start - Math.min(height * .29, 205));
    camera = jumpOnReset ? target : camera + (target - camera) * (1 - Math.exp(-dt * 7));
    jumpOnReset = false;
    shake = Math.max(0, shake - dt * 26);
    pulse = Math.max(0, pulse - dt);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    backdrop();
    if (game.phase === 'title') titleScene();
    else playScene(game, game.phase === 'paused' ? 0 : dt);
  }

  return { resize, draw, handle };
}
