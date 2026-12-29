import { FIELD, PALETTE, RULES } from './config.js';
import { traceAim } from './game.js';

const { width, height, left, right, top, bottom } = FIELD;
const tau = Math.PI * 2;
const droneColors = {
  target: ['#ffd3d7', '#ff7581', '#8c264b', '#361c36'],
  mover: ['#f1d8ff', '#cf98ff', '#693d9d', '#2c2148'],
  shield: ['#fff1bb', '#ffcc76', '#987044', '#3b292b'],
};

function shape(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
}

function line(ctx, x, y, endX, endY) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.stroke();
}

function gradient(ctx, y, endY, colors) {
  const fill = ctx.createLinearGradient(0, y, 0, endY);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function rails(ctx) {
  ctx.fillStyle = '#060e1b';
  ctx.fillRect(left - 9, top - 9, right - left + 18, bottom - top + 18);
  ctx.strokeStyle = '#304865';
  ctx.strokeRect(left - 9.5, top - 9.5, right - left + 19, bottom - top + 19);

  const floor = ctx.createLinearGradient(left, top, right, bottom);
  floor.addColorStop(0, '#15243adf');
  floor.addColorStop(.52, '#14223892');
  floor.addColorStop(1, '#0f263de0');
  ctx.fillStyle = floor;
  ctx.fillRect(left, top, right - left, bottom - top);
  ctx.lineWidth = 1;
  for (let x = left + 28; x < right; x += 28) {
    ctx.strokeStyle = (x - left) % 112 ? '#80caff13' : '#80caff25';
    line(ctx, x + .5, top, x + .5, bottom);
  }
  for (let y = top + 28; y < bottom; y += 28) {
    ctx.strokeStyle = (y - top) % 112 ? '#80caff13' : '#80caff25';
    line(ctx, left, y + .5, right, y + .5);
  }
  ctx.strokeStyle = '#436782';
  ctx.strokeRect(left + .5, top + .5, right - left - 1, bottom - top - 1);
  for (const x of [left, right]) {
    for (const y of [top, bottom]) {
      const dx = x === left ? 1 : -1;
      const dy = y === top ? 1 : -1;
      ctx.strokeStyle = PALETTE.rail;
      ctx.lineWidth = 3;
      line(ctx, x, y, x + 27 * dx, y);
      line(ctx, x, y, x, y + 25 * dy);
    }
  }
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#659bb0a0';
  for (let x = left + 49; x < right - 25; x += 28) line(ctx, x, bottom + 3, x, bottom + 6);
  for (let y = top + 38; y < bottom - 20; y += 28) line(ctx, right + 3, y, right + 6, y);
}

function drawWall(ctx, wall) {
  const { x, y, w, h } = wall;
  ctx.fillStyle = '#040a14a8';
  ctx.fillRect(x + 4, y + 7, w, h);
  ctx.fillStyle = gradient(ctx, y, y + h, ['#546681', '#26364e', '#314762']);
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#85a3c0';
  ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
  ctx.strokeStyle = '#12203a';
  ctx.strokeRect(x + 5.5, y + 5.5, w - 11, h - 11);
  ctx.fillStyle = '#ffcd81a6';
  if (w > h) {
    for (let offset = 10; offset < w - 8; offset += 13) ctx.fillRect(x + offset, y + 2, 6, 2);
  } else {
    for (let offset = 10; offset < h - 8; offset += 13) ctx.fillRect(x + 2, y + offset, 2, 6);
  }
  ctx.fillStyle = '#bcd5ed';
  for (const bx of [x + 7, x + w - 8]) {
    for (const by of [y + 7, y + h - 8]) ctx.fillRect(bx, by, 2, 2);
  }
}

function drawLauncher(ctx, player, flash) {
  const { x, y, angle } = player;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#030a15a6';
  ctx.beginPath();
  ctx.ellipse(2, 6, 31, 27, 0, 0, tau);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, 30, 0, tau);
  ctx.fillStyle = gradient(ctx, -30, 30, ['#39638a', '#0e1b2d', '#172d47']);
  ctx.fill();
  ctx.strokeStyle = '#6196ae';
  ctx.stroke();
  ctx.setLineDash([9, 5]);
  ctx.strokeStyle = '#72eaff8a';
  ctx.beginPath();
  ctx.arc(0, 0, 24, 0, tau);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.rotate(angle);
  shape(ctx, [[-19, -13], [-11, -20], [9, -20], [17, -12], [32, -10], [35, -5],
    [35, 5], [32, 10], [17, 12], [9, 20], [-11, 20], [-19, 13]]);
  ctx.fillStyle = gradient(ctx, -20, 20, ['#c1eeff', '#5288ab', '#1f365a']);
  ctx.fill();
  ctx.strokeStyle = '#9eeaff';
  ctx.stroke();
  ctx.fillStyle = gradient(ctx, -7, 7, ['#d9faff', '#55d6f3', '#1f5678']);
  ctx.fillRect(6, -7, 29, 14);
  ctx.fillStyle = '#122940';
  ctx.fillRect(30, -4, 6, 8);
  ctx.fillStyle = PALETTE.player;
  ctx.shadowColor = PALETTE.player;
  ctx.shadowBlur = 11;
  ctx.fillRect(-12, -3, 14, 6);
  if (flash > 0) {
    ctx.globalAlpha = Math.min(1, flash * 13);
    shape(ctx, [[33, -6], [57, 0], [33, 6], [39, 0]]);
    ctx.fillStyle = '#e4ffff';
    ctx.fill();
  }
  ctx.restore();
}

function drawDrone(ctx, target, time) {
  if (!target.alive) return;
  const { x, y, kind } = target;
  const [light, accent, middle, dark] = droneColors[kind];
  ctx.save();
  ctx.translate(x, y);
  if (target.axis) {
    const offset = target.origin - target[target.axis];
    ctx.strokeStyle = '#e1b3ff60';
    ctx.setLineDash([4, 5]);
    if (target.axis === 'x') line(ctx, offset - target.range, 0, offset + target.range, 0);
    else line(ctx, 0, offset - target.range, 0, offset + target.range);
    ctx.setLineDash([]);
  }

  ctx.fillStyle = '#050b1799';
  ctx.beginPath();
  ctx.ellipse(4, 7, 23, 18, 0, 0, tau);
  ctx.fill();
  shape(ctx, [[-20, -6], [-12, -15], [10, -15], [20, -6], [20, 6], [11, 15], [-11, 15], [-20, 6]]);
  ctx.fillStyle = gradient(ctx, -15, 15, [light, middle, dark]);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.stroke();

  ctx.fillStyle = '#121526';
  ctx.fillRect(-11, -4, 22, 8);
  ctx.strokeStyle = '#ffffff55';
  line(ctx, -10, -9, 9, -9);
  ctx.shadowColor = accent;
  ctx.shadowBlur = 9;
  ctx.fillStyle = light;
  const eye = Math.sin(time * 2.2 + x) * 3;
  ctx.fillRect(eye - 4, -2, 8, 4);
  ctx.shadowBlur = 0;
  if (kind === 'shield') {
    ctx.save();
    ctx.rotate(time * .6);
    ctx.strokeStyle = '#ffd68ddd';
    ctx.lineWidth = 1.7;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, 23, i * tau / 3, i * tau / 3 + 1.42);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const bg = backdrop.getContext('2d');
  const photo = new Image();
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let dirty = true;
  let stage;
  let aim;
  let path;
  let flash = 0;
  let shake = 0;
  let particles = [];
  let labels = [];
  let trail = [];
  let lastShot;
  photo.onload = () => { dirty = true; };
  photo.src = './assets/bg.jpg';

  function staticLayer() {
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    bg.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    const fill = bg.createLinearGradient(0, 0, width, height);
    fill.addColorStop(0, '#182943');
    fill.addColorStop(.55, '#0a1222');
    fill.addColorStop(1, '#201f3a');
    bg.fillStyle = fill;
    bg.fillRect(0, 0, width, height);
    if (photo.naturalWidth) {
      const scale = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * scale;
      const h = photo.naturalHeight * scale;
      bg.globalAlpha = .86;
      bg.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
      bg.globalAlpha = 1;
    }
    const light = bg.createRadialGradient(715, 197, 14, 715, 197, 455);
    light.addColorStop(0, '#2797d04a');
    light.addColorStop(.64, '#356da21d');
    light.addColorStop(1, '#06091600');
    bg.fillStyle = light;
    bg.fillRect(0, 0, width, height);
    rails(bg);

    const fieldGlow = bg.createRadialGradient(633, 257, 22, 633, 257, 390);
    fieldGlow.addColorStop(0, '#489cc438');
    fieldGlow.addColorStop(1, '#12315f00');
    bg.fillStyle = fieldGlow;
    bg.fillRect(left, top, right - left, bottom - top);
    bg.font = '800 10px system-ui';
    bg.fillStyle = '#9bc7e06e';
    bg.fillText('RICOCHET RANGE', right - 106, top + 19);
    dirty = false;
  }

  function reset() {
    aim = undefined;
    shake = 0;
    flash = 0;
    particles = [];
    labels = [];
    trail = [];
    lastShot = null;
  }

  function emit(event) {
    const { type, x, y } = event;
    if (type === 'win' || type === 'loss') return;
    if (type === 'fire') {
      flash = .14;
      shake = Math.max(shake, 2);
    }

    const color = { fire: PALETTE.shot, bank: PALETTE.bank, block: PALETTE.shield, hit: PALETTE[event.kind] }[type];
    const count = type === 'hit' ? 24 : 10;
    if (type === 'hit') {
      shake = Math.max(shake, 6);
      labels.push({ x, y: y - 21, life: 1.08, color, text: '+' + event.points });
      if (event.chain > 1) labels.push({ x, y: y + 9, life: 1.2, color: PALETTE.bank, text: event.chain + '× COMBO' });
    }
    if (type === 'block') labels.push({ x, y: y - 24, life: .9, color, text: 'BANK TO BREAK' });

    for (let i = 0; i < (reduced ? 4 : count); i++) {
      const angle = Math.random() * tau;
      const speed = 50 + Math.random() * 150;
      particles.push({
        x: x + (type === 'fire' ? event.dx * 36 : 0),
        y: y + (type === 'fire' ? event.dy * 36 : 0),
        dx: Math.cos(angle) * speed,
        dy: Math.sin(angle) * speed,
        life: .25 + Math.random() * .45, color, size: 1 + Math.random() * 2.8,
      });
    }
  }

  function drawAim(game, angle, time) {
    if (!path || aim !== angle) {
      path = traceAim(game.player, game.stage.walls, angle);
      aim = angle;
    }
    let offset = 0;
    path.slice(1).forEach((point, index) => {
      const from = path[index];
      ctx.strokeStyle = index ? '#ffd88090' : '#b5f8ffca';
      ctx.lineWidth = index ? 1.5 : 2;
      ctx.setLineDash(index ? [3, 8] : [5, 6]);
      ctx.lineDashOffset = offset - (reduced ? 0 : time * 15);
      line(ctx, from.x, from.y, point.x, point.y);
      ctx.setLineDash([]);
      offset -= Math.hypot(point.x - from.x, point.y - from.y);
      if (index === path.length - 2) return;
      ctx.strokeStyle = '#ffde8ebd';
      ctx.beginPath();
      ctx.arc(point.x, point.y, 4, 0, tau);
      ctx.stroke();
    });
    ctx.lineWidth = 1;
  }

  function drawProjectile(shot) {
    if (shot !== lastShot) trail = [];
    lastShot = shot;
    if (!shot) return;
    trail.push({ x: shot.x, y: shot.y });
    if (trail.length > 12) trail.shift();
    const color = shot.banks ? PALETTE.bank : PALETTE.shot;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    for (let i = 1; i < trail.length; i++) {
      ctx.globalAlpha = .65 * i / trail.length;
      ctx.lineWidth = 1 + 4 * i / trail.length;
      line(ctx, trail[i - 1].x, trail[i - 1].y, trail[i].x, trail[i].y);
    }
    ctx.globalAlpha = 1;
    ctx.shadowColor = color;
    ctx.shadowBlur = 17;
    ctx.fillStyle = '#fff9e8';
    ctx.beginPath();
    ctx.arc(shot.x, shot.y, RULES.shotRadius + .7, 0, tau);
    ctx.fill();
    ctx.restore();
  }

  function drawEffects(dt) {
    for (const spark of particles) {
      spark.x += spark.dx * dt;
      spark.y += spark.dy * dt;
      spark.dy += 115 * dt;
      spark.life -= dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, spark.life * 2.5));
      ctx.fillStyle = spark.color;
      ctx.fillRect(spark.x, spark.y, spark.size * 1.6, spark.size);
    }
    particles = particles.filter(spark => spark.life > 0);

    ctx.textAlign = 'center';
    ctx.font = '900 16px system-ui';
    for (const label of labels) {
      label.y -= 24 * dt;
      label.life -= dt;
      ctx.globalAlpha = Math.max(0, Math.min(1, label.life * 3));
      ctx.fillStyle = label.color;
      ctx.strokeStyle = '#071323';
      ctx.lineWidth = 3;
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillText(label.text, label.x, label.y);
    }
    labels = labels.filter(label => label.life > 0);
  }

  function draw(game, time, dt) {
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.max(1, Math.round(canvas.clientWidth * scale));
    const pixelHeight = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      dirty = true;
    }
    if (dirty) staticLayer();
    if (stage !== game.stage) {
      stage = game.stage;
      reset();
    }
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.drawImage(backdrop, 0, 0, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.clip();
    shake = Math.max(0, shake - dt * 29);
    flash = Math.max(0, flash - dt);
    if (shake && !reduced) ctx.translate(Math.sin(time * 110) * shake, Math.cos(time * 91) * shake * .65);

    const idle = game.phase === 'title';
    const angle = game.player.angle + (idle && !reduced ? Math.sin(time * 1.25) * .18 : 0);
    if (idle || (game.phase === 'playing' && !game.shot)) drawAim(game, angle, idle ? time : game.time);
    game.stage.walls.forEach(wall => drawWall(ctx, wall));
    game.targets.forEach(target => {
      const drift = idle && !reduced ? Math.sin(time * 1.8 + target.x) * 5 : 0;
      drawDrone(ctx, drift ? { ...target, y: target.y + drift } : target, idle ? time : game.time);
    });
    drawLauncher(ctx, { ...game.player, angle }, flash);
    drawProjectile(game.shot);
    drawEffects(dt);
    ctx.restore();
  }

  return { reset, draw, emit };
}
