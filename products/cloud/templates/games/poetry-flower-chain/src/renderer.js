import { INK, RULES } from './config.js';

const serif = '"Songti SC", "STSong", SimSun, "Noto Serif CJK SC", serif';

function seeded(seed) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function shape(ctx, x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function circle(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function mountain(ctx, points, bottom, colors) {
  const top = Math.min(...points.map(([, y]) => y));
  const wash = ctx.createLinearGradient(0, top, 0, bottom);
  for (const [i, color] of colors.entries()) wash.addColorStop(i / (colors.length - 1), color);
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i], [nx, ny] = points[i + 1];
    ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
  }
  ctx.lineTo(...points.at(-1));
  ctx.lineTo(points.at(-1)[0], bottom);
  ctx.lineTo(points[0][0], bottom);
  ctx.closePath();
  ctx.fillStyle = wash;
  ctx.fill();
}

function blossom(ctx, x, y, size, color, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  for (let i = 0; i < 5; i++) {
    ctx.rotate(Math.PI * 2 / 5);
    ctx.beginPath();
    ctx.ellipse(0, -size * .53, size * .36, size * .52, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  circle(ctx, 0, 0, size * .19, '#e5b77a');
  ctx.restore();
}

export class InkRenderer {
  constructor(background, canvas, reducedMotion) {
    this.background = background;
    this.canvas = canvas;
    this.paper = background.getContext('2d');
    this.ctx = canvas.getContext('2d');
    this.tiles = [];
    this.effects = [];
    this.time = 0;
    this.impulse = 0;
    this.flash = null;
    this.reducedMotion = reducedMotion;
    this.image = new Image();
    this.image.onload = () => this.paintPaper();
    this.image.src = './assets/bg.jpg';
    const random = seeded(129);
    this.petals = Array.from({ length: 23 }, () => ({
      x: random(), y: random(), size: 2 + random() * 4, speed: .019 + random() * .048, angle: random() * 7,
    }));
  }

  resize(w, h) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.w === w && this.h === h && this.dpr === dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    for (const [canvas, ctx] of [[this.background, this.paper], [this.canvas, this.ctx]]) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    this.paintPaper();
  }

  paintPaper() {
    const { paper: ctx, w, h, image } = this;
    if (!w || !h) return;
    const silk = ctx.createLinearGradient(0, 0, w * .26, h);
    silk.addColorStop(0, '#dfdfc9');
    silk.addColorStop(.42, '#f4e7c6');
    silk.addColorStop(1, '#aabbb0');
    ctx.fillStyle = silk;
    ctx.fillRect(0, 0, w, h);
    if (image.naturalWidth) {
      const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const iw = image.naturalWidth * scale, ih = image.naturalHeight * scale;
      ctx.globalAlpha = .48;
      ctx.drawImage(image, (w - iw) / 2, (h - ih) / 2, iw, ih);
      ctx.globalAlpha = 1;
    }

    const mx = w * .57, my = h * .307, r = Math.min(w * .286, h * .19);
    const glow = ctx.createRadialGradient(mx, my, r * .75, mx, my, r * 1.75);
    glow.addColorStop(0, '#fff7d8bd');
    glow.addColorStop(1, '#fff7d800');
    circle(ctx, mx, my, r * 1.75, glow);
    const moon = ctx.createLinearGradient(mx - r, my - r, mx + r, my + r);
    moon.addColorStop(0, '#fff3c6');
    moon.addColorStop(.67, '#e7b981');
    moon.addColorStop(1, '#d49b6a');
    circle(ctx, mx, my, r, moon);
    ctx.lineWidth = .8;
    ctx.strokeStyle = '#9f714461';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(mx, my, r + 7, .89, 5.38);
    ctx.strokeStyle = '#a1774b54';
    ctx.stroke();

    const hills = [
      { line: [[-.02,.50],[.12,.413],[.19,.36],[.25,.398],[.31,.373],[.44,.49],[.55,.455],[.63,.49],[.73,.39],[.82,.36],[.92,.421],[1.05,.41]], bottom:.63, colors:['#718e8498','#b0c1a9aa','#d8ddc200'] },
      { line: [[-.02,.55],[.07,.47],[.13,.44],[.21,.487],[.28,.46],[.38,.532],[.49,.515],[.62,.566],[.74,.488],[.83,.454],[.91,.491],[1.03,.429]], bottom:.68, colors:['#527472de','#8aa397a8','#d8ddc200'] },
      { line: [[-.02,.54],[.055,.52],[.13,.553],[.2,.58],[.25,.583],[.31,.62],[.52,.68],[.72,.61],[.84,.565],[.94,.59],[1.03,.54]], bottom:.75, colors:['#355f5f','#658982bc','#d8ddc200'] },
    ];
    for (const hill of hills) mountain(ctx, hill.line.map(([x,y]) => [x*w,y*h]), h*hill.bottom, hill.colors);
    this.ripples(ctx, my + r);

    ctx.save();
    ctx.scale(w / 390, h / 844);
    this.branch(ctx);
    ctx.restore();

    const random = seeded(91);
    for (let i = 0; i < 4200; i++) {
      ctx.fillStyle = i % 3 ? '#4140390b' : '#fffdf239';
      ctx.fillRect(random() * w, random() * h, .4 + random() * 1.35, .45 + random() * 1.4);
    }
    ctx.strokeStyle = '#795b4035';
    ctx.strokeRect(10.5, 10.5, w - 21, h - 21);
  }

  ripples(ctx, horizon) {
    const { w, h } = this;
    const random = seeded(63);
    for (let i = 0; i < 35; i++) {
      const x = w * (.2 + random() * .62);
      const y = Math.max(horizon, h * .47) + random() * h * .19;
      const length = 5 + random() * w * .15;
      const light = ctx.createLinearGradient(x, 0, x + length, 0);
      light.addColorStop(0, '#fff6d100');
      light.addColorStop(.5, '#fff6d1bb');
      light.addColorStop(1, '#fff6d100');
      ctx.fillStyle = light;
      ctx.fillRect(x, y, length, .6 + random() * 1.2);
    }
    for (const [x, y, s] of [[.37,.35,10],[.43,.334,7],[.34,.379,6],[.49,.354,5]]) {
      ctx.strokeStyle = '#405b52';
      ctx.lineWidth = 1.12;
      ctx.beginPath();
      ctx.moveTo(x*w-s, y*h-s*.33);
      ctx.quadraticCurveTo(x*w-s*.36, y*h-s*.42, x*w, y*h);
      ctx.quadraticCurveTo(x*w+s*.52, y*h-s*.55, x*w+s, y*h-s*.45);
      ctx.stroke();
    }
  }

  branch(ctx) {
    ctx.fillStyle = '#4f4240';
    ctx.beginPath();
    ctx.moveTo(405,49);
    ctx.bezierCurveTo(352,69,343,109,303,125);
    ctx.bezierCurveTo(279,134,242,138,217,154);
    ctx.bezierCurveTo(256,143,283,146,306,134);
    ctx.bezierCurveTo(361,111,369,79,405,71);
    ctx.closePath();
    ctx.fill();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#67514a';
    for (const [x,y, ax,ay,bx,by, width] of [
      [385,69,344,66,312,82,3.5], [356,98,344,127,338,166,2.8],
      [325,116,300,107,279,95,3.4], [289,138,269,154,263,179,2],
      [370,85,365,59,350,49,2], [340,148,355,166,358,180,1.7],
      [245,145,222,128,202,127,1.8], [306,127,307,145,296,162,1.5],
    ]) {
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.quadraticCurveTo(ax,ay,bx,by);
      ctx.stroke();
    }
    const random = seeded(76);
    const colors = [INK.red, '#da967e', '#a84c47', '#ebbf9d', '#c56e61'];
    for (const [x,y] of [[312,82],[279,95],[350,49],[337,160],[356,179],[263,176],[296,160],[216,152],[203,127],[366,92],[297,129],[369,64]]) {
      for (let i = 0; i < 5; i++) blossom(ctx, x+(random()-.5)*25, y+(random()-.5)*21, 3+random()*6, colors[i], random()*6);
    }
  }

  layout(board, count) {
    const rows = Math.ceil(count / RULES.columns);
    const gap = Math.min(8, board.height / 20);
    const width = Math.max(0, (board.width - gap * (RULES.columns - 1)) / RULES.columns);
    const height = Math.max(0, Math.min(width * .95, (board.height - gap * (rows - 1)) / rows));
    this.tiles = Array.from({ length: count }, (_, i) => {
      const row = Math.floor(i / RULES.columns);
      const columns = Math.min(RULES.columns, count - row * RULES.columns);
      return {
        x: (board.width - (columns * width + (columns - 1) * gap)) / 2 + (i % RULES.columns) * (width + gap),
        y: (board.height - (rows * height + (rows - 1) * gap)) / 2 + row * (height + gap),
        w: width, h: height,
      };
    });
    this.board = board;
    return this.tiles;
  }

  event(event, game) {
    if (event.kind === 'load') {
      this.effects.length = 0;
      this.flash = null;
      this.impulse = 0;
    }
    const tile = this.tiles[event.index];
    if (!tile || !this.board) return;
    this.flash = { index: event.index, time: this.time, wrong: event.kind === 'wrong' };
    const x = this.board.x + tile.x + tile.w / 2;
    const y = this.board.y + tile.y + tile.h / 2;
    if (this.flash.wrong) this.impulse = this.reducedMotion ? 0 : .26;
    const color = this.flash.wrong ? '#f49e83' : '#ffe1a1';
    this.effects.push({ x, y: y - 17, vx: 0, vy: -38, age: 0, life: .8, color,
      text: this.flash.wrong ? `−${RULES.wrongSeconds} 秒` : `+${event.points}${game.combo > 1 ? ` · ${game.combo} 连击` : ''}` });
    if (this.reducedMotion) return;
    const count = event.kind === 'win' ? 33 : 10;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * (event.kind === 'win' ? 215 : 82);
      this.effects.push({ x, y, vx: Math.cos(angle)*speed, vy: Math.sin(angle)*speed-28,
        age: 0, life: .44 + Math.random() * .48, color, size: 1.6 + Math.random()*3.3 });
    }
  }

  draw(game, dt) {
    const { ctx, w, h } = this;
    if (!w || !h) return;
    this.time += dt;
    ctx.clearRect(0, 0, w, h);
    if (game.phase === 'title') this.drawPetals();
    if (game.phase !== 'title' && this.board && this.tiles.length === game.tiles.length) this.drawTiles(game, dt);
    this.drawEffects(dt);
  }

  drawPetals() {
    const { ctx, w, h } = this;
    const t = this.reducedMotion ? 0 : this.time;
    for (const petal of this.petals) {
      const x = w * ((petal.x + t * petal.speed * .85) % 1) + Math.sin(t + petal.angle) * 13;
      const y = h * (.1 + ((petal.y + t * petal.speed) % 1) * .55);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(petal.angle + t * .5);
      ctx.beginPath();
      ctx.ellipse(0, 0, petal.size * .9, petal.size * .43, 0, 0, Math.PI*2);
      ctx.fillStyle = petal.size > 4 ? '#a9574cba' : '#bd78679c';
      ctx.fill();
      ctx.restore();
    }
  }

  drawTiles(game, dt) {
    const { ctx } = this;
    this.impulse = Math.max(0, this.impulse - dt);
    ctx.save();
    ctx.translate(this.board.x + Math.sin(this.impulse * 115) * this.impulse * 20, this.board.y);
    for (const [index, rect] of this.tiles.entries()) {
      const { x, y, w, h } = rect;
      if (w < 1 || h < 1) continue;
      const tile = game.tiles[index];
      if (tile.used) {
        shape(ctx, x, y, w, h, 8, '#142b3099', '#7fa09546');
        continue;
      }
      const hinted = game.hintTime > 0 && tile.char === game.line[game.filled];
      const wrong = this.flash?.wrong && this.flash.index === index && this.time - this.flash.time < .24;
      const glaze = ctx.createLinearGradient(x, y, x + w*.2, y + h);
      glaze.addColorStop(0, wrong ? '#ffd3b8' : hinted ? '#fff2bd' : '#fff8df');
      glaze.addColorStop(.53, wrong ? '#e49680' : hinted ? '#edcc86' : '#f0e3c1');
      glaze.addColorStop(1, wrong ? '#bc6559' : hinted ? '#c79456' : '#c3b186');
      ctx.shadowColor = '#0c2225b8';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 3;
      shape(ctx, x, y, w, h, 8, glaze, hinted ? INK.gold : '#c6ae7d');
      ctx.shadowColor = 'transparent';
      if (w > 10 && h > 10) shape(ctx, x+3, y+3, w-6, h-7, 6, null, '#fff9e493');
      ctx.fillStyle = wrong ? '#632c28' : INK.night;
      ctx.font = `700 ${Math.min(32, h*.62, w*.54)}px ${serif}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(tile.char, x+w/2, y+h/2+1);
    }
    ctx.restore();
  }

  drawEffects(dt) {
    const { ctx } = this;
    this.effects = this.effects.filter(fx => {
      fx.age += dt;
      if (fx.age >= fx.life) return false;
      if (!this.reducedMotion) {
        fx.x += fx.vx * dt;
        fx.y += fx.vy * dt;
        if (!fx.text) fx.vy += dt * 115;
      }
      ctx.globalAlpha = Math.min(1, (1 - fx.age / fx.life) * 1.8);
      if (fx.text) {
        ctx.font = '800 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = INK.night;
        ctx.lineWidth = 4;
        const x = Math.min(this.w - 53, Math.max(53, fx.x));
        ctx.strokeText(fx.text, x, fx.y);
        ctx.fillStyle = fx.color;
        ctx.fillText(fx.text, x, fx.y);
      } else {
        circle(ctx, fx.x, fx.y, fx.size * (1 - fx.age / fx.life * .5), fx.color);
      }
      return true;
    });
    ctx.globalAlpha = 1;
  }
}
