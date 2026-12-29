import { ATTACKS, CRITTERS, STAGES, WORLD } from './config.js';

const INK = '#291729';
const WHITE = '#fff0d3';
const TAU = Math.PI * 2;

function gradient(ctx, x1, y1, x2, y2, stops) {
  const fill = ctx.createLinearGradient(x1, y1, x2, y2);
  stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
  return fill;
}

function oval(ctx, x, y, rx, ry, fill, stroke, angle = 0, lineWidth = 2) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function shape(ctx, fill, stroke, draw, lineWidth = 2.2) {
  ctx.beginPath();
  draw(ctx);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function cover(ctx, image, x, y, width, height, anchor = .5) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const w = image.naturalWidth * scale;
  const h = image.naturalHeight * scale;
  ctx.drawImage(image, x + (width - w) * anchor, y + (height - h) / 2, w, h);
}

function ears(ctx, critter, fur, spots) {
  if (critter.kind === 'fox') {
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      shape(ctx, fur, INK, p => {
        p.moveTo(12, -70); p.quadraticCurveTo(17, -91, 28, -96);
        p.quadraticCurveTo(35, -91, 32, -65);
      });
      shape(ctx, '#b74d67', null, p => {
        p.moveTo(19, -72); p.quadraticCurveTo(22, -85, 28, -88); p.lineTo(28, -68);
      });
      ctx.restore();
    }
  } else if (critter.kind === 'bunny') {
    oval(ctx, -15, -86, 8, 19, fur, INK, -.24);
    oval(ctx, 13, -87, 8, 20, fur, INK, .29);
    oval(ctx, -16, -88, 3.8, 12, '#ea8fb9', null, -.24);
    oval(ctx, 14, -89, 3.8, 13, '#ea8fb9', null, .29);
  } else if (critter.kind === 'frog') {
    oval(ctx, -18, -71, 12, 12, fur, INK);
    oval(ctx, 17, -72, 12, 13, fur, INK);
  } else {
    const ear = critter.kind === 'panda' ? 10 : 8;
    oval(ctx, -23, -72, ear, ear, spots, INK);
    oval(ctx, 23, -73, ear, ear, spots, INK);
    oval(ctx, -23, -73, ear * .49, ear * .49, '#ca7a86');
    oval(ctx, 23, -74, ear * .49, ear * .49, '#ca7a86');
  }
}

function paintCritter(ctx, critter, image, pose) {
  const { bob = 0, fist = 0, stride = 0, guard = false } = pose;
  const fur = gradient(ctx, -13, -78, 22, -9, [[0, critter.cream], [.26, critter.base], [.70, critter.base], [1, critter.shade]]);
  const spots = critter.kind === 'panda' ? '#4f405a' : critter.shade;
  const wrap = gradient(ctx, -5, -45, 5, -24, [[0, '#fff3d4'], [.56, '#f6b97d'], [1, '#a95358']]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.translate(0, bob);
  if (image?.naturalWidth) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-32, -85, 64, 83, 22);
    ctx.clip();
    ctx.fillStyle = fur;
    ctx.fillRect(-32, -85, 64, 83);
    cover(ctx, image, -32, -85, 64, 83);
    ctx.strokeStyle = critter.accent;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
    oval(ctx, 24 + fist * .67, guard ? -51 : -33, 10, 10, wrap, INK);
    return;
  }

  if (critter.kind === 'fox' || critter.kind === 'otter' || critter.kind === 'bunny') {
    oval(ctx, -27, -15, critter.kind === 'bunny' ? 9 : 20, 8, fur, INK, .61);
    if (critter.kind === 'fox') oval(ctx, -39, -22, 7, 5, critter.cream, null, .61);
  }
  oval(ctx, -13 - stride, -5 - Math.max(0, stride), 13, 6.5, spots, INK, -.20);
  oval(ctx, 12 + stride, -5 + Math.min(0, stride), 14, 7, fur, INK, .07);
  oval(ctx, -2, -22, 21, 21, fur, INK, -.12);
  oval(ctx, 7, -20, 11, 13, critter.cream, null, .28);
  oval(ctx, -19, -31, 10, 10, wrap, INK, -.22);

  shape(ctx, '#e15c57', INK, p => {
    p.moveTo(11, -38); p.quadraticCurveTo(-16, -29, -25, -42);
    p.quadraticCurveTo(-33, -41, -39, -31 + bob); p.lineTo(-49, -34 + bob);
    p.quadraticCurveTo(-44, -46, -22, -51); p.lineTo(15, -46);
  }, 1.6);
  ears(ctx, critter, fur, spots);
  oval(ctx, 0, -57, 32, 23, fur, INK, -.09, 2.8);
  if (critter.kind === 'frog') {
    oval(ctx, -15, -68, 9, 8, critter.base);
    oval(ctx, 16, -68, 10, 8.5, critter.base);
  }
  oval(ctx, -14, -70, 9, 2.8, '#ffffff45', null, -.38);
  oval(ctx, 9, -49, 19, 10, critter.cream, null, -.06);

  const eyeY = critter.kind === 'frog' ? -64 : -58;
  if (critter.kind === 'panda') {
    oval(ctx, -11, eyeY, 9, 8, spots, null, -.44);
    oval(ctx, 16, eyeY, 8, 9, spots, null, .43);
  }
  for (const eyeX of [-9, 16]) {
    oval(ctx, eyeX, eyeY, 4.4, 5.8, '#fff8e5', null, -.16);
    oval(ctx, eyeX + 1.4, eyeY + .4, 2.9, 4.6, INK, null, -.14);
    oval(ctx, eyeX + 2, eyeY - 1.5, 1.25, 1.25, '#fff9ea');
  }
  oval(ctx, -19, -51, 4.5, 2.6, '#fa927f', null, .06);
  oval(ctx, 25, -51, 3.9, 2.2, '#fa927f', null, -.25);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(5, -47);
  ctx.quadraticCurveTo(11, -42, 17, -47);
  ctx.stroke();
  if (critter.kind !== 'frog') oval(ctx, 9, -50, 4.3, 2.9, INK, null, -.09);
  if (critter.kind === 'otter') {
    oval(ctx, 1, -47, 1, 1, spots);
    oval(ctx, 19, -47, 1, 1, spots);
  }

  const gloveX = guard ? 26 : 24 + fist;
  const gloveY = guard ? -53 : -28 - fist * .14;
  oval(ctx, gloveX - 8, gloveY + 3, 12, 8, fur, INK, -.38);
  oval(ctx, gloveX, gloveY, 12, 11, wrap, INK, -.19, 2.5);
  oval(ctx, gloveX + 2, gloveY - 4, 5, 2.1, '#fff7deaa', null, -.19);
}

function drawBackdrop(ctx, w, h, ground, stage, background) {
  ctx.fillStyle = gradient(ctx, 0, 0, 0, h, [[0, '#211729'], [.65, stage.sky], [1, stage.floor]]);
  ctx.fillRect(0, 0, w, h);
  if (background.naturalWidth) {
    const portrait = w / h < .9;
    cover(ctx, background, 0, 0, w, portrait ? h * .91 : h, portrait ? .81 : .5);
  }
  const halo = ctx.createRadialGradient(w * .55, h * .56, 0, w * .55, h * .56, Math.max(w, h) * .6);
  halo.addColorStop(0, stage.glow + '42');
  halo.addColorStop(.51, stage.sky + '27');
  halo.addColorStop(1, '#150f20c7');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);
  const haze = gradient(ctx, 0, ground - h * .28, 0, ground, [[0, '#00000000'], [.65, stage.sky + '45'], [1, stage.glow + '54']]);
  ctx.fillStyle = haze;
  ctx.fillRect(0, ground - h * .28, w, h * .28);

  const rim = ground - h * .10;
  ctx.fillStyle = gradient(ctx, 0, rim, 0, h, [[0, stage.floor], [.25, '#281c32'], [1, '#160f20']]);
  ctx.fillRect(0, rim, w, h - rim);
  ctx.fillStyle = stage.glow + '86';
  ctx.fillRect(0, rim, w, 1);
  ctx.fillStyle = '#130d17';
  ctx.fillRect(0, rim + 4, w, 3);
  ctx.strokeStyle = stage.glow + '25';
  ctx.lineWidth = 1;
  for (let tile = -8; tile <= 8; tile += 1) {
    ctx.beginPath();
    ctx.moveTo(w * .5 + tile * w * .09, rim);
    ctx.lineTo(w * .5 + tile * w * .28, h);
    ctx.stroke();
  }
  for (const fraction of [.12, .28, .53, .85]) {
    const y = rim + (h - rim) * fraction;
    ctx.fillStyle = stage.glow + '21';
    ctx.fillRect(0, y, w, 1);
  }
  oval(ctx, w / 2, ground - 2, w * .36, h * .088, '#ffffff05', stage.glow + '6b', 0, 2);
  oval(ctx, w / 2, ground - 2, w * .335, h * .072, null, stage.glow + '31', 0, 1);
  const radius = Math.min(w * .11, h * .13);
  shape(ctx, stage.glow + '23', null, p => {
    p.moveTo(w / 2 - radius * .17, ground - radius * .28);
    p.lineTo(w / 2 + radius * .44, ground - radius * .28);
    p.lineTo(w / 2 + radius * .05, ground - radius * .035);
    p.lineTo(w / 2 + radius * .42, ground - radius * .035);
    p.lineTo(w / 2 - radius * .35, ground + radius * .29);
    p.lineTo(w / 2 - radius * .13, ground + radius * .025);
    p.lineTo(w / 2 - radius * .43, ground + radius * .025);
  });
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const board = document.createElement('canvas');
  const boardCtx = board.getContext('2d');
  const background = new Image();
  const images = new Map();
  const imageRequests = new Map();
  const particles = [];
  const popups = [];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 1, height = 1, density = 1, lastBackdrop = '', shake = 0;
  background.src = './assets/bg.jpg';

  function setImage(id, src, onready) {
    const image = new Image();
    imageRequests.set(id, image);
    image.onload = () => {
      const current = imageRequests.get(id) === image;
      if (current) {
        imageRequests.delete(id);
        images.set(id, image);
      }
      onready?.(true, current);
    };
    image.onerror = () => {
      const current = imageRequests.get(id) === image;
      if (current) imageRequests.delete(id);
      onready?.(false, current);
    };
    image.src = src;
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const nextWidth = Math.max(1, bounds.width);
    const nextHeight = Math.max(1, bounds.height);
    const nextDensity = Math.min(window.devicePixelRatio || 1, 2);
    if (nextWidth === width && nextHeight === height && nextDensity === density) return;
    width = nextWidth;
    height = nextHeight;
    density = nextDensity;
    canvas.width = board.width = Math.round(width * density);
    canvas.height = board.height = Math.round(height * density);
    lastBackdrop = '';
  }

  function portrait(target, id) {
    const p = target.getContext('2d');
    p.clearRect(0, 0, target.width, target.height);
    p.save();
    p.translate(target.width * .50, target.height * 1.04);
    p.scale(target.width / 74, target.width / 74);
    p.translate(0, 31);
    paintCritter(p, CRITTERS[id], images.get(id), {});
    p.restore();
  }

  function burst(event) {
    if (!['light', 'heavy', 'block'].includes(event.type)) return;
    const heavy = event.type === 'heavy';
    const guard = event.type === 'block';
    const tint = guard ? '#a2ffeb' : heavy ? '#ffb46a' : '#ffe3a3';
    for (let index = 0; index < (heavy ? 23 : 13); index += 1) {
      const angle = Math.random() * TAU;
      const speed = 32 + Math.random() * (heavy ? 225 : 145);
      particles.push({ x: event.x, y: event.y, vx: Math.cos(angle) * speed + event.direction * 29,
        vy: Math.sin(angle) * speed, life: .37 + Math.random() * .23, tint, size: 1 + Math.random() * 3 });
    }
    popups.push({ x: event.x, y: event.y + 20, life: .72, tint,
      text: guard ? 'GUARD' : event.combo > 1 ? event.combo + ' HIT  +' + event.points : event.points ? '+' + event.points : 'HIT',
      points: event.points, combo: event.combo, type: event.type });
    shake = reduce.matches ? 0 : heavy ? .21 : guard ? .06 : .12;
  }

  function drawFighter(f, x, ground, scale, time, marker, idle) {
    const bob = reduce.matches ? 0 : Math.sin(time * (Math.abs(f.vx) > 12 ? 20 : 5)) * (idle ? 2 : 1.25);
    const attack = f.attack && ATTACKS[f.attack.name];
    const swing = attack ? Math.max(0, 1 - Math.abs(f.attack.time - attack.startup - .04) / .15) : 0;
    const tint = marker === 'YOU' ? '#98efcb' : '#ffad94';
    oval(ctx, x, ground, scale * (35 - f.y * .18), scale * 6, '#100a19b5');
    if (marker) {
      oval(ctx, x, ground + 3, scale * 30, scale * 6, null, tint + 'a0', 0, 1.4);
      ctx.font = '800 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = tint;
      ctx.fillText(marker, x, ground + Math.max(20, scale * 14));
    }

    ctx.save();
    ctx.translate(x, ground - f.y * scale);
    ctx.scale(scale * f.face, scale);
    ctx.rotate(f.stun ? -.14 : -.08 * swing);
    if (!marker) {
      const light = ctx.createRadialGradient(0, -42, 12, 0, -44, 66);
      light.addColorStop(0, CRITTERS[f.id].accent + '59');
      light.addColorStop(1, CRITTERS[f.id].accent + '00');
      ctx.fillStyle = light;
      ctx.fillRect(-66, -110, 132, 132);
    }
    if (f.guard) {
      oval(ctx, 16, -41, 29, 41, '#78fff323', '#9dffe691', .13, 1.6);
      oval(ctx, 18, -42, 25, 37, null, '#c6fff259', .13, 1);
    }
    if (swing > .5) {
      ctx.beginPath();
      ctx.ellipse(25, -32, 34, 21, -.23, -.9, 1.28);
      ctx.strokeStyle = f.attack.name === 'heavy' ? '#ffb76aa0' : '#ffecd094';
      ctx.lineWidth = f.attack.name === 'heavy' ? 6 : 3;
      ctx.stroke();
    }
    if (f.flash > .07) ctx.globalAlpha = .78;
    paintCritter(ctx, CRITTERS[f.id], images.get(f.id), {
      bob, fist: 24 * swing - (attack && f.attack.time < attack.startup * .7 ? 7 : 0),
      guard: f.guard, stride: Math.min(5, Math.abs(f.vx) / 31) * Math.sin(time * 20),
    });
    ctx.restore();
  }

  function drawEffects(origin, unit, ground, dt) {
    ctx.textAlign = 'center';
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy -= 280 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.strokeStyle = p.tint;
      ctx.lineWidth = p.size * unit;
      ctx.beginPath();
      ctx.moveTo(origin + p.x * unit, ground - p.y * unit);
      ctx.lineTo(origin + (p.x - p.vx * .031) * unit, ground - (p.y - p.vy * .031) * unit);
      ctx.stroke();
    }
    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) { popups.splice(i, 1); continue; }
      const x = origin + p.x * unit;
      const y = ground - (p.y + (reduce.matches ? 0 : (.72 - p.life) * 55)) * unit;
      if (p.life > .54) oval(ctx, x, ground - (p.y - 20) * unit, (.76 - p.life) * 129 * unit, (.76 - p.life) * 100 * unit, null, p.tint, -.2, 2);
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.font = 'italic 900 ' + Math.round((p.combo > 1 ? 22 : 16) * Math.max(.9, unit)) + 'px system-ui';
      ctx.lineWidth = 4;
      ctx.strokeStyle = INK;
      ctx.fillStyle = p.tint;
      const label = p.combo > 1 && !p.points ? p.combo + ' HIT' : p.text;
      ctx.strokeText(label, x, y);
      ctx.fillText(label, x, y);
    }
    ctx.globalAlpha = 1;
  }

  function render(game, selected, time, dt) {
    const title = game.phase === 'title';
    const wide = width / height > 1.16 && width > 590;
    const ground = height * (title && !wide ? .80 : .76);
    const stage = STAGES[game.stageIndex];
    const backdrop = [game.stageIndex, ground, background.complete, background.naturalWidth].join('|');
    if (backdrop !== lastBackdrop) {
      boardCtx.setTransform(density, 0, 0, density, 0, 0);
      drawBackdrop(boardCtx, width, height, ground, stage, background);
      lastBackdrop = backdrop;
    }
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.drawImage(board, 0, 0, width, height);
    ctx.save();
    shake = Math.max(0, shake - dt);
    if (shake) ctx.translate(Math.sin(time * 113) * shake * 23, Math.cos(time * 97) * shake * 14);
    const liveTime = reduce.matches ? 0 : time;
    for (let i = 0; i < 30; i += 1) {
      const x = ((i * 137.31 + Math.sin(liveTime * .55 + i) * 21) % width + width) % width;
      const y = ground * (1 - ((i * .117 + liveTime * (.025 + i % 3 * .007)) % 1));
      ctx.globalAlpha = .28 + Math.sin(i + liveTime * 2) * .19;
      oval(ctx, x, y, i % 5 ? 1 : 2.2, i % 5 ? 1 : 2.2, stage.glow);
    }
    ctx.globalAlpha = 1;
    const unit = Math.min((width - 12) / WORLD.width, height / 195, 1.72);
    const origin = (width - WORLD.width * unit) / 2;
    if (title) {
      const id = selected < 0 ? Math.floor(time / 2) % CRITTERS.length : selected;
      const rivalId = wide && id !== 1 ? 1 : (id + 1) % CRITTERS.length;
      const pose = { ...game.player, id, face: 1, y: 0, attack: null, guard: false, stun: 0, flash: 0, vx: 0 };
      const scale = Math.min(width * (wide ? .00194 : .0044), height * (wide ? .0061 : .0034));
      drawFighter(pose, width * (wide ? .57 : .30), ground, scale, time, '', true);
      drawFighter({ ...pose, id: rivalId, face: -1 }, width * (wide ? .80 : .71), ground, scale, time + .9, '', true);
    } else {
      drawFighter(game.player, origin + game.player.x * unit, ground, unit, time, 'YOU', false);
      drawFighter(game.rival, origin + game.rival.x * unit, ground, unit, time + .8, 'RIVAL', false);
      drawEffects(origin, unit, ground, dt);
    }
    ctx.restore();
  }

  return {
    render, resize, portrait, burst, setImage,
    clear() { particles.length = 0; popups.length = 0; shake = 0; },
  };
}
