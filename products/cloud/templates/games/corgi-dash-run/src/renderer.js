import { PALETTE as colors, RULES, VIEW } from './config.js';

const { width: W, height: H, horizon, baseline, laneWidth } = VIEW;
const TAU = Math.PI * 2;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const spot = (index) => ((Math.sin(index * 127.1 + 71.7) * 43758.5453) % 1 + 1) % 1;

function oval(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function ramp(ctx, x, y, bottom, stops) {
  const gradient = ctx.createLinearGradient(x, y, x, bottom);
  stops.forEach((color, index) => gradient.addColorStop(index / (stops.length - 1), color));
  return gradient;
}

function projection(lane, distance, scroll = 0) {
  const t = clamp(1 - distance / RULES.lookahead, 0, 1.38);
  const scale = .12 + .88 * t;
  const curve = 21 * Math.sin(t * Math.PI) * Math.cos(scroll * .004);
  return {
    x: W / 2 + curve + lane * laneWidth * scale,
    y: horizon + (baseline - horizon) * t ** 2,
    scale,
  };
}

function ribbons(ctx, left, right, distance, fill) {
  const points = [];
  for (const lane of [left, right]) {
    for (let index = 0; index <= 24; index++) {
      const t = (lane === left ? index : 24 - index) * 1.38 / 24;
      const point = projection(lane, (1 - t) * RULES.lookahead, distance);
      points.push([point.x, point.y]);
    }
  }
  polygon(ctx, points, fill);
}

function shadow(ctx, rx, ry, alpha = .24) {
  oval(ctx, 0, 3, rx, ry, 'rgba(61, 43, 33, ' + alpha + ')');
}

function bone(ctx, time) {
  ctx.rotate(-.67 + Math.sin(time * 4.1) * .2);
  ctx.beginPath();
  ctx.moveTo(-9, -4);
  ctx.bezierCurveTo(-22, -17, -26, -3, -20, 0);
  ctx.bezierCurveTo(-26, 6, -19, 15, -9, 4);
  ctx.lineTo(9, 4);
  ctx.bezierCurveTo(19, 15, 26, 6, 20, 0);
  ctx.bezierCurveTo(26, -3, 22, -17, 9, -4);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#ac6938';
  ctx.lineWidth = 2.8;
  ctx.stroke();
  ctx.fillStyle = ramp(ctx, 0, -10, 11, colors.treat);
  ctx.fill();
  oval(ctx, -16, -5, 3.3, 1.7, '#fffdf0', -.3);
  oval(ctx, 15, -6, 3, 1.6, '#fffdf0', .4);
}

function puddle(ctx, time, scale) {
  oval(ctx, 0, 2, 31, 14, '#7e7150');
  oval(ctx, 0, 0, 30, 12, ramp(ctx, 0, -12, 12, colors.water.slice().reverse()));
  oval(ctx, -10, -3, 12, 2.1, '#b6f3ed', -.11);
  oval(ctx, 13, 3, 7, 1.1, '#d5fbf2');
  const wave = (time * .85) % 1;
  ctx.beginPath();
  ctx.ellipse(6, -1, 3 + wave * 12, 1 + wave * 3, 0, 0, TAU);
  ctx.strokeStyle = 'rgba(227, 255, 244, ' + (.66 * (1 - wave)) + ')';
  ctx.lineWidth = 1 / Math.sqrt(scale);
  ctx.stroke();
}

function hurdle(ctx) {
  shadow(ctx, 32, 8);
  polygon(ctx, [[-27, 1], [-20, -1], [-15, -40], [-21, -40]], '#905537');
  polygon(ctx, [[26, 3], [31, 2], [24, -34], [18, -34]], '#905537');
  ctx.beginPath();
  ctx.roundRect(-30, -42, 60, 21, 4);
  ctx.fillStyle = ramp(ctx, 0, -42, -21, colors.hurdle);
  ctx.fill();
  polygon(ctx, [[-28, -39], [29, -39], [28, -36], [-28, -36]], '#fff0b7');
  for (const x of [-20, 0, 20]) {
    polygon(ctx, [[x - 8, -36], [x + 2, -36], [x + 9, -27], [x - 1, -27]], '#fff0c5');
  }
  for (const x of [-24, 24]) oval(ctx, x, -25, 1.5, 1.5, '#6d4536');
}

function hedge(ctx) {
  shadow(ctx, 33, 11);
  oval(ctx, 0, -15, 33, 17, '#436648');
  const leaf = ramp(ctx, 0, -60, -9, colors.hedge);
  for (const [x, y, size] of [[-24, -26, 12], [-13, -42, 15], [3, -45, 18], [20, -34, 15], [28, -21, 9], [-5, -25, 19]]) {
    oval(ctx, x, y, size, size * .93, leaf);
  }
  for (const [x, y] of [[-25, -29], [-9, -45], [4, -54], [20, -41], [13, -30], [-12, -26]]) {
    oval(ctx, x, y, 4.7, 1.8, '#d5e788', -.65);
  }
  for (const [x, y] of [[-17, -34], [6, -43], [23, -28]]) {
    oval(ctx, x, y, 2.8, 2.8, '#ffd18a');
    oval(ctx, x - .4, y - .6, 1, 1, '#fff5bf');
  }
}

function ear(ctx, x, y, tilt, flap) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt + flap);
  ctx.beginPath();
  ctx.moveTo(-15, 9);
  ctx.bezierCurveTo(-22, -15, -13, -44, -5, -44);
  ctx.bezierCurveTo(11, -42, 22, -7, 16, 9);
  ctx.closePath();
  ctx.strokeStyle = '#a75c3b';
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.fillStyle = ramp(ctx, 0, -44, 10, colors.coat);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-9, 3);
  ctx.bezierCurveTo(-13, -18, -7, -33, -3, -32);
  ctx.bezierCurveTo(6, -29, 11, -12, 10, 3);
  ctx.fillStyle = ramp(ctx, 0, -32, 5, ['#ffc2a2', '#c87565']);
  ctx.fill();
  ctx.restore();
}

function dog(ctx, x, y, size, clock, jump, moving, tilt, blink) {
  const stride = moving ? Math.sin(clock * 20) : Math.sin(clock * 8);
  const bouncing = moving ? Math.abs(stride) * 5 : Math.sin(clock * 4) * 2.2;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  shadow(ctx, 58 - jump * .16, 12 - jump * .04, Math.max(.08, .27 - jump * .002));
  ctx.translate(0, -jump / size - bouncing);
  ctx.rotate(tilt * .12 - (jump ? .06 : 0));

  ctx.save();
  ctx.translate(-48, -41);
  ctx.rotate(-.39 + stride * .26);
  oval(ctx, -5, -8, 11, 19, '#ac603d', -.75);
  oval(ctx, -6, -10, 9, 17, '#f2b66e', -.75);
  oval(ctx, -13, -18, 7, 8, '#fff3ca', -.75);
  ctx.restore();

  for (const [px, py, direction] of [[-42, -10, 1], [25, -12, -1]]) {
    oval(ctx, px + stride * 10 * direction, py - Math.max(0, stride * 8 * direction), 10, 13, '#b97448', .3 * direction);
  }
  oval(ctx, -17, -33, 48, 29, ramp(ctx, 0, -63, -6, colors.coat), -.1);
  oval(ctx, -26, -49, 31, 7, '#ffe1a0', -.13);
  oval(ctx, 14, -28, 28, 24, ramp(ctx, 0, -49, -6, colors.cream), -.2);
  for (const [px, direction] of [[-26, -1], [36, 1]]) {
    const legX = px + stride * 10 * direction;
    const legY = -11 - Math.max(0, stride * 10 * direction) - (jump ? 6 : 0);
    oval(ctx, legX, legY, 11, 14, ramp(ctx, 0, -23, 2, ['#ffc17c', '#b77249']), .3 * direction);
    oval(ctx, legX + 1, legY + 7, 11, 7, '#fff3d1', .15);
    oval(ctx, legX + 5, legY + 8, 1, 2.1, '#d9ad83', .2);
  }
  oval(ctx, 13, -45, 30, 9, '#377f73', -.05);
  oval(ctx, 13, -47, 28, 4, '#74b8a2', -.04);
  oval(ctx, 24, -39, 6, 6, '#ffe08e');
  oval(ctx, 23, -40, 2, 1.5, '#fff8c8');

  ear(ctx, -17, -86, -.35, stride * .045);
  ear(ctx, 40, -87, .32, -stride * .055);
  oval(ctx, 12, -73, 43, 34, '#ad663f', -.05);
  oval(ctx, 12, -74, 42, 32, ramp(ctx, 0, -105, -43, colors.coat), -.05);
  oval(ctx, -6, -95, 15, 3.1, '#ffe3aa', -.3);
  polygon(ctx, [[7, -103], [17, -105], [19, -94], [22, -84], [33, -72], [8, -66], [4, -80], [10, -94]], '#fff0cc');
  oval(ctx, 17, -59, 33, 20, ramp(ctx, 0, -79, -39, colors.cream), .04);
  oval(ctx, -17, -64, 9, 5, '#f4a37a', -.15);
  oval(ctx, 45, -62, 7, 4, '#f4a37a', .2);
  for (const [eyeX, eyeY] of [[-8, -78], [36, -77]]) {
    oval(ctx, eyeX, eyeY, 5.8, blink ? 1.25 : 8.4, colors.ink, -.12);
    if (!blink) {
      oval(ctx, eyeX + 1.2, eyeY - 3.2, 2.25, 2.55, '#fffce9');
      oval(ctx, eyeX - 1.4, eyeY + 3.1, 1, 1, '#dcad87');
    }
  }
  oval(ctx, 18, -54, 9, 9.5, colors.ink, .1);
  oval(ctx, 19, -49, 5.8, 5, '#ed9384', -.15);
  oval(ctx, 7, -60, 11, 6, '#fff1cc', -.2);
  oval(ctx, 27, -60, 10, 6, '#fff1cc', .2);
  oval(ctx, 18, -65, 10, 6, '#492e2a', .03);
  oval(ctx, 16, -67, 4.3, 1.6, '#a17a68', -.19);
  ctx.restore();
}

function flower(ctx, x, y, size, tint) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x + size, y - size * 2, x - size * .8, y - size * 4);
  ctx.strokeStyle = '#49764c';
  ctx.lineWidth = size * .35;
  ctx.stroke();
  for (let petal = 0; petal < 5; petal++) {
    const a = petal * TAU / 5;
    oval(ctx, x - size * .8 + Math.cos(a) * size * .85, y - size * 4 + Math.sin(a) * size * .85,
      size * .56, size * .42, tint, a);
  }
  oval(ctx, x - size * .8, y - size * 4, size * .38, size * .38, '#fff2a0');
}

function finishGate(ctx) {
  for (const x of [-105, 105]) {
    oval(ctx, x, 2, 15, 5, '#564d40');
    polygon(ctx, [[x - 5, 0], [x + 5, 0], [x + 5, -103], [x - 5, -103]], '#ae7245');
    polygon(ctx, [[x - 5, 0], [x - 1, 0], [x - 1, -103], [x - 5, -103]], '#ffe0a0');
    oval(ctx, x, -103, 7, 7, '#ffd27b');
  }
  ctx.beginPath();
  ctx.moveTo(-105, -99);
  ctx.quadraticCurveTo(0, -138, 105, -99);
  ctx.lineTo(105, -71);
  ctx.quadraticCurveTo(0, -105, -105, -71);
  ctx.fillStyle = ramp(ctx, 0, -125, -71, ['#ffe59a', '#ec9a52']);
  ctx.fill();
  ctx.fillStyle = '#633e2e';
  ctx.font = '900 22px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText('FINISH', 0, -88);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.time = 0;
    this.shake = 0;
    this.particles = [];
    this.popups = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  reset() {
    this.shake = 0;
    this.particles.length = 0;
    this.popups.length = 0;
  }

  resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2.5);
    const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (width !== this.canvas.width) this.canvas.width = width;
    if (height !== this.canvas.height) this.canvas.height = height;
  }

  effect(event) {
    const { type } = event;
    if (!['treat', 'clear', 'hit', 'jump', 'dodge', 'win'].includes(type)) return;
    const x = W / 2 + event.x * laneWidth;
    const y = baseline - event.z - (type === 'treat' ? 34 : 9);
    const palette = type === 'hit' && event.kind === 'p' ? colors.water : colors.spark;
    if (type === 'hit') this.shake = this.reduced ? 0 : .32;
    if (type === 'treat' || type === 'clear') {
      const label = type === 'clear' ? '+35  NICE JUMP'
        : '+' + event.bonus + (event.combo > 1 ? '  ×' + Math.min(event.combo, RULES.comboCap) : '');
      this.popups.push({ x, y: y - 66, age: 0, label });
    }
    const count = type === 'win' ? 37 : type === 'jump' || type === 'dodge' ? 6 : 17;
    for (let index = 0; index < (this.reduced ? Math.min(count, 5) : count); index++) {
      const a = Math.random() * TAU;
      const speed = 35 + Math.random() * 145;
      this.particles.push({
        x: x + (type === 'win' ? (Math.random() - .5) * 200 : 0), y,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 35,
        size: 1.4 + Math.random() * 3.3, age: 0, life: .35 + Math.random() * .5,
        color: palette[index % palette.length], diamond: type === 'treat' || type === 'win',
      });
    }
  }

  background() {
    const { ctx, image } = this;
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    } else {
      ctx.fillStyle = ramp(ctx, 0, 0, H, colors.sky);
      ctx.fillRect(0, 0, W, H);
      oval(ctx, 272, 96, 38, 38, '#fff2ba');
      oval(ctx, 78, 373, 218, 148, '#a2c480', -.26);
      oval(ctx, 281, 445, 232, 134, '#689f6e', -.28);
    }
  }

  trail(scroll) {
    const { ctx } = this;
    ribbons(ctx, -2.6, 2.6, scroll, ramp(ctx, 0, horizon, H, colors.turf));
    ribbons(ctx, -1.72, 1.72, scroll, '#956d4a');
    ribbons(ctx, -1.65, 1.65, scroll, colors.edge);
    ribbons(ctx, -1.57, 1.57, scroll, ramp(ctx, 0, horizon, H, colors.road));

    for (let index = -4; index < 24; index++) {
      const id = Math.floor(scroll / 20) + index;
      const depth = id * 20 - scroll;
      const point = projection((spot(id) - .5) * 2.8, depth, scroll);
      oval(ctx, point.x, point.y, point.scale * (2 + spot(id + 5) * 6), point.scale * 1.3,
        index % 3 ? '#f3cf8f75' : '#ac764d65', -.08);
    }
    for (let depth = 336 - scroll % 47; depth > -100; depth -= 47) {
      for (const lane of [-.5, .5]) {
        const p = projection(lane, depth, scroll);
        const q = projection(lane, depth - 12, scroll);
        polygon(ctx, [[p.x - p.scale, p.y], [p.x + p.scale, p.y],
          [q.x + q.scale, q.y], [q.x - q.scale, q.y]], '#ffe7aa93');
      }
    }

    for (let index = 17; index >= -4; index--) {
      const id = Math.floor(scroll / 25) + index;
      const depth = id * 25 - scroll;
      if (depth > RULES.lookahead) continue;
      for (const side of [-1, 1]) {
        const p = projection(side * (1.82 + spot(id * side) * .65), depth, scroll);
        const s = p.scale;
        oval(ctx, p.x, p.y, 11 * s, 4 * s, '#577c4c7a');
        flower(ctx, p.x, p.y, (2 + spot(id + side) * 2.8) * s,
          ['#fff0ae', '#ff9c82', '#e7c5ff'][Math.abs(id + side) % 3]);
        if (id % 3 === 0) {
          flower(ctx, p.x + 9 * s, p.y + 3 * s, 2.2 * s, '#fff4d5');
        }
      }
    }
  }

  object(item, point) {
    const { ctx, time } = this;
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.scale(point.scale, point.scale);
    if (item.kind === 'b') {
      shadow(ctx, 18, 4, .18);
      ctx.translate(0, -26 + Math.sin(time * 5 + item.lane * 2) * 5);
      oval(ctx, 0, 0, 22, 22, '#ffea9b38');
      bone(ctx, time + item.lane);
    } else if (item.kind === 'p') {
      puddle(ctx, time, point.scale);
    } else if (item.kind === 'h') {
      hurdle(ctx);
    } else if (item.kind === 'f') {
      finishGate(ctx);
    } else {
      hedge(ctx);
    }
    ctx.restore();
  }

  atmosphere() {
    const { ctx, time } = this;
    for (let index = 0; index < 26; index++) {
      const x = (spot(index) * W + time * (5 + spot(index + 9) * 11)) % W;
      const y = spot(index + 33) * H + Math.sin(time + index) * 9;
      const alpha = (.28 + .2 * Math.sin(time * 1.8 + index)).toFixed(2);
      oval(ctx, x, y, 1 + spot(index + 52) * 1.5, 1.2, 'rgba(255, 250, 205, ' + alpha + ')');
    }
  }

  effects(dt) {
    const { ctx } = this;
    this.particles = this.particles.filter(p => p.age < p.life);
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 240 * dt;
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      if (p.diamond) {
        polygon(ctx, [[p.x - p.size, p.y], [p.x, p.y - p.size * 1.6],
          [p.x + p.size, p.y], [p.x, p.y + p.size * 1.6]], p.color);
      } else {
        oval(ctx, p.x, p.y, p.size, p.size * .7, p.color, p.age * 7);
      }
    }
    this.popups = this.popups.filter(p => p.age < .85);
    for (const p of this.popups) {
      p.age += dt;
      ctx.globalAlpha = clamp((.85 - p.age) * 5, 0, 1);
      ctx.textAlign = 'center';
      ctx.font = '900 17px system-ui';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#67422b';
      ctx.fillStyle = '#fff3b3';
      const x = clamp(p.x, 62, W - 62);
      const y = p.y - p.age * 56;
      ctx.strokeText(p.label, x, y);
      ctx.fillText(p.label, x, y);
    }
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const { ctx } = this;
    const title = game.phase === 'title';
    const playing = game.phase === 'playing';
    const active = game.phase !== 'paused';
    if (active && (!title || !this.reduced)) this.time += dt;
    this.shake = Math.max(0, this.shake - dt);
    const time = this.time;
    const scroll = title ? (this.reduced ? 0 : time * 37) : game.distance;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    this.background();
    ctx.save();
    ctx.translate(Math.sin(time * 83) * this.shake * 17, Math.cos(time * 65) * this.shake * 11);
    this.trail(scroll);
    const showcase = [
      { kind: 'b', lane: 1.14, at: 192 }, { kind: 'b', lane: -.93, at: 156 },
      { kind: 'b', lane: 1.42, at: 94 }, { kind: 'b', lane: -1.38, at: 65 },
    ];
    const objects = title ? showcase : [...game.objects].sort((a, b) => b.at - a.at);
    if (!title && !game.endless && Math.abs(game.finish - scroll) <= RULES.lookahead) {
      this.object({ kind: 'f' }, projection(0, game.finish - scroll, scroll));
    }
    const drawObject = item => this.object(item, projection(item.lane, item.at - (title ? 0 : scroll), scroll));
    for (const item of objects) {
      if (title || item.at >= scroll) drawObject(item);
    }
    if (game.recovery > 0 && playing && !this.reduced && Math.floor(game.elapsed * 16) % 2) ctx.globalAlpha = .55;
    dog(ctx, W / 2 + (title ? Math.sin(time * 2.1) * 7 : game.x * laneWidth),
      title ? 448 : baseline, title ? 1.25 : .85,
      title ? time : game.elapsed + (game.result === 'win' ? time * .3 : 0),
      game.z, (title && !this.reduced) || (playing && !game.z && !this.reduced),
      game.lane - game.x, time % 3.6 > 3.48);
    ctx.globalAlpha = 1;
    if (!title) {
      for (const item of objects) {
        if (item.at < scroll) drawObject(item);
      }
    }
    this.atmosphere();
    this.effects(active ? dt : 0);
    ctx.restore();
    const shade = ctx.createRadialGradient(180, 315, 143, 180, 315, 365);
    shade.addColorStop(0, '#19392700');
    shade.addColorStop(1, '#15372750');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, W, H);
  }
}
