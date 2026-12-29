import { FIELD, PALETTE, clamp } from './config.js';

const TAU = Math.PI * 2;
const CENTER = FIELD.width / 2;

function gradient(ctx, x0, y0, x1, y1, stops) {
  const paint = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function glow(ctx, x, y, radius, color) {
  const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
  paint.addColorStop(0, color);
  paint.addColorStop(1, 'transparent');
  ctx.fillStyle = paint;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function oval(ctx, x, y, rx, ry, fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, points, color, width) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function sparkle(ctx, x, y, size, color) {
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + size * .12, y, x + size * .72, y);
  ctx.quadraticCurveTo(x + size * .12, y, x, y + size);
  ctx.quadraticCurveTo(x - size * .12, y, x - size * .72, y);
  ctx.quadraticCurveTo(x - size * .12, y, x, y - size);
  ctx.fillStyle = color;
  ctx.fill();
}

function leaf(ctx, x, y, angle, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  const fill = gradient(ctx, 0, -15, 0, 12, [[0, '#b4ec61'], [.43, '#58a950'], [1, '#145941']]);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(11, -20, 31, -18, 49, -5);
  ctx.bezierCurveTo(36, 11, 15, 18, 0, 0);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(6, 0);
  ctx.quadraticCurveTo(26, 3, 43, -4);
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = '#e1f395a8';
  ctx.stroke();
  ctx.restore();
}

function petal(ctx, index, time, back, paint) {
  ctx.save();
  ctx.rotate(index * TAU / 12 + (back ? .24 : 0));
  const tip = (back ? 64 : 76) + Math.sin(index * 3.9 + time * 3) * 2;
  ctx.beginPath();
  ctx.moveTo(-7, -25);
  ctx.bezierCurveTo(-24, -45, -17, -tip + 8, -3, -tip);
  ctx.bezierCurveTo(12, -tip - 1, 22, -49, 8, -25);
  ctx.closePath();
  ctx.fillStyle = paint;
  ctx.fill();
  if (!back) {
    ctx.beginPath();
    ctx.moveTo(-5, -39);
    ctx.quadraticCurveTo(-13, -55, -4, -tip + 7);
    ctx.strokeStyle = '#fff4aa92';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}

function face(ctx, time, hurt) {
  ctx.shadowColor = '#29110880';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  oval(ctx, 0, 0, 37, 37, '#8c391a');
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  oval(ctx, 0, -2, 33.6, 33.6, gradient(ctx, -20, -35, 21, 33, [
    [0, '#ffe292'], [.33, '#f9b359'], [.74, '#bd582e'], [1, '#8f3a26'],
  ]));
  ctx.beginPath();
  ctx.ellipse(0, -2, 30, 30, 0, 0, TAU);
  ctx.strokeStyle = '#fff1ae88';
  ctx.lineWidth = 1.1;
  ctx.setLineDash([.6, 3]);
  ctx.stroke();
  ctx.setLineDash([]);
  oval(ctx, -12, -21, 11, 3, '#ffeeb260', -.3);

  const blink = time % 4.4 > 4.23;
  for (const side of [-1, 1]) {
    const x = side * 13;
    oval(ctx, side * 21, 8, 6, 2.8, '#ef8374af', side * -.15);
    ctx.beginPath();
    ctx.moveTo(x - 6, -13);
    ctx.quadraticCurveTo(x, -18 + side * 1.6, x + 5, -13);
    ctx.strokeStyle = '#74351e';
    ctx.lineWidth = 2.1;
    ctx.stroke();
    if (blink || hurt) {
      line(ctx, [[x - 5, -4], [x, -2], [x + 5, -5]], '#49251e', 1.9);
    } else {
      oval(ctx, x, -4, 5.4, 6.8, '#fff0d5', -.17);
      oval(ctx, x + 1.5, -4, 3.3, 5.9, '#49251e', -.17);
      oval(ctx, x + 2.4, -6.5, 1.25, 1.25, '#fff7dc');
      line(ctx, [[x - 5.4, -5], [x - 3.1, -8.9], [x + 2.5, -10.2]], '#513020', 1.4);
    }
  }
  ctx.beginPath();
  ctx.moveTo(-9, 12);
  ctx.quadraticCurveTo(0, 15, 10, 8);
  ctx.bezierCurveTo(8, 23, -3, 24, -9, 12);
  ctx.fillStyle = '#632a23';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-7, 12.6);
  ctx.quadraticCurveTo(1, 15.4, 8.1, 9.7);
  ctx.quadraticCurveTo(4, 16.5, -4, 15.4);
  ctx.fillStyle = '#fff0d3';
  ctx.fill();
}

function flower(ctx, x, y, size, time, lean, lift, hurt = false) {
  const step = Math.sin(time * 8);
  const bend = Math.sin(time * 4.8) * 7 + lean * 37;
  oval(ctx, x, y + 4, (43 + lift * .1) * size, 10 * size, '#041a19a0');
  ctx.save();
  ctx.translate(x, y - lift);
  ctx.scale(size, size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const stem = gradient(ctx, -22, -54, 13, -47, [[0, '#163f35'], [.52, '#97dd65'], [1, '#216844']]);
  for (const side of [-1, 1]) {
    const stride = step * side;
    line(ctx, [[0, -19], [side * 10, -11 + stride * 4], [side * 17, -2 - Math.max(0, stride) * 7]], '#327650', 8);
    oval(ctx, side * 19, -2 - Math.max(0, stride) * 7, 10, 4.8, '#93d367', side * .15);
  }
  ctx.beginPath();
  ctx.moveTo(0, -13);
  ctx.bezierCurveTo(-16, -35, bend + 13, -49, bend, -77);
  ctx.strokeStyle = stem;
  ctx.lineWidth = 12;
  ctx.stroke();
  leaf(ctx, -4, -30, Math.PI + Math.sin(time * 5) * .45 + .31, 1.08);
  leaf(ctx, 1, -41, -.40 + Math.cos(time * 4.9) * .31, 1.08);
  ctx.translate(bend, -88 + step * 2);
  ctx.rotate(lean + Math.sin(time * 4.8) * .11);
  ctx.scale(.93, .93);
  const back = gradient(ctx, 0, -67, 0, -23, [[0, '#d88525'], [1, '#913e22']]);
  const front = gradient(ctx, 0, -75, 0, -26, [
    [0, '#fff2a7'], [.30, '#ffcd4c'], [.78, '#ec8d2b'], [1, '#ae421d'],
  ]);
  for (let i = 0; i < 12; i++) petal(ctx, i, time, true, back);
  for (let i = 0; i < 12; i++) petal(ctx, i, time, false, front);
  face(ctx, time, hurt);
  ctx.restore();
}

function project(lane, distance) {
  const depth = Math.pow(clamp(1 - distance / FIELD.sight, 0, 1.42), 1.75);
  return {
    x: CENTER + lane * (21 + depth * 86),
    y: FIELD.horizon + depth * (FIELD.feet - FIELD.horizon),
    scale: .15 + depth * .85,
  };
}

function coin(ctx, time, high) {
  const bob = Math.sin(time * 5) * 4;
  ctx.translate(0, (high ? -70 : -30) + bob);
  glow(ctx, 0, 0, 34, high ? '#ffdf7290' : '#ffc14d80');
  ctx.save();
  ctx.scale(.66 + Math.cos(time * 4) ** 2 * .34, 1);
  oval(ctx, 0, 1, 14, 15, '#c36925');
  oval(ctx, 0, -1, 12, 13, gradient(ctx, -8, -14, 8, 13, [
    [0, '#fff7b1'], [.49, '#ffd55b'], [1, '#e88c2e'],
  ]));
  ctx.beginPath();
  ctx.ellipse(0, -1, 9.4, 10.3, 0, 0, TAU);
  ctx.strokeStyle = '#a75b2e80';
  ctx.lineWidth = 1;
  ctx.stroke();
  sparkle(ctx, 0, -.5, 7.4, '#fff8c5');
  ctx.restore();
  if (high) sparkle(ctx, 14, -12, 6, '#fff3a8');
}

function hazard(ctx, kind, time) {
  const tall = kind === 'bramble';
  const sweep = kind === 'sweeper';
  oval(ctx, 0, 0, 30, 9, '#122518bc');
  const plate = gradient(ctx, 0, -16, 0, 5, [[0, '#c47f8a'], [.4, '#683c57'], [1, '#301f38']]);
  oval(ctx, 0, -5, 28, 11, plate);
  const spike = gradient(ctx, -11, tall ? -67 : -37, 10, -4, [
    [0, sweep ? '#fce4b4' : '#f6c4ea'], [.4, sweep ? '#e98a68' : '#ac6598'], [1, '#512b54'],
  ]);
  for (let i = -1; i <= 1; i++) {
    const x = i * 15;
    const height = (tall ? 62 : 33) - Math.abs(i) * (tall ? 12 : 8);
    ctx.beginPath();
    ctx.moveTo(x - 11, -7);
    ctx.quadraticCurveTo(x - 8, -height * .54, x + i * 7, -height);
    ctx.quadraticCurveTo(x + 9, -height * .56, x + 10, -8);
    ctx.closePath();
    ctx.fillStyle = spike;
    ctx.fill();
    line(ctx, [[x - 7, -10], [x - 3, -height * .48], [x + i * 6, -height + 4]], '#ffe2e17a', 1.2);
  }
  if (tall) leaf(ctx, 0, -13, -.48, .4);
  if (sweep) {
    const dot = 19 + Math.sin(time * 10) * 3;
    sparkle(ctx, -dot, -16, 4, '#ffd785');
    sparkle(ctx, dot, -16, 4, '#ffd785');
  }
}

function pad(ctx, time) {
  glow(ctx, 0, -5, 41, '#91f99559');
  oval(ctx, 0, 0, 32, 12, '#17392e');
  oval(ctx, 0, -5, 30, 10, '#5c9f63');
  oval(ctx, 0, -7, 26, 7, '#b6ef87');
  oval(ctx, 0, -7, 19, 4, '#326c52');
  for (let i = 0; i < 2; i++) {
    const rise = (time * 17 + i * 12) % 24;
    line(ctx, [[-8, -12 - rise], [0, -17 - rise], [8, -12 - rise]], '#ddffb6', 1.7);
  }
}

function track(ctx, game, time) {
  const far = project(1.64, FIELD.sight);
  const near = project(1.64, -430);
  ctx.beginPath();
  ctx.moveTo(FIELD.width - far.x, far.y);
  ctx.lineTo(far.x, far.y);
  ctx.lineTo(near.x, near.y);
  ctx.lineTo(FIELD.width - near.x, near.y);
  ctx.closePath();
  ctx.fillStyle = gradient(ctx, 0, far.y, 0, near.y, [
    [0, '#50735b00'], [.26, '#244c3cb0'], [.72, '#092e2bf5'], [1, '#071d1d'],
  ]);
  ctx.fill();

  for (const lane of [-1.64, -.5, .5, 1.64]) {
    const a = project(lane, 810);
    const b = project(lane, -430);
    const edge = Math.abs(lane) > 1;
    line(ctx, [[a.x, a.y], [b.x, b.y]], edge ? '#a6c58d78' : '#a6c58d2e', edge ? 1.55 : 1);
  }
  for (let i = 0; i < 20; i++) {
    const depth = i * 62 - game.distance % 62 - 259;
    const left = project(-1.63, depth);
    const right = project(1.63, depth);
    ctx.globalAlpha = Math.min(left.scale, 1);
    line(ctx, [[left.x, left.y], [right.x, right.y]], '#a4d39831', 1);
    if (i % 2 === 0) {
      for (const point of [left, right]) {
        glow(ctx, point.x, point.y, 12 * point.scale, '#ffd87764');
        oval(ctx, point.x, point.y, 2.7 * point.scale, 1.75 * point.scale, '#ffdf8c');
      }
    }
    ctx.globalAlpha = 1;
  }
  for (let i = 0; i < 9; i++) {
    const depth = i * 155 - game.distance % 155 - 260;
    for (const side of [-1, 1]) {
      const edge = project(side * 1.91, depth + (side === 1 ? 49 : 0));
      if (edge.x < -20 || edge.x > FIELD.width + 20) continue;
      ctx.globalAlpha = Math.min(edge.scale * .8, .6);
      leaf(ctx, edge.x, edge.y, -Math.PI / 2 + side * .56, edge.scale * .63);
      leaf(ctx, edge.x, edge.y, -Math.PI / 2 - side * .58, edge.scale * .45);
      sparkle(ctx, edge.x - side * 5 * edge.scale, edge.y - 18 * edge.scale, 5 * edge.scale, '#ffce74');
      ctx.globalAlpha = 1;
    }
  }
  const remaining = game.finish - game.distance;
  if (remaining < FIELD.sight && remaining > -175) {
    const a = project(-1.62, remaining);
    const b = project(1.62, remaining);
    const pulse = .7 + Math.sin(time * 7) * .18;
    ctx.globalAlpha = pulse;
    for (let i = 0; i < 16; i++) {
      const size = (b.x - a.x) / 16;
      ctx.fillStyle = i % 2 ? '#1c443d' : '#ffe5a3';
      ctx.fillRect(a.x + i * size, a.y - 4 * a.scale, size, 8 * a.scale);
      ctx.fillStyle = i % 2 ? '#ffe5a3' : '#1c443d';
      ctx.fillRect(a.x + i * size, a.y + 4 * a.scale, size, 8 * a.scale);
    }
    ctx.globalAlpha = 1;
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.image = new Image();
    this.image.addEventListener('load', () => this.paintBackground());
    this.image.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.specks = Array.from({ length: 44 }, (_, i) => ({
      x: (i * 127.17 + 27) % FIELD.width, y: (i * 79.47 + 49) % 730,
      size: 1 + i % 4 * .57, seed: i * 3.65,
    }));
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * density);
    this.canvas.height = Math.round(height * density);
    const scale = Math.min(this.canvas.width / FIELD.width, this.canvas.height / FIELD.height);
    this.view = {
      scale, x: (this.canvas.width - FIELD.width * scale) / 2,
      y: (this.canvas.height - FIELD.height * scale) / 2,
    };
    this.paintBackground();
  }

  paintBackground() {
    if (!this.view) return;
    const { width, height } = this.canvas;
    const ctx = this.backdrop.getContext('2d');
    this.backdrop.width = width;
    this.backdrop.height = height;
    ctx.fillStyle = gradient(ctx, 0, 0, 0, height, [
      [0, '#4a5737'], [.34, '#235444'], [1, PALETTE.deep],
    ]);
    ctx.fillRect(0, 0, width, height);
    if (this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      ctx.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(ctx, 0, 0, 0, height, [
      [0, '#153426d8'], [.24, '#254a3fb3'], [.46, '#173c35a6'],
      [.72, '#0a2723cb'], [1, '#071a1afa'],
    ]);
    ctx.fillRect(0, 0, width, height);
    glow(ctx, width * .58, height * .34, width * .77, '#f0bee329');
    glow(ctx, width * .18, height * .61, width * .48, '#ccbd3b23');
    const vignette = ctx.createRadialGradient(width / 2, height * .45, width * .26, width / 2, height * .45, height * .64);
    vignette.addColorStop(0, '#061a1800');
    vignette.addColorStop(1, '#030e10d0');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
  }

  effects(events) {
    for (const event of events) {
      if (event.kind === 'start') {
        this.particles.length = this.popups.length = 0;
        this.shake = 0;
        continue;
      }
      const collect = event.kind === 'collect';
      const spring = event.kind === 'spring';
      const impact = event.kind === 'hit';
      const win = event.kind === 'win';
      const color = impact ? PALETTE.rose : spring ? PALETTE.mint : PALETTE.gold;
      const base = project(event.x ?? 0, 0);
      const y = base.y - (event.z ?? 0);
      const count = collect ? 15 : impact ? 18 : win ? 36 : spring ? 12 : event.kind === 'land' ? 6 : 0;
      if (impact && !this.reducedMotion.matches) this.shake = .36;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const speed = 20 + Math.random() * (win ? 210 : 135);
        this.particles.push({
          x: base.x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 35,
          age: 0, life: .25 + Math.random() * .56, color, size: 1.4 + Math.random() * 3.6,
        });
      }
      if (collect || impact || spring) {
        this.popups.push({
          x: clamp(base.x, 55, FIELD.width - 55), y: Math.min(y, base.y - 119),
          age: 0, color, text: collect ? '+' + event.points : impact ? 'OUCH!' : 'BOING!',
          combo: collect && event.combo > 1 ? 'COMBO ×' + event.combo : '',
        });
      }
    }
  }

  drawEffects(dt) {
    const { ctx } = this;
    this.particles = this.particles.filter((particle) => {
      particle.age += dt;
      if (particle.age >= particle.life) return false;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 140 * dt;
      ctx.globalAlpha = 1 - particle.age / particle.life;
      sparkle(ctx, particle.x, particle.y, particle.size, particle.color);
      return true;
    });
    this.popups = this.popups.filter((popup) => {
      popup.age += dt;
      if (popup.age >= .92) return false;
      ctx.globalAlpha = Math.min(1, (1 - popup.age / .92) * 3);
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = PALETTE.deep;
      ctx.fillStyle = popup.color;
      ctx.font = '900 23px system-ui';
      const y = popup.y - popup.age * 45;
      ctx.strokeText(popup.text, popup.x, y);
      ctx.fillText(popup.text, popup.x, y);
      if (popup.combo) {
        ctx.font = '800 10px system-ui';
        ctx.strokeText(popup.combo, popup.x, y + 15);
        ctx.fillText(popup.combo, popup.x, y + 15);
      }
      return true;
    });
    ctx.globalAlpha = 1;
  }

  drawTitle(time, accent) {
    const { ctx } = this;
    glow(ctx, CENTER, 345, 155, '#f8c05845');
    oval(ctx, CENTER, 474, 151, 29, '#11291aa0');
    oval(ctx, CENTER, 469, 144, 25, '#c7983e36');
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.ellipse(CENTER, 467 - i * 2, 146 - i * 22, 24 - i * 3, 0, 0, TAU);
      ctx.strokeStyle = i % 2 ? '#ffd07c54' : '#ffdc87a3';
      ctx.lineWidth = i === 0 ? 1.25 : .8;
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(CENTER, 351);
    ctx.rotate(-.29);
    for (let i = 0; i < 2; i++) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 154 - i * 10, 51 - i * 5, 0, .08, 5.36);
      ctx.strokeStyle = i ? '#e7bb5b52' : '#ffdd896b';
      ctx.lineWidth = .9;
      ctx.stroke();
    }
    ctx.restore();
    for (const [x, y, size, shift] of [[82, 308, 18, 1], [347, 292, 11, 0], [365, 387, 15, 3], [102, 397, 9, 4], [313, 437, 7, 6]]) {
      glow(ctx, x, y, size * 2.6, '#ffd66755');
      sparkle(ctx, x, y, size * (.78 + .22 * Math.sin(time * 2 + shift)), accent);
    }
    flower(ctx, CENTER, 465, 1.45, time, 0, Math.sin(time * 3.1) * 4);
  }

  draw(game, dt, time) {
    if (!this.view) return;
    const { ctx, view } = this;
    this.shake = Math.max(0, this.shake - dt);
    const jitter = this.shake * 18 * (Math.random() - .5);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0);
    ctx.setTransform(view.scale, 0, 0, view.scale, view.x + jitter, view.y + jitter * .5);

    for (const speck of this.specks) {
      const x = speck.x + Math.sin(time * .9 + speck.seed) * 10;
      const y = speck.y + Math.cos(time * .6 + speck.seed) * 11;
      ctx.globalAlpha = .15 + .32 * Math.sin(time * 1.5 + speck.seed) ** 2;
      oval(ctx, x, y, speck.size, speck.size, '#fff1b4');
    }
    ctx.globalAlpha = 1;

    if (game.phase === 'ready') {
      this.drawTitle(time, game.stage.accent);
      return;
    }

    track(ctx, game, time);
    const objects = game.objects.filter(object => {
      const distance = object.distance - game.distance;
      return !object.used && distance < FIELD.sight && distance > -29;
    });
    for (const object of objects.reverse()) {
      const distance = object.distance - game.distance;
      const point = project(game.objectLane(object), distance);
      ctx.save();
      ctx.globalAlpha = clamp((FIELD.sight - distance) / 140, 0, 1);
      ctx.translate(point.x, point.y);
      ctx.scale(point.scale, point.scale);
      if (object.kind === 'orb' || object.kind === 'high') coin(ctx, time + object.row, object.kind === 'high');
      else if (object.kind === 'pad') pad(ctx, time);
      else hazard(ctx, object.kind, time);
      ctx.restore();
    }

    const player = project(game.x, 0);
    glow(ctx, player.x, player.y - 65 - game.z, 61, '#ffcf5638');
    if (game.mercy > 0 && Math.sin(time * 38) > 0) ctx.globalAlpha = .57;
    flower(ctx, player.x, player.y, .58, time, game.lean, game.z, game.mercy > .77);
    ctx.globalAlpha = 1;
    this.drawEffects(dt);
  }
}
