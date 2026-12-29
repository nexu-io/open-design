import { PALETTES, VIEW } from './config.js';
import { nearbyProp } from './game.js';

const { width: W, height: H } = VIEW;
const TAU = Math.PI * 2;
const hash = n => ((Math.sin(n * 91.173 + 17.37) * 40271.13) % 1 + 1) % 1;

function gradient(ctx, x1, y1, x2, y2, colors) {
  const fill = ctx.createLinearGradient(x1, y1, x2, y2);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function ellipse(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function box(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function shape(ctx, fill, draw) {
  ctx.beginPath();
  draw(ctx);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function stroke(ctx, color, width, draw) {
  ctx.beginPath();
  draw(ctx);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function spark(ctx, x, y, size, color) {
  shape(ctx, color, p => {
    p.moveTo(x, y - size); p.lineTo(x + size * .24, y - size * .21);
    p.lineTo(x + size * .76, y); p.lineTo(x + size * .24, y + size * .21);
    p.lineTo(x, y + size); p.lineTo(x - size * .24, y + size * .21);
    p.lineTo(x - size * .76, y); p.lineTo(x - size * .24, y - size * .21);
  });
}

function canopy(ctx, palette, camera, time) {
  const [deep, mid, light, bark, , leaf, glint] = palette;
  for (let layer = 0; layer < 3; layer++) {
    ctx.save();
    ctx.globalAlpha = [.27, .42, .79][layer];
    const spacing = [108, 156, 234][layer];
    const offset = camera * [.11, .23, .42][layer];
    const first = Math.floor(offset / spacing) - 1;
    for (let i = first; i < first + Math.ceil(W / spacing) + 3; i++) {
      const seed = i + layer * 37;
      const x = i * spacing - offset + hash(seed) * 78;
      const top = 75 + hash(seed + 13) * 174 - layer * 38;
      const base = 405 + layer * 56;
      const spread = 38 + hash(seed + 3) * 45;
      const lean = (hash(seed + 8) - .5) * 78;
      const sw = 9 + layer * 7 + hash(seed + 5) * 15;
      const trunk = gradient(ctx, x - sw, top, x + 3 * sw, base, [deep, layer === 2 ? bark : mid]);
      shape(ctx, trunk, p => {
        p.moveTo(x - sw * 2, base); p.quadraticCurveTo(x - sw * .35, base - 33, x - sw * .5, top);
        p.lineTo(x + lean + sw * .55, top - 23); p.quadraticCurveTo(x + sw * .6, base - 54, x + sw * 2, base);
      });
      const branchY = top + 90;
      stroke(ctx, trunk, sw * .52, p => {
        p.moveTo(x, branchY + 69); p.quadraticCurveTo(x - 34, branchY + 5, x - spread, branchY - 2);
        p.moveTo(x + 5, branchY + 44); p.quadraticCurveTo(x + 42, branchY - 15, x + spread * .8, branchY - 32);
      });
      for (let j = 0; j < 6; j++) {
        const cx = x + (hash(seed * 11 + j) - .5) * spread * 2.8;
        const cy = top + (hash(seed * 9 + j) - .5) * 87;
        const size = spread * (.57 + hash(seed + j * 17) * .47);
        const crown = gradient(ctx, cx, cy - 30, cx + 14, cy + 41,
          layer === 0 ? [light, mid] : layer === 1 ? [mid, deep] : [bark, deep]);
        ellipse(ctx, cx + Math.sin(time * .5 + j) * 1.8, cy, size, size * .51, crown, -.18);
      }
    }
    ctx.restore();
  }

  const fog = gradient(ctx, 0, 335, 0, H, ['transparent', mid, deep]);
  ctx.globalAlpha = .66;
  ctx.fillStyle = fog;
  ctx.fillRect(0, 335, W, H - 335);
  ctx.globalAlpha = 1;

  for (let i = 0; i < 37; i++) {
    const x = ((hash(i + 93) * W + time * (6 + hash(i) * 12) - camera * .21) % W + W) % W;
    const y = 40 + hash(i + 312) * 459 + Math.sin(time * 1.8 + i) * 10;
    const size = .7 + hash(i + 80) * 2.5;
    ctx.globalAlpha = .23 + Math.sin(time * 2 + i) ** 2 * .55;
    if (i % 7 === 0) spark(ctx, x, y, size * 1.8, glint);
    else ellipse(ctx, x, y, size, size, i % 3 ? glint : leaf);
  }
  ctx.globalAlpha = 1;
}

function scenery(ctx, background, palette, camera, time) {
  const [deep, middle, light, , , , glint] = palette;
  ctx.fillStyle = gradient(ctx, 0, 0, 90, H, [deep, middle, light, deep]);
  ctx.fillRect(0, 0, W, H);
  if (background.naturalWidth) {
    const scale = Math.max(W / background.naturalWidth, H / background.naturalHeight);
    const w = background.naturalWidth * scale;
    const h = background.naturalHeight * scale;
    ctx.save();
    ctx.globalAlpha = .075;
    ctx.globalCompositeOperation = 'soft-light';
    ctx.drawImage(background, (W - w) / 2, (H - h) / 2, w, h);
    ctx.restore();
  }

  const glow = ctx.createRadialGradient(694, 153, 20, 694, 153, 420);
  glow.addColorStop(0, glint);
  glow.addColorStop(.26, light);
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ellipse(ctx, 694, 153, 65, 65, '#fff5c893');

  for (let i = 0; i < 7; i++) {
    const beam = gradient(ctx, 662 + i * 11, 27, 470 - i * 56, 461, ['#fff7cd28', '#fff7cd12', 'transparent']);
    shape(ctx, beam, p => {
      p.moveTo(654 + i * 17, 23); p.lineTo(682 + i * 21, 26);
      p.lineTo(675 - i * 70, 516); p.lineTo(605 - i * 92, 494);
    });
  }
  canopy(ctx, palette, camera, time);
}

function leaf(ctx, x, y, angle, size, shade, tip) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const fill = gradient(ctx, 0, -size, 0, size, [tip, shade]);
  shape(ctx, fill, p => {
    p.moveTo(0, 0); p.quadraticCurveTo(size * .62, -size * 1.37, size * 1.83, -size * .43);
    p.quadraticCurveTo(size * 1.15, size * .61, 0, 0);
  });
  stroke(ctx, '#fff4bf45', 1, p => { p.moveTo(1, 0); p.lineTo(size * 1.35, -size * .31); });
  ctx.restore();
}

function platform(ctx, tile, palette, camera) {
  const [, , , bark, moss, bright, glint] = palette;
  const { x, end, y, ground } = tile;
  const w = end - x;
  const depth = ground ? 93 : 27;
  const inset = ground ? 10 : 6;
  const body = gradient(ctx, 0, y, 0, y + depth, [moss, bark, '#172525']);
  ctx.save();
  ctx.shadowColor = '#071e20b0';
  ctx.shadowBlur = ground ? 15 : 8;
  ctx.shadowOffsetY = 7;
  shape(ctx, body, p => {
    p.moveTo(x + 3, y); p.lineTo(end - 3, y); p.lineTo(end, y + 11);
    p.lineTo(end - inset, y + depth - 6); p.lineTo(end - 32, y + depth + 4);
    p.lineTo(x + 28, y + depth + 4); p.lineTo(x + inset, y + depth - 5); p.lineTo(x, y + 12);
  });
  ctx.restore();

  for (let j = Math.max(13, Math.floor((camera - x - 30) / 16) * 16 + 13); j < w - 7 && x + j < camera + W + 32; j += 16) {
    const seed = j + x + y;
    const rise = 4 + hash(seed) * (depth - 11);
    stroke(ctx, j % 3 ? '#10272355' : '#ffdd9250', 1 + hash(seed + 1) * 2, p => {
      p.moveTo(x + j, y + 9);
      p.quadraticCurveTo(x + j - 9, y + rise, x + j - 3, y + rise + 7);
    });
  }
  box(ctx, x, y - 3, w, ground ? 13 : 9, 5,
    gradient(ctx, 0, y - 3, 0, y + 12, [glint, bright, moss]));
  for (let j = 9; j < w - 5; j += 17) {
    const seed = x + j + y;
    if (x + j < camera - 24 || x + j > camera + W + 24) continue;
    const size = 5 + hash(seed) * 10;
    if (hash(seed + 12) < .68) leaf(ctx, x + j, y + 6, -.4 - hash(seed + 4) * 2.3, size, moss, bright);
    if (hash(seed + 7) > .93) {
      stroke(ctx, bright, 1.4, p => { p.moveTo(x + j, y); p.quadraticCurveTo(x + j - 2, y - 9, x + j + 4, y - 14); });
      ellipse(ctx, x + j + 5, y - 14, 3.4, 2.5, glint, -.45);
    }
  }
}

function acorn(ctx, x, y, size, rotation = 0, collectible = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.scale(size, size);
  ellipse(ctx, 0, 1, 10, 12.5, '#622e21');
  ellipse(ctx, 0, 1.5, 8.6, 10.2, gradient(ctx, -7, -6, 8, 10, ['#fff7be', '#f3ad4b', '#ad4827']));
  ellipse(ctx, 0, -5.5, 10.7, 5.8,
    gradient(ctx, -7, -11, 6, 0, collectible ? ['#fff3a7', '#cc7741', '#754025'] : ['#d5dd94', '#8a9b54', '#4a6035']));
  stroke(ctx, collectible ? '#f4bb69' : '#bdcd81', 2, p => {
    p.moveTo(-1, -9); p.quadraticCurveTo(0, -14, 3, -15);
    p.moveTo(-7, -5); p.lineTo(-4, -8); p.moveTo(-2, -4); p.lineTo(1, -8); p.moveTo(3, -4); p.lineTo(6, -7);
  });
  ellipse(ctx, -3.2, 2.7, 2.2, 4.4, '#fff8d899', .4);
  ctx.restore();
}

function crate(ctx, x, y, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  box(ctx, -16, -16, 32, 32, 5, '#50252a');
  box(ctx, -13, -13, 26, 25, 3, gradient(ctx, -10, -13, 12, 14, ['#ffdf8a', '#ce7e44', '#9e4934']));
  stroke(ctx, '#8b472e', 1.5, p => {
    p.moveTo(-11, -4); p.lineTo(11, -4); p.moveTo(-11, 4); p.lineTo(11, 4);
  });
  stroke(ctx, '#714031', 5, p => { p.moveTo(-10, 10); p.lineTo(10, -10); });
  stroke(ctx, '#ffd486', 2.5, p => { p.moveTo(-11, 9); p.lineTo(9, -11); });
  for (const xx of [-10, 10]) for (const yy of [-10, 10]) ellipse(ctx, xx, yy, 1.7, 1.7, '#fff0ae');
  ctx.restore();
}

function drawProp(ctx, prop, x = prop.x, y = prop.y - 16) {
  if (prop.kind === 'crate') crate(ctx, x, y, prop.angle);
  else acorn(ctx, x, y, 1.17, prop.angle - .12);
}

function squirrel(ctx, player, time, feature = false) {
  const { x, y, facing, invincible, grounded } = player;
  const run = grounded && Math.abs(player.vx) > 20 ? Math.sin(time * 24) : 0;
  const bob = grounded ? Math.abs(run) * 2 + Math.sin(time * 4) * 1.2 : 0;
  const orange = gradient(ctx, 0, -53, 20, -4, ['#ffe8a2', '#e9a35e', '#b65c34']);
  const rust = gradient(ctx, -44, -39, -5, -9, ['#ffc072', '#e18548', '#884436']);
  const cream = gradient(ctx, 0, -39, 10, -4, ['#fff9d2', '#eab277']);
  ctx.save();
  ctx.translate(x, y);
  if (grounded) ellipse(ctx, -8, 2, 34, 5, '#13212366');
  ctx.scale(facing, 1);
  if (invincible && Math.sin(time * 31) > 0) ctx.globalAlpha = .49;
  ctx.translate(0, -bob);
  ctx.save();
  ctx.rotate(Math.sin(time * 4.1) * .075 - run * .035);
  shape(ctx, '#502b2c', p => {
    p.moveTo(1, -6); p.bezierCurveTo(-42, 10, -79, -32, -48, -59);
    p.bezierCurveTo(-26, -78, -12, -55, -24, -44);
    p.bezierCurveTo(-4, -50, -15, -20, 1, -23);
  });
  shape(ctx, rust, p => {
    p.moveTo(-1, -8); p.bezierCurveTo(-34, 4, -73, -30, -47, -56);
    p.bezierCurveTo(-34, -68, -17, -58, -27, -46);
    p.bezierCurveTo(-36, -36, -23, -34, -22, -40);
    p.bezierCurveTo(-8, -41, -15, -19, 1, -20);
  });
  stroke(ctx, '#ffe39dba', 2, p => {
    p.moveTo(-52, -35); p.bezierCurveTo(-47, -56, -33, -61, -31, -53);
  });
  stroke(ctx, '#743a326e', 2, p => {
    p.moveTo(-55, -29); p.quadraticCurveTo(-44, -9, -17, -10);
  });
  ctx.restore();

  ellipse(ctx, -3, -17, 15, 18, '#68372c', -.2);
  ellipse(ctx, -2, -18, 13, 16, orange, -.2);
  ellipse(ctx, 4, -14, 8, 11, cream, -.25);
  ellipse(ctx, -10 - run * 8, -3 - Math.max(0, run) * 5, 8, 4, '#834532', -.08);
  ellipse(ctx, 7 + run * 9, -2 - Math.max(0, -run) * 5, 9, 4.4, orange, .18);

  ellipse(ctx, 1, -48, 6.9, 11, '#884536', -.43);
  ellipse(ctx, 2, -49, 5.4, 8.8, orange, -.43);
  ellipse(ctx, 3, -49, 2.6, 5.4, '#ed9b77', -.43);
  ellipse(ctx, 12, -48, 5.7, 9.4, orange, .3);
  ellipse(ctx, 6, -35, 18, 14, '#63372d', .11);
  ellipse(ctx, 6, -36, 16.4, 13.3, orange, .11);
  ellipse(ctx, 14, -31, 11, 7.4, cream, .17);
  ellipse(ctx, 13, -33, 4.7, 2.3, '#f1926f', .22);
  const blink = time % 4.7 > 4.53;
  ellipse(ctx, 12, -39, 3.55, blink ? .8 : 5.2, '#2d2729', .08);
  if (!blink) ellipse(ctx, 13, -41, 1.24, 1.55, '#fffadc');
  ellipse(ctx, 24, -33, 3.7, 2.3, '#4b2c2d', -.12);
  stroke(ctx, '#80503a', .9, p => { p.moveTo(19, -28); p.quadraticCurveTo(21, -27, 23, -30); });

  shape(ctx, gradient(ctx, -18, -34, 15, -16, ['#b8f0d0', '#46af91', '#1b6460']), p => {
    p.moveTo(-10, -31); p.quadraticCurveTo(4, -27, 15, -28); p.lineTo(12, -21);
    p.quadraticCurveTo(0, -21, -9, -25); p.lineTo(-23, -19);
    p.lineTo(-21, -25); p.lineTo(-27, -28);
  });
  ellipse(ctx, -9, -27, 4.3, 3.2, '#78d6ab', -.24);
  ellipse(ctx, player.held ? 12 : 10, player.held ? -43 : -17, 4.5, player.held ? 9 : 7, orange, player.held ? .56 : -.35);
  if (feature) spark(ctx, 31, -50, 4, '#fff7b8');
  ctx.restore();

  if (player.held) drawProp(ctx, player.held, x + 12 * facing, y - 63);
}

function foeSprite(ctx, foe, t) {
  ctx.save();
  ctx.translate(foe.x, foe.floor + 2);
  ellipse(ctx, 0, 0, 17, 3.5, '#12252770');
  ctx.translate(0, foe.y - foe.floor - 2);
  ctx.scale(foe.direction, 1);
  const hornet = foe.kind === 'hornet';
  const hopper = foe.kind === 'hopper';
  if (hornet) {
    const flap = 7 + Math.sin(t * 73 + foe.id) * 4;
    ellipse(ctx, -8, -22, 14, flap, '#d5f7ddaa', .45);
    ellipse(ctx, 6, -24, 13, flap, '#eeffcf8c', -.55);
  } else {
    for (const offset of [-10, 1, 11]) {
      const wiggle = Math.sin(t * 16 + offset) * 3;
      stroke(ctx, '#422936', 3, p => { p.moveTo(offset, -7); p.lineTo(offset + wiggle, -1); });
    }
  }
  const tone = hornet ? ['#fff0a2', '#ed9f43', '#a85536']
    : hopper ? ['#f4c1d0', '#c36585', '#6e3d61'] : ['#ace9b3', '#4c9c79', '#2e5157'];
  ellipse(ctx, -2, -13, 18.8, 12, '#312a3f', .05);
  ellipse(ctx, -2, -14, 17, 10.7, gradient(ctx, -13, -24, 9, -5, tone), .05);
  ellipse(ctx, -8, -18, 6, 2.5, '#ffffd984', -.17);
  if (hornet) {
    stroke(ctx, '#674046', 3, p => { p.moveTo(-11, -23); p.lineTo(-10, -8); p.moveTo(-4, -23); p.lineTo(-3, -7); });
  }
  stroke(ctx, '#483246', 2, p => {
    p.moveTo(7, -21); p.quadraticCurveTo(8, -28, 12, -29);
    p.moveTo(13, -20); p.quadraticCurveTo(16, -26, 19, -25);
  });
  for (const x of [8, 15]) {
    ellipse(ctx, x, -15, 3.9, 4.6, '#fff4cf', -.1);
    ellipse(ctx, x + 1, -14, 1.9, 2.9, '#34273a');
  }
  ctx.restore();
}

function gate(ctx, game, time) {
  const { x, y } = game.exit;
  const open = game.collected >= game.stage.quota;
  const [, , , , moss, bright, glint] = PALETTES[game.stage.palette];
  const portal = ctx.createRadialGradient(x, y - 36, 5, x, y - 34, 65);
  portal.addColorStop(0, open ? '#ffeeb581' : '#cbc3aa36');
  portal.addColorStop(1, 'transparent');
  ellipse(ctx, x, y - 34, 72, 67, portal);
  box(ctx, x - 35, y - 75, 70, 82, [36, 36, 8, 8], '#2a3431');
  box(ctx, x - 30, y - 71, 60, 76, [30, 30, 6, 6],
    gradient(ctx, x - 30, y - 69, x + 25, y + 2, ['#fff1bc', '#bb825b', '#623f38']));
  box(ctx, x - 21, y - 60, 42, 62, [22, 22, 3, 3], open ? '#ffcf867a' : '#443739');
  for (let i = -2; i <= 2; i++) {
    if (open) spark(ctx, x + i * 9, y - 26 + Math.sin(time * 3 + i) * 14, 2.8, glint);
    else box(ctx, x + i * 8 - 1, y - 50 + Math.abs(i) * 3, 3, 49 - Math.abs(i) * 3, 2, '#ba8873');
  }
  for (const dir of [-1, 1]) {
    leaf(ctx, x + dir * 28, y - 55, dir < 0 ? 3.9 : -.55, 11, moss, bright);
    leaf(ctx, x + dir * 31, y - 36, dir < 0 ? 3.2 : .37, 9, moss, bright);
  }
  acorn(ctx, x, y - 74, .7, 0, open);
  if (game.exitHint) {
    const remaining = game.stage.quota - game.collected;
    label(ctx, `Find ${remaining} more ${remaining === 1 ? 'nut' : 'nuts'}`, x, y - 104, glint, 17);
  }
}

function label(ctx, text, x, y, color, size) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${size}px system-ui, sans-serif`;
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#18242ae6';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

const EFFECTS = {
  jump: [7, '#e1dfa4', 40, 0], land: [7, '#e1dfa4', 50, 0],
  pickup: [8, '#d6f2af', 65, 0], throw: [10, '#ffdea3', 95, 2],
  hit: [20, '#ffc078', 190, 8], hurt: [20, '#ff9f89', 145, 11],
  nut: [13, '#ffe398', 115, 0], respawn: [10, '#a9f2cf', 65, 0],
  win: [45, '#ffeaa1', 250, 7], loss: [10, '#ffb28c', 95, 0],
};

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const particles = [];
  const popups = [];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let clock = 0;
  let shake = 0;

  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    const scale = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
  }

  function burst(event) {
    const { type, x, y, label: text } = event;
    const [count, color, speed, impact] = EFFECTS[type];
    shake = Math.max(shake, reducedMotion ? 0 : impact);
    for (let i = 0; i < (reducedMotion ? Math.ceil(count / 2) : count); i++) {
      const angle = Math.random() * TAU;
      const force = (.26 + Math.random() * .74) * speed;
      const life = .26 + Math.random() * .42;
      particles.push({
        x, y, vx: Math.cos(angle) * force, vy: Math.sin(angle) * force - 32,
        life, total: life, color, size: 1.8 + Math.random() * 3.2,
      });
    }
    if (particles.length > 260) particles.splice(0, particles.length - 260);
    if (text) popups.push({ text, x, y: y - 12, life: .95, color });
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const particle = particles[i];
      particle.life -= dt;
      if (particle.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 109 * dt;
      ctx.globalAlpha = Math.min(1, particle.life / particle.total * 1.5);
      spark(ctx, particle.x, particle.y, particle.size, particle.color);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.life -= dt;
      if (popup.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      popup.y -= 37 * dt;
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      label(ctx, popup.text, popup.x, popup.y, popup.color, 17);
    }
    ctx.globalAlpha = 1;
  }

  function titleHero(game, palette) {
    ctx.save();
    ctx.translate(696, 449);
    ctx.scale(2.94, 2.94);
    platform(ctx, { x: -65, end: 89, y: 0, ground: false }, palette, -65);
    const hero = { x: 4, y: 0, facing: 1, grounded: true, vx: 0 };
    squirrel(ctx, hero, clock, true);
    ctx.restore();

    for (let i = 0; i < 4; i++) {
      const x = 562 + i * 89;
      const y = 279 - Math.sin(i / 3 * Math.PI) * 112 + Math.sin(clock * 3 + i) * 7;
      const halo = ctx.createRadialGradient(x, y, 2, x, y, 31);
      halo.addColorStop(0, '#fff0b877');
      halo.addColorStop(1, 'transparent');
      ellipse(ctx, x, y, 31, 31, halo);
      acorn(ctx, x, y, .65 + i * .08, -.26 + i * .15, true);
      spark(ctx, x + 14, y - 7, 4.5, '#fff5b6');
    }
    ctx.save();
    ctx.translate(810, 446);
    ctx.scale(1.32, 1.32);
    crate(ctx, 0, -16, .07);
    ctx.restore();
    const accent = palette[5];
    leaf(ctx, 845, 454, -.65, 31, palette[4], accent);
    leaf(ctx, 513, 451, 3.65, 29, palette[4], accent);
  }

  function draw(game, dt) {
    clock += reducedMotion ? 0 : dt;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const palette = PALETTES[game.stage.palette];
    const look = game.phase === 'ready';
    const camera = look ? 18 + Math.sin(clock * .35) * 14 : game.camera;
    scenery(ctx, background, palette, camera, clock);
    if (look) {
      titleHero(game, palette);
    } else {
      ctx.save();
      shake *= Math.max(0, 1 - dt * 12);
      ctx.translate(-camera + Math.sin(clock * 93) * shake, Math.cos(clock * 83) * shake * .56);
      const visible = (x, end = x) => end >= camera - 100 && x <= camera + W + 100;
      game.platforms.forEach(tile => {
        if (visible(tile.x, tile.end)) platform(ctx, tile, palette, camera);
      });
      if (visible(game.exit.x)) gate(ctx, game, clock);
      for (const prop of game.props) {
        if (visible(prop.x) && (prop.mode === 'idle' || prop.mode === 'thrown')) drawProp(ctx, prop);
      }
      for (const nut of game.nuts) {
        if (nut.taken || !visible(nut.x)) continue;
        const float = Math.sin(clock * 4 + nut.x * .055) * 4;
        ellipse(ctx, nut.x, nut.y + float, 16, 17, '#ffdc8b30');
        acorn(ctx, nut.x, nut.y + float, .71, Math.sin(clock * 3 + nut.x) * .18, true);
        if (Math.sin(clock * 5 + nut.x) > .62) spark(ctx, nut.x + 11, nut.y + float - 7, 4, '#fff8be');
      }
      game.foes.forEach(foe => { if (foe.alive && visible(foe.x)) foeSprite(ctx, foe, clock); });
      squirrel(ctx, game.player, clock);
      const pickable = game.phase === 'playing' && !game.player.held && nearbyProp(game);
      if (pickable) spark(ctx, pickable.x, pickable.y - 40 + Math.sin(clock * 5) * 3, 6, '#fff2ab');
      effects(dt);
      ctx.restore();
    }
    const vignette = ctx.createRadialGradient(535, 259, 235, 520, 260, 600);
    vignette.addColorStop(0, 'transparent');
    vignette.addColorStop(1, '#101a29a9');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  }

  return {
    resize, draw, burst,
    clear() { particles.length = 0; popups.length = 0; shake = 0; },
  };
}
