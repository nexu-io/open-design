import { PAINT, RULES, TOYS, WIDTH } from './config.js';

const TAU = Math.PI * 2;
const FONT = 'system-ui, sans-serif';

function gradient(ctx, y1, y2, colors) {
  const fill = ctx.createLinearGradient(0, y1, 0, y2);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function oval(ctx, x, y, rx, ry, fill, angle = 0) {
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

function path(ctx, draw, fill, stroke, width = 2) {
  ctx.beginPath();
  draw(ctx);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }
}

function sparkle(ctx, x, y, r, color, points = 4, inner = .28) {
  path(ctx, p => {
    for (let i = 0; i < points * 2; i++) {
      const a = i * Math.PI / points - Math.PI / 2;
      const d = r * (i % 2 ? inner : 1);
      p.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    }
    p.closePath();
  }, color);
}

function eyes(ctx, x, y, size = 1) {
  for (const side of [-1, 1]) {
    oval(ctx, x + side * 15 * size, y, 3.3 * size, 4.9 * size, '#43263e');
    oval(ctx, x + side * 15 * size - .8, y - 1.8, 1.05, 1.2, '#fff5e8');
  }
}

function blush(ctx, y, color, x = 25) {
  oval(ctx, -x, y, 5.6, 3, color, .1);
  oval(ctx, x, y, 5.6, 3, color, -.1);
}

function pig(ctx, body, edge, accent) {
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    path(ctx, p => {
      p.moveTo(15, -24); p.quadraticCurveTo(16, -50, 34, -46);
      p.quadraticCurveTo(47, -43, 38, -16); p.closePath();
    }, body, edge);
    oval(ctx, 27, -33, 6, 9, accent, .55);
    oval(ctx, 21, 28, 12, 13, body, -.2);
    ctx.restore();
  }
  oval(ctx, 0, 3, 45, 37, edge);
  oval(ctx, 0, .8, 44, 35, body);
  eyes(ctx, 0, -5, 1.13);
  blush(ctx, 9, '#f477a1', 29);
  oval(ctx, 0, 13, 19, 13, accent);
  oval(ctx, 0, 11, 19, 12, '#ffb0cb');
  oval(ctx, -6, 12, 2.9, 4.3, accent, -.15);
  oval(ctx, 6, 12, 2.9, 4.3, accent, .15);
  oval(ctx, -7, 4.7, 7, 1.6, '#ffdbea', -.13);
}

function bear(ctx, body, edge, accent) {
  for (const side of [-1, 1]) {
    oval(ctx, side * 25, -27, 16, 16, edge);
    oval(ctx, side * 25, -29, 14, 14, body);
    oval(ctx, side * 25, -29, 8, 8, accent);
    oval(ctx, side * 20, 26, 12, 14, edge);
  }
  oval(ctx, 0, 1, 41, 37, edge);
  oval(ctx, 0, -1, 40, 35, body);
  oval(ctx, 0, 14, 18, 14, '#ffe2ae');
  eyes(ctx, 0, -7);
  blush(ctx, 7, '#eb9a75');
  oval(ctx, 0, 7, 6, 4, '#613646');
  path(ctx, p => { p.moveTo(-6, 15); p.quadraticCurveTo(0, 21, 6, 15); }, null, edge, 1.8);
  path(ctx, p => {
    p.moveTo(0, 34); p.lineTo(-13, 28); p.lineTo(-13, 42); p.lineTo(0, 38);
    p.lineTo(13, 42); p.lineTo(13, 28); p.closePath();
  }, '#55c4c2', '#337b88', 1.5);
  oval(ctx, 0, 35.5, 5, 5, '#a8efe0');
}

function duck(ctx, body, edge, accent) {
  path(ctx, p => {
    p.moveTo(-43, 3); p.quadraticCurveTo(-33, 11, -12, 3);
    p.bezierCurveTo(-5, -22, 38, -18, 42, 9);
    p.bezierCurveTo(49, 47, -41, 50, -43, 3); p.closePath();
  }, body, edge, 2.4);
  oval(ctx, 8, -14, 24, 26, body);
  oval(ctx, -11, 20, 16, 9, '#ffdb67', -.27);
  oval(ctx, 31, -8, 14, 7, accent, -.13);
  oval(ctx, 31, -10, 12, 3.7, '#ffa263', -.13);
  oval(ctx, 18, -19, 3.4, 4.8, '#543041');
  oval(ctx, 17, -20.5, 1, 1.2, '#fff8db');
  oval(ctx, 18, -7, 5, 2.4, '#f9a360');
}

function ball(ctx, body, edge) {
  oval(ctx, 0, 0, 42, 42, edge);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, -1, 40, 0, TAU);
  ctx.clip();
  oval(ctx, 0, 0, 42, 42, body);
  path(ctx, p => {
    p.moveTo(-15, -8); p.quadraticCurveTo(11, -32, 37, -32);
    p.lineTo(51, 10); p.quadraticCurveTo(18, 3, -15, -8); p.closePath();
  }, gradient(ctx, -32, 12, ['#fff9ba', '#ffc754', '#de8840']));
  path(ctx, p => {
    p.moveTo(-15, -8); p.quadraticCurveTo(12, 7, 25, 38);
    p.lineTo(-16, 52); p.quadraticCurveTo(-4, 17, -15, -8); p.closePath();
  }, gradient(ctx, -21, 40, ['#ffe2e9', '#ff9dbd', '#d8608b']));
  oval(ctx, -15, -8, 9, 7, '#fff5cf', -.5);
  ctx.restore();
}

function rocket(ctx, body, edge, accent) {
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    path(ctx, p => {
      p.moveTo(16, 1); p.quadraticCurveTo(39, 6, 34, 35);
      p.lineTo(15, 22); p.closePath();
    }, gradient(ctx, 2, 35, [accent, '#d360a3', '#812e71']), edge);
    ctx.restore();
  }
  box(ctx, -13, 22, 26, 15, 5, '#7556bf');
  path(ctx, p => {
    p.moveTo(0, -45); p.bezierCurveTo(27, -27, 27, 11, 16, 27);
    p.lineTo(-16, 27); p.bezierCurveTo(-27, 11, -27, -27, 0, -45); p.closePath();
  }, body, edge, 2.6);
  path(ctx, p => {
    p.moveTo(0, -43); p.quadraticCurveTo(13, -34, 18, -18);
    p.quadraticCurveTo(0, -12, -18, -18); p.quadraticCurveTo(-13, -34, 0, -43);
  }, gradient(ctx, -44, -13, ['#ffe1ea', accent, '#ca5e9a']));
  oval(ctx, 0, 0, 13, 13, '#624a9a');
  oval(ctx, 0, -1, 10, 10, gradient(ctx, -11, 9, ['#c8fcff', '#60bbea', '#5170c6']));
  oval(ctx, -3, -4, 4.3, 2.1, '#dcffff', -.54);
}

function star(ctx, body, edge) {
  sparkle(ctx, 0, 1, 46, edge, 5, .54);
  sparkle(ctx, 0, -2, 43, body, 5, .55);
  eyes(ctx, 0, 0, .75);
  blush(ctx, 9, '#ef966b', 17);
  path(ctx, p => { p.moveTo(-4, 8); p.quadraticCurveTo(0, 14, 4, 8); }, null, edge, 1.5);
}

function frog(ctx, body, edge, accent) {
  for (const side of [-1, 1]) {
    oval(ctx, side * 21, -24, 15, 17, edge);
    oval(ctx, side * 21, -26, 13.5, 16, body);
  }
  oval(ctx, 0, 7, 43, 31, edge);
  oval(ctx, 0, 5, 42, 30, body);
  oval(ctx, 0, 17, 24, 11, '#d8ef9c');
  for (const side of [-1, 1]) {
    oval(ctx, side * 21, -25, 7, 8, '#ecf8ba');
    oval(ctx, side * 21, -25, 3, 5, '#354239');
  }
  blush(ctx, 3, accent);
  path(ctx, p => { p.moveTo(-10, 6); p.quadraticCurveTo(0, 15, 10, 6); }, null, edge, 2);
}

function robot(ctx, body, edge, accent) {
  box(ctx, -44, -10, 13, 28, 6, edge);
  box(ctx, 31, -10, 13, 28, 6, edge);
  box(ctx, -3, -38, 6, 16, 3, edge);
  oval(ctx, 0, -38, 6, 6, accent);
  box(ctx, -36, -25, 72, 63, 15, edge);
  box(ctx, -34, -24, 68, 58, 13, body);
  box(ctx, -27, -12, 54, 31, 10, '#434776');
  for (const side of [-1, 1]) oval(ctx, side * 13, 0, 5, 6, '#aaf7ff');
  box(ctx, -7, 10, 14, 2, 1, accent);
  oval(ctx, 0, 26, 3, 3, accent);
}

const drawings = { pig, bear, duck, ball, rocket, star, frog, robot };

function makeSprite(type) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 192;
  const ctx = canvas.getContext('2d');
  ctx.translate(96, 96);
  ctx.scale(1.65, 1.65);
  const [light, mid, edge, accent] = TOYS[type].paint;
  const body = gradient(ctx, -42, 38, [light, mid, edge]);
  ctx.shadowColor = '#2a142e78';
  ctx.shadowBlur = 2;
  ctx.shadowOffsetY = 3;
  drawings[type](ctx, body, edge, accent);
  ctx.shadowColor = 'transparent';
  oval(ctx, type === 'duck' ? 2 : -15, type === 'duck' ? -29 : -18, 10, 3, '#ffffff74', -.5);
  oval(ctx, type === 'duck' ? 11 : -5, type === 'duck' ? -34 : -24, 2.3, 1.5, '#ffffff9d', -.4);
  return canvas;
}

const trayX = slot => 44 + slot * 50.3;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.sprites = new Map(Object.keys(TOYS).map(type => [type, makeSprite(type)]));
    this.effects = [];
    this.flights = [];
    this.shake = 0;
    this.flash = 0;
    this.hover = null;
  }

  resize(width, height, dpr) {
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
  }

  toy(type, x, y, r, angle = 0) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const size = r * 2.59;
    ctx.drawImage(this.sprites.get(type), -size / 2, -size / 2, size, size);
    ctx.restore();
  }

  burst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 45 + Math.random() * 180;
      this.effects.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 55,
        color: i % 3 ? color : '#fff2aa', life: .34 + Math.random() * .48, size: 2 + Math.random() * 4 });
    }
  }

  event(event, game) {
    const y = game.height - 101;
    if (event.type === 'reset') {
      this.effects = [];
      this.flights = [];
      this.shake = this.flash = 0;
      this.hover = null;
    }
    if (event.type === 'pick') {
      const { toy, slot } = event;
      this.flights.push({ toy, slot, age: 0 });
      this.burst(toy.x, toy.y, TOYS[toy.type].paint[0], 7);
    }
    if (event.type === 'match') {
      const color = TOYS[event.toyType].paint[1];
      event.slots.filter(slot => slot < RULES.traySize).forEach(slot => this.burst(trayX(slot), y, color, 12));
      this.effects.push({ x: WIDTH / 2, y: y - 85, vy: -45, vx: 0, life: 1.1, color,
        label: event.combo > 1 ? '+' + event.points + '   ·   ' + event.combo + '× COMBO' : '+' + event.points + '   ·   TRIPLE!' });
      this.shake = .20;
      this.flash = .33;
    }
    if (event.type === 'freeze') {
      this.burst(WIDTH / 2, game.height / 2, PAINT.ice, 30);
      this.flash = .4;
    }
    if (event.type === 'pop_out') this.burst(WIDTH / 2, game.floor - 72, PAINT.pink, 16);
    if (event.type === 'full') this.shake = .3;
    if (event.type === 'victory') {
      for (const x of [75, 195, 315]) this.burst(x, game.height * .42, PAINT.pink, 24);
    }
  }

  backdrop(height, title, elapsed) {
    const ctx = this.ctx;
    ctx.fillStyle = gradient(ctx, 0, height, ['#ffe9cd', '#f6cbcd', '#936d9c']);
    ctx.fillRect(0, 0, WIDTH, height);
    if (this.background.complete && this.background.naturalWidth) {
      const img = this.background;
      const scale = Math.max(WIDTH / img.width, height / img.height);
      ctx.drawImage(img, (WIDTH - img.width * scale) / 2, (height - img.height * scale) / 2, img.width * scale, img.height * scale);
      ctx.fillStyle = gradient(ctx, 0, height, ['#ffe6c89c', '#ffd6d049', '#ac689071']);
      ctx.fillRect(0, 0, WIDTH, height);
    }
    const originY = title ? height * .49 : height * .38;
    const light = ctx.createRadialGradient(195, originY, 16, 195, originY, 310);
    light.addColorStop(0, '#fff8d9d9');
    light.addColorStop(1, '#fff3d500');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, WIDTH, height);
    for (let i = 0; i < 13; i++) {
      const angle = i / 13 * TAU + elapsed * .035;
      path(ctx, p => {
        p.moveTo(195, originY);
        p.arc(195, originY, height, angle, angle + .12);
        p.closePath();
      }, '#fff7e335');
    }
    for (let i = 0; i < 20; i++) {
      const x = 16 + (i * 137) % 358;
      const y = 80 + (i * 89) % Math.max(1, height - 190);
      sparkle(ctx, x, y + Math.sin(elapsed * 1.25 + i) * 7, i % 3 ? 3 : 6, i % 4 ? '#fff9e8a6' : '#e88aa683');
    }
  }

  bin(game) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    const bottom = game.floor + 12;
    if (title) {
      oval(ctx, 195, bottom + 9, 173, 30, '#56224d23');
      oval(ctx, 195, bottom + 3, 169, 24, '#a4538059');
      oval(ctx, 195, bottom - 3, 159, 18, '#ffd2cb');
      return;
    }
    const top = 107;
    const height = bottom - top;
    box(ctx, 12, top + 9, 366, height, 35, '#4b214b34');
    box(ctx, 11, top, 368, height, 35, gradient(ctx, top, bottom, PAINT.rim));
    box(ctx, 19, top + 8, 352, height - 17, 28, '#fff2db9c');
    box(ctx, 23, top + 12, 344, height - 24, 25, gradient(ctx, top, bottom, PAINT.lining));
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(23, top + 12, 344, height - 24, 25);
    ctx.clip();
    for (let row = 0; row < height / 26; row++) {
      for (let col = 0; col < 14; col++) {
        oval(ctx, 25 + col * 27 + row % 2 * 13, top + 25 + row * 26, 1.5, 1.5, '#ffc7d32c');
      }
    }
    if (game.matched === 0 && game.elapsed < 5) {
      ctx.fillStyle = '#ffe3df';
      ctx.textAlign = 'center';
      ctx.font = '800 11px ' + FONT;
      ctx.fillText('PICK THREE OF A KIND', WIDTH / 2, top + 43);
    }
    ctx.restore();
  }

  tray(game) {
    const ctx = this.ctx;
    const y = game.height - 101;
    const lip = game.full ? '#c45677' : '#b66d85';
    box(ctx, 13, y - 26, 364, 57, 19, '#4e244958');
    box(ctx, 13, y - 28, 364, 56, 19, gradient(ctx, y - 28, y + 28, ['#fff0d9', '#f5bec5', lip]));
    for (let i = 0; i < RULES.traySize; i++) {
      const x = trayX(i);
      box(ctx, x - 22, y - 21, 44, 42, 10, gradient(ctx, y - 20, y + 21, ['#97536f', '#c9859e', '#f6c6c6']));
      box(ctx, x - 19, y - 18, 38, 36, 8, '#6d395c5c');
      const toy = game.tray[i];
      if (toy && !this.flights.some(flight => flight.toy.id === toy.id)) this.toy(toy.type, x, y, 18, 0);
      if (!toy) oval(ctx, x, y, 2.2, 2.2, '#ffebe494');
    }
  }

  draw(game, dt, elapsed) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    const height = game.height;
    const active = game.phase === 'playing' || title;
    ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / height, 0, 0);
    this.backdrop(height, title, elapsed);
    ctx.save();
    this.shake = Math.max(0, this.shake - dt);
    if (this.shake > 0) ctx.translate(Math.sin(this.shake * 142) * this.shake * 19, 0);
    this.bin(game);
    for (const toy of game.toys) {
      const drift = title ? Math.sin(elapsed * 2 + toy.id * .7) * 2.8 : 0;
      if (active && toy.id === this.hover) {
        oval(ctx, toy.x, toy.y, toy.r * 1.02, toy.r * 1.02, '#fff3b78c');
      }
      this.toy(toy.type, toy.x, toy.y + drift, toy.r, toy.angle + drift * .029);
    }
    if (!title) this.tray(game);
    for (const flight of this.flights) {
      flight.age += dt;
      const t = Math.min(1, flight.age / .26);
      const blend = 1 - (1 - t) ** 2;
      const { toy, slot } = flight;
      this.toy(toy.type, toy.x + (trayX(slot) - toy.x) * blend,
        toy.y + (height - 101 - toy.y) * blend - Math.sin(t * Math.PI) * 36,
        toy.r + (17 - toy.r) * blend, toy.angle + t * .55);
    }
    this.flights = this.flights.filter(flight => flight.age < .26);
    for (const effect of this.effects) {
      effect.life -= dt;
      effect.x += effect.vx * dt;
      effect.y += effect.vy * dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, effect.life * 3));
      if (effect.label) {
        ctx.font = '900 22px ' + FONT;
        ctx.textAlign = 'center';
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#602647';
        ctx.strokeText(effect.label, effect.x, effect.y);
        ctx.fillStyle = '#fff2c4';
        ctx.fillText(effect.label, effect.x, effect.y);
      } else {
        effect.vy += dt * 245;
        sparkle(ctx, effect.x, effect.y, effect.size, effect.color);
      }
    }
    ctx.globalAlpha = 1;
    this.effects = this.effects.filter(effect => effect.life > 0);
    this.flash = Math.max(0, this.flash - dt);
    if (this.flash > 0) {
      ctx.globalAlpha = this.flash * .32;
      ctx.fillStyle = game.freezeLeft > 0 ? PAINT.ice : PAINT.cream;
      ctx.fillRect(0, 0, WIDTH, height);
    }
    ctx.restore();
  }
}
