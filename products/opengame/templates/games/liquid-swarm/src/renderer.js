import { FIELD, PALETTES, RULES } from './config.js';

const { width: W, height: H, left, right, top, bottom } = FIELD;
const TAU = Math.PI * 2;
const surface = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
const circle = (ctx, x, y, radius) => {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
};

function bead(palette, charged = false) {
  const sprite = surface(128, 128);
  const ctx = sprite.getContext('2d');
  ctx.save();
  ctx.translate(64, 61);
  ctx.shadowColor = '#000b';
  ctx.shadowBlur = 9;
  ctx.shadowOffsetY = 8;
  const shell = ctx.createRadialGradient(-14, -20, 2, 2, 4, 54);
  shell.addColorStop(0, palette.light);
  shell.addColorStop(.33, palette.mid);
  shell.addColorStop(.76, palette.dark);
  shell.addColorStop(.95, '#15263a');
  shell.addColorStop(1, palette.mid);
  ctx.fillStyle = shell;
  ctx.beginPath();
  if (charged) {
    for (let i = 0; i < 24; i++) {
      const angle = i * TAU / 24;
      const r = i % 2 ? 40 : 48;
      ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
    }
    ctx.closePath();
  } else {
    ctx.arc(0, 0, 48, 0, TAU);
  }
  ctx.fill();
  ctx.restore();

  ctx.translate(64, 61);
  ctx.save();
  ctx.rotate(-.55);
  ctx.fillStyle = '#ffffffb8';
  ctx.beginPath();
  ctx.ellipse(-9, -26, 15, 4.5, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffffff72';
  circle(ctx, 9, -26, 2.5);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = palette.mid + 'ba';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, charged ? 35 : 42, .3, Math.PI - .35);
  ctx.stroke();
  if (charged) {
    ctx.fillStyle = '#49223c';
    ctx.beginPath();
    ctx.moveTo(5, -21);
    ctx.lineTo(-12, 4);
    ctx.lineTo(-1, 4);
    ctx.lineTo(-5, 22);
    ctx.lineTo(13, -4);
    ctx.lineTo(2, -4);
    ctx.closePath();
    ctx.fill();
  }
  return sprite;
}

function makeBackdrop(photo) {
  const canvas = surface(W, H);
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, H);
  gradient.addColorStop(0, '#142834');
  gradient.addColorStop(.62, '#555555');
  gradient.addColorStop(1, '#171b2c');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, W, H);
  if (photo?.naturalWidth) {
    const scale = Math.max(W / photo.naturalWidth, H / photo.naturalHeight);
    const w = photo.naturalWidth * scale;
    const h = photo.naturalHeight * scale;
    ctx.drawImage(photo, (W - w) / 2, (H - h) / 2, w, h);
  }
  const shade = ctx.createLinearGradient(0, 0, W, H);
  shade.addColorStop(0, '#091a26a6');
  shade.addColorStop(.62, '#0a1c2970');
  shade.addColorStop(1, '#061322a3');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  return canvas;
}

function terrain(ctx) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left - 10, top - 13, right - left + 20, bottom - top + 26, 18);
  ctx.fillStyle = '#071b25b3';
  ctx.fill();
  ctx.strokeStyle = '#c7ffe334';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.clip();
  ctx.fillStyle = '#d4ffea30';
  for (let x = 34; x < W - 26; x += 21) {
    for (let z = 98; z < bottom + 10; z += 21) ctx.fillRect(x, z, 1.15, 1.15);
  }
  ctx.restore();
}

function ring(ctx, x, z, radius, color, thickness = 1) {
  circle(ctx, x, z, radius);
  ctx.strokeStyle = color;
  ctx.lineWidth = thickness;
  ctx.stroke();
}

function glow(ctx, x, z, radius, color, alpha = '48') {
  const gradient = ctx.createRadialGradient(x, z, 0, x, z, radius);
  gradient.addColorStop(0, color + alpha);
  gradient.addColorStop(1, color + '00');
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, z - radius, radius * 2, radius * 2);
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const sprites = Object.fromEntries(Object.entries(PALETTES).map(([name, palette]) => [name, bead(palette, name === 'hazard')]));
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const portrait = matchMedia('(orientation: portrait)');
  const fieldLayer = surface(W, H);
  terrain(fieldLayer.getContext('2d'));
  let backdrop = makeBackdrop();
  const photo = new Image();
  photo.onload = () => { backdrop = makeBackdrop(photo); };
  photo.src = './assets/bg.jpg';

  const particles = [];
  const labels = [];
  const wake = [];
  let shake = 0;
  let clock = 0;
  let wakeTime = 0;
  let width = canvas.clientWidth;
  let height = canvas.clientHeight;
  new ResizeObserver(([{ contentRect }]) => {
    width = contentRect.width;
    height = contentRect.height;
  }).observe(canvas);
  const motes = Array.from({ length: 40 }, (_, i) => ({
    x: (i * 147.53) % W, z: (i * 87.37) % H, size: .55 + i % 4 * .35,
  }));

  function drawBead(name, x, z, radius, tilt = 0) {
    const size = radius * 128 / 48;
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(tilt);
    ctx.drawImage(sprites[name], -size / 2, -size * (61 / 128), size, size);
    ctx.restore();
  }

  function titleArt(time, theme) {
    const palette = PALETTES[theme];
    const cx = portrait.matches ? W / 2 : 661;
    const cz = 258 + Math.sin(time * 1.3) * 8;
    glow(ctx, cx, cz, 218, palette.glow, '60');
    ctx.save();
    ctx.translate(cx, cz);

    for (let i = 0; i < 4; i++) {
      ctx.save();
      ctx.rotate(-.53 + i * .19);
      ctx.beginPath();
      ctx.ellipse(0, 0, 154 + i * 19, 63 + i * 13, 0, .16, TAU - .16);
      ctx.strokeStyle = palette.mid + (i === 1 ? '85' : '3d');
      ctx.lineWidth = i === 1 ? 1.5 : 1;
      if (i === 3) ctx.setLineDash([2, 7]);
      ctx.stroke();
      ctx.restore();
    }
    ring(ctx, 0, 0, 116, palette.mid + '3e');
    ring(ctx, 0, 0, 134, palette.mid + '23');

    for (let i = 0; i < 18; i++) {
      const angle = i * 2.39996 + time * (i % 2 ? .37 : -.26);
      const r = 116 + i * 3.6;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r * .69 - x * .24;
      if (z < 0) drawBead(theme, x, z, 2 + (i * 5 % 13));
    }
    drawBead(theme, 0, 0, 77, -.21);
    drawBead(theme, -59, 34, 27, -.25);
    drawBead(theme, 58, 29, 34, .18);
    drawBead(theme, 45, -57, 28, -.28);
    drawBead(theme, -31, -63, 18, .12);
    drawBead(theme, 14, 63, 21, -.2);
    for (let i = 0; i < 18; i++) {
      const angle = i * 2.39996 + time * (i % 2 ? .37 : -.26);
      const r = 116 + i * 3.6;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r * .69 - x * .24;
      if (z >= 0) drawBead(theme, x, z, 2 + (i * 5 % 13));
    }

    for (const [x, z, size] of [[-171, -77, 9], [155, -97, 15], [177, 53, 8], [-128, 113, 11], [94, 123, 6]]) {
      ctx.fillStyle = palette.light;
      ctx.beginPath();
      ctx.moveTo(x - size, z);
      ctx.quadraticCurveTo(x, z - 1, x, z - size);
      ctx.quadraticCurveTo(x + 1, z, x + size, z);
      ctx.quadraticCurveTo(x, z + 1, x, z + size);
      ctx.quadraticCurveTo(x - 1, z, x - size, z);
      ctx.fill();
    }
    ctx.restore();
  }

  function playField(game, time, theme) {
    const palette = PALETTES[theme];
    ctx.drawImage(fieldLayer, 0, 0);
    const { player, level } = game;
    if (game.target && !game.result) {
      const { x, z } = game.target;
      ctx.save();
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      ctx.moveTo(player.x, player.z);
      ctx.lineTo(x, z);
      ctx.strokeStyle = palette.mid + '70';
      ctx.stroke();
      ctx.setLineDash([]);
      ring(ctx, x, z, 9, palette.mid + 'a5');
      ctx.restore();
    }

    const gate = level.gate;
    const open = game.gateOpen;
    const color = open ? palette.mid : '#93aab5';
    glow(ctx, gate.x, gate.z, 56, open ? palette.glow : color, open ? '6b' : '2c');
    ring(ctx, gate.x, gate.z, 30, color + 'dd', 2);
    ring(ctx, gate.x, gate.z, 23, color + '65');
    ctx.save();
    ctx.translate(gate.x, gate.z);
    ctx.rotate(time * (open ? .95 : .23));
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, 34, i * TAU / 4, i * TAU / 4 + .44);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = color;
    if (open) {
      drawBead(theme, gate.x, gate.z, 12 + Math.sin(time * 4) * 2);
    } else {
      ctx.fillRect(gate.x - 6, gate.z - 1, 12, 9);
      ctx.beginPath();
      ctx.arc(gate.x, gate.z - 1, 4, Math.PI, TAU);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.font = '700 9px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(open ? 'OPEN' : 'GATE', gate.x, gate.z + 45);

    level.patrols.forEach(patrol => {
      ctx.beginPath();
      ctx.moveTo(patrol.x - patrol.swingX, patrol.z - patrol.swingZ);
      ctx.lineTo(patrol.x + patrol.swingX, patrol.z + patrol.swingZ);
      ctx.setLineDash([3, 6]);
      ctx.strokeStyle = '#ff806f70';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    });
    game.drops.forEach((drop, i) => {
      if (drop.collected) return;
      const bob = Math.sin(time * 3 + i) * 2.5;
      ring(ctx, drop.x, drop.z, 19, palette.mid + '42');
      glow(ctx, drop.x, drop.z, 28, palette.glow, '36');
      drawBead(theme, drop.x, drop.z + bob, 10, -.18);
    });
    game.hazards.forEach((hazard, i) => {
      ring(ctx, hazard.x, hazard.z, hazard.radius + RULES.swarmRadius, '#ff82636c');
      glow(ctx, hazard.x, hazard.z, hazard.radius * 2.2, PALETTES.hazard.glow, '52');
      drawBead('hazard', hazard.x, hazard.z, hazard.radius + 2, time * (i % 2 ? -1.4 : 1.4));
    });

    for (const echo of wake) {
      ctx.globalAlpha = echo.life * .65;
      drawBead(theme, echo.x, echo.z, 2 + echo.life * 5);
    }
    ctx.globalAlpha = game.invulnerable && !motion.matches && Math.sin(game.elapsed * 34) > .25 ? .52 : 1;
    glow(ctx, player.x, player.z, 52, palette.glow, '6b');
    const stretch = Math.hypot(player.vx, player.vz) / RULES.speed;
    for (let i = 0; i < 8; i++) {
      const angle = time * (i % 2 ? -.9 : 1.65) + i * TAU / 8;
      const r = 12 + i % 3 * 4 + stretch * 3;
      drawBead(theme, player.x + Math.cos(angle) * r, player.z + Math.sin(angle) * r * .8, 3 + i % 3 * 1.35);
    }
    drawBead(theme, player.x, player.z, 13.5);
    ctx.globalAlpha = 1;
  }

  function burst(event, theme) {
    const palette = event.type === 'hit' || event.type === 'loss' ? PALETTES.hazard : PALETTES[theme];
    const count = event.type === 'drop' ? 12 : 34;
    for (let i = 0; i < count; i++) {
      const angle = i * TAU / count + Math.random() * .32;
      const speed = 35 + Math.random() * 132;
      const duration = .35 + Math.random() * .44;
      particles.push({
        x: event.x, z: event.z, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed,
        size: 1 + Math.random() * 3, duration, life: duration, color: i % 3 ? palette.mid : palette.light,
      });
    }
    if (event.type === 'drop' || event.type === 'open' || event.type === 'hit') {
      const text = event.type === 'drop' ? '+' + event.points + (event.combo > 1 ? '  ×' + event.combo : '')
        : event.type === 'open' ? 'GATE OPEN' : '−1 STABILITY';
      labels.push({ x: event.x, z: event.z, text, life: .9, color: palette.light });
    }
    if (event.type !== 'drop') shake = event.type === 'open' ? 3 : 8;
  }

  function paintEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.vz += 45 * dt;
      ctx.globalAlpha = p.life / p.duration;
      ctx.fillStyle = p.color;
      circle(ctx, p.x, p.z, p.size * ctx.globalAlpha + .5);
      ctx.fill();
    }

    ctx.font = '800 17px system-ui';
    ctx.textAlign = 'center';
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) {
        labels.splice(i, 1);
        continue;
      }
      const x = Math.min(W - 72, Math.max(72, label.x));
      const z = label.z - 22 - (.9 - label.life) * 33;
      ctx.globalAlpha = Math.min(1, label.life * 4);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#081623';
      ctx.fillStyle = label.color;
      ctx.strokeText(label.text, x, z);
      ctx.fillText(label.text, x, z);
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, dt) {
    const pixelRatio = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(width * pixelRatio));
    const h = Math.max(1, Math.round(height * pixelRatio));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(w / W, 0, 0, h / H, 0, 0);
    if (game.phase !== 'paused') clock += dt;
    const time = motion.matches ? 0 : clock;
    const theme = game.level.theme;
    if (portrait.matches) ctx.clearRect(0, 0, W, H);
    else ctx.drawImage(backdrop, 0, 0);
    ctx.fillStyle = '#ddfff0';
    for (const [i, mote] of motes.entries()) {
      ctx.globalAlpha = .12 + .17 * (.5 + Math.sin(time * 1.7 + i) * .5);
      circle(ctx, (mote.x + time * (4 + i % 4)) % W, mote.z + Math.sin(time + i) * 8, mote.size);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (game.phase === 'title') {
      titleArt(time, theme);
      return;
    }

    if (game.phase === 'playing') {
      wakeTime += dt;
      if (wakeTime >= .034 && Math.hypot(game.player.vx, game.player.vz) > 1) {
        wakeTime = 0;
        wake.push({ ...game.player, life: .85 });
      }
      for (const point of wake) point.life -= dt * 1.9;
      while (wake[0]?.life <= 0) wake.shift();
    }
    const effectDt = game.phase === 'paused' ? 0 : dt;
    shake = Math.max(0, shake - effectDt * 38);
    ctx.save();
    if (shake > 0 && !motion.matches) ctx.translate(Math.sin(time * 91) * shake, Math.cos(time * 82) * shake * .55);
    playField(game, time, theme);
    paintEffects(effectDt);
    ctx.restore();
  }

  return {
    draw, burst,
    reset() {
      particles.length = labels.length = wake.length = 0;
      shake = wakeTime = 0;
    },
  };
}
