import { BOARD as B, PALETTE } from './config.js';

const TAU = Math.PI * 2;
const COLD = '#7cfbff';
const PINK = '#ff8ad8';
const DEMO_PATH = [[34, 430], [155, 272], [368, 439], [288, 495], [174, 477], [34, 430]];

function circle(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, x, y, toX, toY, stroke, width = 1) {
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.stroke();
}

function round(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function tile(palette) {
  const image = document.createElement('canvas');
  image.width = (B.brickWidth + 8) * 2;
  image.height = (B.brickHeight + 9) * 2;
  const ctx = image.getContext('2d');
  ctx.scale(2, 2);
  ctx.translate(4, 4);
  const w = B.brickWidth;
  const h = B.brickHeight;
  ctx.shadowColor = palette.glow + '8c';
  ctx.shadowBlur = 7;
  round(ctx, 0, 0, w, h, 6, palette.base);
  ctx.shadowBlur = 0;
  const gradient = ctx.createLinearGradient(0, 0, 1, h);
  gradient.addColorStop(0, palette.light);
  gradient.addColorStop(.18, palette.face);
  gradient.addColorStop(.79, palette.base);
  gradient.addColorStop(1, palette.face);
  round(ctx, 0, 0, w, h - 2, 6, gradient);
  const glass = ctx.createLinearGradient(0, 0, 0, 12);
  glass.addColorStop(0, '#ffffff90');
  glass.addColorStop(1, '#ffffff04');
  round(ctx, 2, 1.4, w - 4, 10, 4, glass);
  line(ctx, 6, 1.5, w - 7, 1.5, '#ffffff8a');
  line(ctx, 8, h - 2.5, w - 8, h - 2.5, palette.light + '90');
  return image;
}

export function createRenderer(canvas, simulation) {
  const ctx = canvas.getContext('2d');
  const layer = document.createElement('canvas');
  const backdrop = layer.getContext('2d');
  const asset = new Image();
  const tiles = PALETTE.map(tile);
  const sparks = [];
  const labels = [];
  const arcs = [];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let scale = 1;
  let shake = 0;
  let flash = 0;

  function background() {
    backdrop.setTransform(layer.width / B.width, 0, 0, layer.height / B.height, 0, 0);
    const wash = backdrop.createLinearGradient(0, 0, B.width, B.height);
    wash.addColorStop(0, '#11263a');
    wash.addColorStop(.48, '#10162d');
    wash.addColorStop(1, '#1c1434');
    backdrop.fillStyle = wash;
    backdrop.fillRect(0, 0, B.width, B.height);
    if (asset.naturalWidth) {
      const fit = Math.max(B.width / asset.naturalWidth, B.height / asset.naturalHeight);
      const w = asset.naturalWidth * fit;
      const h = asset.naturalHeight * fit;
      backdrop.drawImage(asset, (B.width - w) / 2, (B.height - h) / 2, w, h);
    }
    const glow = backdrop.createRadialGradient(200, 315, 40, 200, 325, 390);
    glow.addColorStop(0, '#31387256');
    glow.addColorStop(.6, '#30204c13');
    glow.addColorStop(1, '#02040c9c');
    backdrop.fillStyle = glow;
    backdrop.fillRect(0, 0, B.width, B.height);
    for (let y = 107; y < 645; y += 15) {
      for (let x = 31; x < 370; x += 15) circle(backdrop, x, y, .66, '#92b5ec22');
    }
    line(backdrop, 25, 58, 375, 58, '#8199c32e');
    line(backdrop, 25, 58, 73, 58, '#64f3ffa0');
  }

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    scale = canvas.width / B.width;
    layer.width = canvas.width;
    layer.height = canvas.height;
    background();
  }

  asset.onload = background;
  asset.src = './assets/bg.jpg';

  function playfield() {
    ctx.beginPath();
    ctx.roundRect(B.left, B.ceiling, B.right - B.left, B.floor - B.ceiling, [10, 10, 4, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#92c1ff45';
    ctx.stroke();
    line(ctx, 32, B.ceiling + 1, 368, B.ceiling + 1, flash > 0 ? COLD : '#76e9ff64');
    line(ctx, 29, 643, 370, 643, '#7795ca4f');
    ctx.setLineDash([4, 5]);
    line(ctx, B.left + 4, B.danger, B.right - 4, B.danger, '#f595ca58');
    ctx.setLineDash([]);
    for (const side of [B.left, B.right]) {
      for (let i = 0; i < 3; i++) {
        const y = 114 + i * 6;
        line(ctx, side - 3, y, side + 3, y, '#96f5ff8c');
      }
    }
  }

  function drawBrick(brick, y, pulse = 0) {
    const palette = PALETTE[brick.color];
    const x = brick.x;
    if (brick.bonus) {
      const cx = x + B.brickWidth / 2;
      const cy = y + B.brickHeight / 2;
      ctx.shadowColor = COLD;
      ctx.shadowBlur = 13;
      circle(ctx, cx, cy, 9.3 + pulse, '#173f5d');
      ctx.shadowBlur = 0;
      ctx.beginPath();
      ctx.arc(cx, cy, 9, 0, TAU);
      ctx.strokeStyle = COLD;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      line(ctx, cx - 4, cy, cx + 4, cy, '#ebffff', 1.7);
      line(ctx, cx, cy - 4, cx, cy + 4, '#ebffff', 1.7);
      return;
    }
    const image = tiles[brick.color];
    ctx.drawImage(image, x - 4, y - 4, image.width / 2, image.height / 2);
    if (brick.flash) round(ctx, x, y, B.brickWidth, B.brickHeight - 2, 6, '#fff' + (Math.min(8, Math.ceil(brick.flash * 44))).toString(16).repeat(2));
    ctx.font = '800 13px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#08142c';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = '#f8fbff';
    ctx.fillText(brick.hp, x + B.brickWidth / 2, y + B.brickHeight / 2);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    circle(ctx, x + 4.5, y + B.brickHeight - 6, 1.05, palette.light);
  }

  function orb(x, y, radius, glow = COLD) {
    ctx.shadowColor = glow;
    ctx.shadowBlur = radius * 2.8;
    circle(ctx, x, y, radius, glow);
    ctx.shadowBlur = 0;
    circle(ctx, x - radius * .2, y - radius * .23, radius * .62, '#f6ffff');
  }

  function demoPoint(time) {
    const leg = ((time % DEMO_PATH.length) + DEMO_PATH.length) % DEMO_PATH.length;
    const from = DEMO_PATH[Math.floor(leg)];
    const to = DEMO_PATH[(Math.floor(leg) + 1) % DEMO_PATH.length];
    const t = leg % 1;
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
  }

  function demo(time) {
    const light = ctx.createRadialGradient(200, 385, 22, 200, 385, 195);
    light.addColorStop(0, '#467dff43');
    light.addColorStop(.62, '#7248d025');
    light.addColorStop(1, '#7c3af700');
    ctx.fillStyle = light;
    ctx.fillRect(0, 245, B.width, 280);
    ctx.save();
    ctx.translate(200, 386);
    ctx.rotate(-.22);
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 158 + i * 12, 63 + i * 17, 0, 0, TAU);
      ctx.strokeStyle = ['#6da5fc58', '#a57cfa33', '#7498df2c'][i];
      ctx.stroke();
    }
    ctx.restore();
    for (const brick of simulation.demo) drawBrick(brick, brick.y, Math.sin(time * 3) * .5);
    for (let i = 18; i > 0; i--) {
      const [x, y] = demoPoint(time * .88 - i * .046 + .4);
      ctx.globalAlpha = (19 - i) / 22;
      orb(x, y, 1.15 + (19 - i) * .13, i < 8 ? COLD : '#7090ff');
    }
    ctx.globalAlpha = 1;
    const [x, y] = demoPoint(time * .88 + .4);
    orb(x, y, 5.3);
    const [px, py] = demoPoint(time * .61 + 2.1);
    orb(px, py, 3.7, PINK);
  }

  function drawAim(points) {
    let carry = 10;
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1];
      const to = points[i];
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      let distance = carry;
      for (; distance < length; distance += 10) {
        const t = distance / length;
        circle(ctx, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, i === 1 ? 2 : 1.65, i === 1 ? '#c0fdffdf' : '#c8baffac');
      }
      carry = distance - length;
      if (to.type === 'rail' || to.type === 'brick') {
        ctx.beginPath();
        ctx.arc(to.x, to.y, 6, 0, TAU);
        ctx.strokeStyle = to.type === 'brick' ? PINK : COLD;
        ctx.stroke();
      }
    }
  }

  function effects(dt) {
    for (let i = arcs.length - 1; i >= 0; i--) {
      const arc = arcs[i];
      arc.life -= dt;
      if (arc.life <= 0) { arcs.splice(i, 1); continue; }
      ctx.globalAlpha = arc.life * 4;
      const elbowX = (arc.toX + arc.x) / 2 + 14;
      const elbowY = (arc.toY + arc.y) / 2;
      for (const [color, width] of [['#b87bf3', 3.5], ['#d4faff', 1]]) {
        line(ctx, arc.x, arc.y, elbowX, elbowY, color, width);
        line(ctx, elbowX, elbowY, arc.toX, arc.toY, color, width);
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.life -= dt;
      if (p.life <= 0) { sparks.splice(i, 1); continue; }
      p.x += p.dx * dt;
      p.y += p.dy * dt;
      p.dy += 120 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      line(ctx, p.x, p.y, p.x - p.dx * .023, p.y - p.dy * .023, p.color, p.size);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const p = labels[i];
      p.life -= dt;
      if (p.life <= 0) { labels.splice(i, 1); continue; }
      p.y -= 24 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 13px system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#131326';
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  function draw(time, dt) {
    const { game } = simulation;
    const moving = !reducedMotion.matches;
    ctx.setTransform(scale, 0, 0, canvas.height / B.height, 0, 0);
    ctx.drawImage(layer, 0, 0, B.width, B.height);
    if (game.phase === 'title') return demo(moving ? time : 0);
    if (game.phase === 'paused') dt = 0;
    shake = Math.max(0, shake - dt * 29);
    flash = Math.max(0, flash - dt);
    ctx.save();
    if (moving && shake) ctx.translate(Math.sin(time * 145) * shake, Math.cos(time * 179) * shake * .38);
    playfield();
    for (const brick of game.bricks) drawBrick(brick, brick.y - (moving ? game.layoutShift : 0));
    drawAim(simulation.guide());
    for (const ball of game.balls) {
      const color = ball.banked ? PINK : COLD;
      line(ctx, ball.x - ball.dx * 12, ball.y - ball.dy * 12, ball.x, ball.y, color + '70', 2.4);
      orb(ball.x, ball.y, B.radius, color);
    }
    const idle = simulation.canAim() || game.phase === 'paused' && !game.balls.length && !game.pending;
    const x = idle ? game.origin : game.returnX;
    if (x !== null && game.phase !== 'victory') {
      circle(ctx, x, B.floor, 10.5, '#5ceaff32');
      orb(x, B.floor, idle ? 6 : 4.3);
    }
    effects(dt);
    ctx.restore();
  }

  function event(type, data) {
    if (type === 'start') { sparks.length = labels.length = arcs.length = 0; shake = flash = 0; return; }
    if (type === 'bank') flash = .12;
    if (type === 'relay' && arcs.length < 10) arcs.push({ ...data, life: .17 });
    const broken = type === 'break' || type === 'bonus';
    if (!['chip', 'break', 'bonus', 'launch', 'bank', 'settle'].includes(type)) return;
    const color = data.bank || type === 'bank' ? PINK : (PALETTE[data.color]?.glow ?? COLD);
    const count = reducedMotion.matches ? 2 : broken ? 13 : type === 'chip' ? 2 : 5;
    for (let i = 0; i < count && sparks.length < 250; i++) {
      const angle = Math.random() * TAU;
      const speed = 27 + Math.random() * (broken ? 145 : 76);
      sparks.push({ x: data.x, y: data.y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
        life: .15 + Math.random() * .37, color, size: .7 + Math.random() * 1.6 });
    }
    if (broken) {
      shake = Math.min(3.5, Math.max(shake, 1) + .55);
      if (labels.length < 22) labels.push({
        x: data.x, y: data.y - 7, life: .72, color,
        text: type === 'bonus' ? '+4 BALLS' : data.combo > 1 && data.combo % 5 === 0 ? `×${data.combo} COMBO` : `+${data.points}`,
      });
    }
  }

  return { draw, resize, event };
}
