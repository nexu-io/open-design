import { ART, RULES } from './config.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const mix = (from, to, amount) => from + (to - from) * amount;
const approach = (from, to, dt, speed) => mix(from, to, 1 - Math.exp(-dt * speed));

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let resolution = 1;
  let clock = 0;
  let cameraX = 0;
  let cameraZ = 0;
  let playerX = 0;
  let playerZ = 0;
  let hop = 0;
  let shake = 0;
  let fall = null;
  let effects = [];
  let labels = [];
  let demoTime = 0;
  let frame = { scale: 1, x: 0, y: 0 };

  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    resolution = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(width * resolution));
    canvas.height = Math.max(1, Math.round(height * resolution));
    const scale = Math.min(width / ART.width, height / ART.height);
    frame = { scale, x: width / 2, y: height * 0.64 };
  }

  function reset() {
    cameraX = cameraZ = playerX = playerZ = hop = shake = demoTime = 0;
    fall = null;
    effects = [];
    labels = [];
  }

  function gradient(x1, y1, x2, y2, first, last) {
    const paint = ctx.createLinearGradient(x1, y1, x2, y2);
    paint.addColorStop(0, first);
    paint.addColorStop(1, last);
    return paint;
  }

  function path(points, fill, stroke) {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function round(x, y, w, h, radius, color) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function ellipse(x, y, rx, ry, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function stroke(points, color, width) {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points.slice(1)) ctx.lineTo(x, y);
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function drawSky(level, position) {
    ctx.fillStyle = gradient(0, 0, 0, height, ART.skyTop, ART.skyBottom);
    ctx.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    }

    ctx.globalAlpha = 0.19 + Math.min(position * 0.0014, 0.15);
    ctx.fillStyle = gradient(0, 0, width * 0.66, height, ART.atmospheres[level % ART.atmospheres.length], ART.ink);
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
    const glow = ctx.createRadialGradient(width * 0.5, height * 0.43, 0, width * 0.5, height * 0.43, height * 0.57);
    glow.addColorStop(0, '#e7fff532');
    glow.addColorStop(1, '#13383f45');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    for (let i = 0; i < 28; i++) {
      const x = (i * 91.71 + clock * (5 + i % 4)) % (width + 18) - 9;
      const y = ((i * 59.47 - clock * (4 + i % 3)) % height + height) % height;
      ctx.globalAlpha = 0.25 + Math.sin(clock * 1.8 + i) * 0.18;
      ellipse(x, y, 1 + i % 3 * 0.55, 1 + i % 3 * 0.55, '#fffde1');
    }
    ctx.globalAlpha = 1;
  }

  function platform(x, y, kind, index) {
    ctx.save();
    ctx.translate(x, y);
    const active = kind === 'current';
    const goal = kind === 'summit';
    const muted = kind === 'past';
    const metallic = active || goal || index % RULES.milestone === 0;
    if (muted) ctx.globalAlpha = 0.66;

    ellipse(4, 20, 38, 12, '#103c4b26');
    path([[-32, 1], [19, 15], [37, 3], [37, 14], [19, 27], [-32, 13]], '#2b645e');
    path([[19, 15], [37, 3], [37, 14], [19, 27]], gradient(19, 5, 37, 26, '#377973', '#20555c'));
    path([[-32, 1], [19, 15], [19, 27], [-32, 13]], gradient(0, 2, 0, 29, metallic ? '#be783a' : '#569c8b', metallic ? '#80532f' : '#3e776e'));
    path([[-32, 1], [-15, -11], [37, 3], [19, 15]], gradient(0, -11, 0, 17, metallic ? '#fff2c5' : '#eaffdf', metallic ? '#f9ba65' : '#9ed5ba'), '#fcffdc');
    path([[-22, 0], [-13, -6], [26, 4], [18, 10]], metallic ? '#fff8d47a' : '#faffeb9c');
    stroke([[-28, 6], [15, 18]], metallic ? '#ffd48faf' : '#c9ffe39e', 1);
    ellipse(-26, 9, 1.5, 1.5, metallic ? '#ffdd9a' : '#b9fbe0');
    ellipse(13, 20, 1.5, 1.5, metallic ? '#ffdd9a' : '#b9fbe0');
    if (kind === 'next') {
      const pulse = 0.68 + Math.sin(clock * 7) * 0.22;
      ctx.globalAlpha = pulse;
      stroke([[-6, 3], [0, -1], [6, 3]], '#157661', 2.2);
    }
    if (goal) {
      stroke([[7, 1], [7, -55]], ART.ink, 3);
      stroke([[6, -2], [6, -54]], ART.cream, 1.2);
      path([[8, -53], [34, -47], [31, -34], [8, -39]], ART.coral, ART.cream);
      stroke([[13, -47], [23, -44]], ART.cream, 1.4);
      ellipse(7, -56, 3, 3, ART.gold);
    }
    ctx.restore();
  }

  function character(x, y, direction, gait, rotation) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.scale(direction, 1);
    const wave = reducedMotion ? 0 : Math.sin(clock * 10) * 4;
    const lift = gait * 8;
    ellipse(0, 1 + lift, 14, 4, '#123c4450');
    ctx.translate(0, -3);
    path([[-4, -30], [-14, -27], [-25, -19 + wave], [-20, -28 + wave], [-29, -28 + wave], [-12, -33]], '#d74940');
    path([[-5, -31], [-16, -30], [-26, -25 + wave], [-18, -26 + wave], [-10, -27]], ART.coral);
    stroke([[-5, -13], [-8 - lift * 0.5, -7], [-9 - lift, -2]], ART.ink, 5);
    stroke([[5, -14], [9 + lift, -9], [8 + lift, -3 - lift * 0.45]], '#1e6566', 5);
    round(-14 - lift, -4, 9, 5, 2, '#234a50');
    round(5 + lift, -5 - lift * 0.45, 10, 5, 2, ART.cream);
    round(-14, -32, 11, 18, 4, '#c17c45');
    round(-13, -31, 8, 12, 3, ART.gold);
    round(-10, -33, 20, 20, 6, gradient(0, -32, 0, -13, ART.jade, '#106154'));
    stroke([[-6, -27], [-4, -18]], ART.mint, 1.5);
    stroke([[5, -28], [10 + lift * 0.6, -23], [13, -25 - lift * 0.5]], '#106154', 4.5);
    ellipse(13, -25 - lift * 0.5, 2.7, 2.5, ART.cream);
    round(-10, -36, 20, 6, 2, ART.coral);
    round(-12, -55, 26, 21, 8, ART.ink);
    round(-11, -55, 24, 18, 7, gradient(0, -55, 0, -36, '#d0ffed', '#47bca5'));
    round(-3, -49, 18, 11, 4, gradient(0, -49, 0, -38, '#265662', '#12313e'));
    stroke([[0, -47], [8, -47]], '#aceddf', 1.15);
    ellipse(9, -44, 1.8, 1.8, '#fdffeb');
    ellipse(-9, -44, 3.5, 4, ART.gold);
    ellipse(-9, -44, 1.35, 1.7, ART.ink);
    ctx.restore();
  }

  function emit(event) {
    const { type, x, height: z } = event;
    if (type === 'loss') {
      fall = { x: playerX, z: playerZ, direction: event.direction, age: 0 };
      shake = reducedMotion ? 0 : 9;
    } else if (type === 'step' || type === 'turn') {
      hop = ART.hop;
      if (type === 'turn' || event.milestone) shake = reducedMotion ? 0 : 3.8;
      const streak = event.combo >= 4 && event.combo % 4 === 0;
      labels.push({ x, z, age: 0, text: streak ? `×${event.combo} COMBO` : `+${event.points}`, bright: streak || event.milestone });
      if (labels.length > 6) labels.shift();
    }

    const count = type === 'win' ? 34 : type === 'loss' ? 17 : event.milestone ? 15 : 6;
    for (let i = 0; i < (reducedMotion ? Math.ceil(count / 3) : count); i++) {
      effects.push({
        x, z, dx: 0, dy: 0, vx: (Math.random() - 0.5) * (type === 'win' ? 300 : 118),
        vy: -25 - Math.random() * (type === 'win' ? 255 : 125),
        life: 0.38 + Math.random() * 0.44, age: 0, spin: Math.random() * 8,
        size: 1.4 + Math.random() * 3.5, color: [ART.gold, ART.mint, '#fff7d7', ART.coral][i % 4],
      });
    }
    if (effects.length > 165) effects.splice(0, effects.length - 165);
  }

  function stepEffects(dt) {
    for (const particle of effects) {
      particle.age += dt;
      particle.dx += particle.vx * dt;
      particle.dy += particle.vy * dt;
      particle.vy += 195 * dt;
    }
    effects = effects.filter(particle => particle.age < particle.life);
    for (const label of labels) label.age += dt;
    labels = labels.filter(label => label.age < 0.68);
  }

  function particles(projectX, projectY) {
    for (const p of effects) {
      ctx.save();
      ctx.translate(projectX(p.x) + p.dx, projectY(p.z) + p.dy);
      ctx.rotate(p.age * p.spin);
      ctx.globalAlpha = 1 - p.age / p.life;
      round(-p.size, -p.size, p.size * 2, p.size * 1.3, 1.4, p.color);
      ctx.restore();
    }
    for (const label of labels) {
      ctx.save();
      ctx.globalAlpha = clamp((0.68 - label.age) * 3, 0, 1);
      ctx.font = label.bright ? '900 19px system-ui' : '850 15px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = ART.ink;
      ctx.fillStyle = label.bright ? ART.cream : '#f3fff2';
      const x = projectX(label.x) + 24;
      const y = projectY(label.z) - 34 - label.age * 46;
      ctx.strokeText(label.text, x, y);
      ctx.fillText(label.text, x, y);
      ctx.restore();
    }
  }

  function render(game, dt) {
    if (!width || !height) return;
    const title = game.phase === 'title';
    const visualDt = game.phase === 'paused' ? 0 : dt;
    clock += reducedMotion ? 0 : visualDt;
    demoTime += title && !reducedMotion ? visualDt : 0;
    const demoEnd = Math.min(12, game.target || 12);
    const demoHeight = Math.min(demoEnd, 3 + Math.floor(demoTime / 0.62) % (demoEnd - 2));
    const current = title ? demoHeight : game.height;
    const currentX = game.route.get(current) ?? game.x;
    const direction = title ? Math.sign(currentX - (game.route.get(current - 1) ?? currentX - 1)) : game.direction;

    cameraX = approach(cameraX, currentX, visualDt, title ? 4 : 7);
    cameraZ = approach(cameraZ, current, visualDt, title ? 4 : 8);
    playerX = approach(playerX, currentX, visualDt, 25);
    playerZ = approach(playerZ, current, visualDt, 25);
    hop = Math.max(0, hop - visualDt);
    shake = Math.max(0, shake - 29 * visualDt);
    if (fall) fall.age = Math.min(ART.fall, fall.age + visualDt);
    stepEffects(visualDt);

    ctx.setTransform(resolution, 0, 0, resolution, 0, 0);
    drawSky(game.level, cameraZ);
    ctx.save();
    ctx.translate(frame.x + Math.sin(clock * 97) * shake, frame.y + Math.cos(clock * 101) * shake * 0.45);
    ctx.scale(frame.scale, frame.scale);
    const projectX = x => (x - cameraX * 0.76) * ART.stride;
    const projectY = z => (cameraZ - z) * ART.rise;
    for (let z = Math.max(0, current - RULES.keepBehind); z <= current + RULES.lookAhead; z++) {
      const x = game.route.get(z);
      if (x === undefined) break;
      const y = projectY(z);
      if (y < -height / frame.scale * 0.7 || y > height / frame.scale * 0.42) continue;
      const kind = game.target === z ? 'summit' : z < current ? 'past' : z === current ? 'current' : z === current + 1 ? 'next' : 'future';
      platform(projectX(x), y, kind, z);
    }

    if (fall) {
      const progress = fall.age / ART.fall;
      ctx.globalAlpha = 1 - progress;
      character(projectX(fall.x) + fall.direction * progress * 94, projectY(fall.z) + progress ** 2 * 208, fall.direction, 0, progress * 2.2 * fall.direction);
      ctx.globalAlpha = 1;
    } else {
      const gait = reducedMotion ? 0 : title ? Math.sin((demoTime % 0.62) / 0.62 * Math.PI) * 0.28 : Math.sin(hop / ART.hop * Math.PI);
      character(projectX(playerX), projectY(playerZ) - gait * 14, direction, gait, 0);
    }
    particles(projectX, projectY);
    ctx.restore();
  }

  return { resize, reset, emit, render };
}
