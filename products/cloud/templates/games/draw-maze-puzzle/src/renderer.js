import { COLORS, DEMO_LEVEL } from './config.js';

const TAU = Math.PI * 2;

function rounded(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, y, height, top, bottom) {
  const paint = ctx.createLinearGradient(0, y, 0, y + height);
  paint.addColorStop(0, top);
  paint.addColorStop(1, bottom);
  return paint;
}

function symbol(ctx, type, x, y, radius, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(radius, radius);
  ctx.beginPath();
  if (type === 'circle') ctx.arc(0, 0, .76, 0, TAU);
  else if (type === 'heart') {
    ctx.moveTo(0, .85);
    ctx.bezierCurveTo(-2, -.3, -.6, -1.5, 0, -.43);
    ctx.bezierCurveTo(.6, -1.5, 2, -.3, 0, .85);
  } else {
    const count = { triangle: 3, diamond: 4, star: 10 }[type];
    for (let i = 0; i < count; i++) {
      const a = TAU * i / count - Math.PI / 2;
      const r = type === 'star' && i % 2 ? .44 : 1;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

export class Renderer {
  constructor(canvas, board) {
    this.canvas = canvas;
    this.boardElement = board;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.flash = null;
    this.time = 0;
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const board = this.boardElement.getBoundingClientRect();
    this.width = rect.width;
    this.height = rect.height;
    this.ratio = Math.min(2.5, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(rect.width * this.ratio);
    this.canvas.height = Math.round(rect.height * this.ratio);
    this.board = { x: board.left - rect.left, y: board.top - rect.top, width: board.width };
  }

  point(tile, size) {
    const step = this.board.width / size;
    return {
      x: this.board.x + (tile % size + .5) * step,
      y: this.board.y + (Math.floor(tile / size) + .5) * step,
    };
  }

  resetEffects() {
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.flash = null;
  }

  event(event, size) {
    const { type, tile, pair } = event;
    if (!['link', 'bump', 'win'].includes(type)) return;
    const color = COLORS[pair]?.mid ?? '#fff2c4';
    if (type === 'bump') {
      this.shake = .21;
      this.flash = { tile, remaining: .36 };
    }
    if (type === 'link' && event.points) {
      this.labels.push({ tile, color, age: 0, text: event.chain > 1 ? `+${event.points}   ×${event.chain}` : `+${event.points}` });
    }
    const count = type === 'win' ? 30 : type === 'link' ? 16 : 7;
    if (this.reducedMotion.matches) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const speed = 35 + Math.random() * 105;
      this.particles.push({
        tile, size, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 35,
        life: .34 + Math.random() * .52, age: 0, radius: 1.4 + Math.random() * 3,
        color: type === 'bump' ? '#ff8caa' : i % 3 ? color : '#fff6cf',
      });
    }
  }

  backdrop() {
    const { ctx, width: w, height: h, time } = this;
    ctx.fillStyle = gradient(ctx, 0, h, '#49365e', '#211a37');
    ctx.fillRect(0, 0, w, h);
    const image = this.background;
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale;
      const ih = image.naturalHeight * scale;
      ctx.globalAlpha = .55;
      ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }

    const veil = ctx.createLinearGradient(0, 0, 0, h);
    veil.addColorStop(0, '#221632e3');
    veil.addColorStop(.38, '#492c59ac');
    veil.addColorStop(.68, '#28204473');
    veil.addColorStop(1, '#18142cf8');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, w, h);
    const light = ctx.createRadialGradient(w * .84, h * .29, 0, w * .84, h * .29, h * .55);
    light.addColorStop(0, '#f8a88446');
    light.addColorStop(1, '#f8a88400');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.strokeStyle = '#eac3f529';
    ctx.lineWidth = 1;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(-20, h * (.12 + i * .025));
      ctx.bezierCurveTo(w * .56, h * (.49 + i * .009), w * .58, h * (.02 + i * .01), w + 20, h * (.05 + i * .021));
      ctx.stroke();
    }
    for (let i = 0; i < 36; i++) {
      const x = w * (((i * 73 + 9) % 113) / 113);
      const y = h * (((i * 47 + 6) % 101) / 101);
      ctx.globalAlpha = .18 + .24 * (1 + Math.sin(i * 2.4 + time * 1.55)) / 2;
      if (i % 7 === 0) symbol(ctx, 'diamond', x, y, 4.5, '#ffe4b3');
      else ellipse(ctx, x, y, i % 3 * .35 + .55, i % 3 * .35 + .55, '#ffe6d8');
    }
    ctx.restore();
  }

  tiles(level) {
    const { ctx, board } = this;
    const { x, y, width } = board;
    const step = width / level.size;
    const rim = Math.min(10, step * .21);
    const radius = Math.min(23, step * .45);
    ctx.shadowColor = '#160d29b3';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 12;
    rounded(ctx, x - rim, y - rim, width + rim * 2, width + rim * 2, radius,
      gradient(ctx, y - rim, width + rim * 2, '#8b6b9a', '#372b51'));
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    rounded(ctx, x - rim + 1, y - rim + 2, width + rim * 2 - 2, width + rim * 2 - 4, radius - 1,
      gradient(ctx, y - rim, width + rim * 2, '#544369', '#28243e'));
    rounded(ctx, x - 2, y - 2, width + 4, width + 4, 11, '#221b36');

    const half = step / 2;
    for (let tile = 0; tile < level.size ** 2; tile++) {
      const p = this.point(tile, level.size);
      const left = p.x - half + 1.5;
      const top = p.y - half + 1.5;
      const wall = level.walls.has(tile);
      const tileRadius = Math.min(8, step * .15);
      rounded(ctx, left, top, step - 3, step - 3, tileRadius,
        wall ? '#271d37' : gradient(ctx, top, step - 3, '#4b3c62', '#352a4b'));
      if (wall) this.stone(p.x, p.y, step);
      else ellipse(ctx, p.x, p.y, 1.25, 1.25, '#b99acf5e');
      if (this.flash?.tile === tile && this.flash.remaining > 0) {
        ctx.globalAlpha = this.flash.remaining * 1.4;
        rounded(ctx, left, top, step - 3, step - 3, tileRadius, '#ff6488');
        ctx.globalAlpha = 1;
      }
    }
  }

  stone(x, y, step) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(step, step);
    ellipse(ctx, 0, .23, .36, .105, '#171327a6');
    const shape = (points, fill) => {
      ctx.beginPath();
      for (const [px, py] of points) ctx.lineTo(px, py);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };
    shape([[-.33,.1],[-.26,-.16],[-.06,-.28],[.22,-.2],[.34,.07],[.21,.25],[-.22,.24]], '#534565');
    shape([[-.26,-.16],[-.06,-.28],[.22,-.2],[.12,-.08],[-.17,-.04]], '#91749d');
    shape([[-.17,-.04],[.12,-.08],[.22,-.2],[.34,.07],[.21,.25],[.08,.13]], '#6e597e');
    shape([[-.33,.1],[-.26,-.16],[-.17,-.04],[.08,.13],[.21,.25],[-.22,.24]], '#4c405e');
    ctx.restore();
  }

  route(tiles, size, color, draft) {
    if (tiles.length < 2) return;
    const { ctx } = this;
    const step = this.board.width / size;
    ctx.save();
    ctx.beginPath();
    for (const tile of tiles) {
      const { x, y } = this.point(tile, size);
      ctx.lineTo(x, y);
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = step * .32;
    ctx.strokeStyle = color.dark;
    ctx.shadowColor = color.mid;
    ctx.shadowBlur = draft ? 15 : 9;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.lineWidth = step * .23;
    ctx.strokeStyle = color.mid;
    ctx.stroke();
    ctx.lineWidth = step * .072;
    ctx.strokeStyle = color.light;
    ctx.stroke();
    ctx.restore();
  }

  portal(x, y, s, color, linked) {
    const { ctx, time } = this;
    const r = s * .29;
    ctx.save();
    const pulse = .5 + Math.sin(time * 3 + x) * .5;
    if (linked) {
      ctx.shadowColor = color.mid;
      ctx.shadowBlur = 9 + pulse * 5;
    }
    ellipse(ctx, x, y + 2, r * 1.14, r * 1.14, color.dark);
    ellipse(ctx, x, y, r * 1.1, r * 1.1, gradient(ctx, y - r, r * 2, color.light, color.dark));
    ctx.shadowBlur = 0;
    ellipse(ctx, x, y, r * .82, r * .82, linked ? color.mid : '#28213e');
    symbol(ctx, color.symbol, x, y, r * .53, linked ? color.dark : color.light);
    ctx.restore();
  }

  lantern(x, y, s, color, index, live) {
    const { ctx, time } = this;
    const float = Math.sin(time * 3.4 + index * 1.6) * (live ? s * .037 : 0);
    const r = s * .31;
    ellipse(ctx, x, y + r * .91, r, r * .32, '#160f2c85');
    y += float;
    ctx.save();
    ctx.shadowColor = color.mid;
    ctx.shadowBlur = live ? 9 : 3;
    rounded(ctx, x - r * .96, y - r * .85, r * 1.92, r * 1.76, r * .55,
      gradient(ctx, y - r, r * 2, color.light, color.dark));
    ctx.shadowBlur = 0;
    rounded(ctx, x - r * .83, y - r * .77, r * 1.66, r * 1.36, r * .48,
      gradient(ctx, y - r * .77, r * 1.36, color.light, color.mid));
    ellipse(ctx, x - r * .43, y - r * .47, r * .23, r * .1, '#ffffffa6');
    symbol(ctx, color.symbol, x, y - r * .96, r * .35, color.light);
    const blink = Math.sin(time * 2.15 + index * 2.8) > .991;
    for (const side of [-1, 1]) {
      ellipse(ctx, x + side * r * .32, y + r * .08, r * .115, r * (blink ? .036 : .185), '#30223c');
      ellipse(ctx, x + side * r * .51, y + r * .32, r * .13, r * .072, color.dark + '68');
    }
    ctx.beginPath();
    ctx.arc(x, y + r * .15, r * .15, .25, Math.PI - .25);
    ctx.strokeStyle = '#30223c';
    ctx.lineWidth = Math.max(1, r * .055);
    ctx.stroke();
    ctx.restore();
  }

  effects(level, dt) {
    const { ctx } = this;
    for (const spark of this.particles) {
      spark.age += dt;
      if (spark.age >= spark.life) continue;
      const p = this.point(spark.tile, spark.size);
      ctx.globalAlpha = 1 - spark.age / spark.life;
      symbol(ctx, 'diamond', p.x + spark.vx * spark.age,
        p.y + spark.vy * spark.age + 90 * spark.age ** 2, spark.radius, spark.color);
    }
    this.particles = this.particles.filter(spark => spark.age < spark.life);
    ctx.font = '800 16px system-ui';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    for (const label of this.labels) {
      label.age += dt;
      if (label.age >= .95) continue;
      const p = this.point(label.tile, level.size);
      const x = Math.max(38, Math.min(this.width - 38, p.x));
      const y = p.y - 13 - (this.reducedMotion.matches ? 0 : label.age * 35);
      ctx.globalAlpha = Math.min(1, (1 - label.age / .95) * 2);
      ctx.strokeStyle = '#291f40';
      ctx.strokeText(label.text, x, y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, x, y);
    }
    this.labels = this.labels.filter(label => label.age < .95);
    ctx.globalAlpha = 1;
  }

  draw(game, dt) {
    const { ctx } = this;
    if (!this.width || !this.height || !this.board.width) return;
    if (!this.reducedMotion.matches) this.time += dt;
    this.shake = Math.max(0, this.shake - dt);
    if (this.flash) this.flash.remaining -= dt;
    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.backdrop();
    const demo = game.phase === 'ready';
    const level = demo ? DEMO_LEVEL : game.level;
    const routes = demo ? level.solution.map((route, i) => {
      const reveal = (this.time * 2.8 + 3.25 + i * 2) % (route.length + 5);
      return route.slice(0, Math.min(route.length, 2 + Math.floor(reveal)));
    }) : game.routes;
    const step = this.board.width / level.size;
    ctx.save();
    if (this.shake && !this.reducedMotion.matches) {
      ctx.translate(Math.sin(this.shake * 125) * this.shake * 17, Math.cos(this.shake * 105) * this.shake * 10);
    }
    this.tiles(level);
    routes.forEach((route, i) => {
      if (route && game.active?.pair !== i) this.route(route, level.size, COLORS[i], false);
    });
    if (game.active) this.route(game.active.path, level.size, COLORS[game.active.pair], true);
    level.pairs.forEach(({ start, goal }, i) => {
      const color = COLORS[i];
      const linked = routes[i]?.at(-1) === goal && game.active?.pair !== i;
      const portal = this.point(goal, level.size);
      const origin = this.point(start, level.size);
      this.portal(portal.x, portal.y, step, color, linked);
      this.lantern(origin.x, origin.y, step, color, i, !linked);
      if (game.active?.pair === i && game.active.path.length > 1) {
        const head = this.point(game.active.path.at(-1), level.size);
        ellipse(ctx, head.x, head.y, step * .11, step * .11, color.light);
      }
    });
    this.effects(level, dt);
    ctx.restore();
  }
}
