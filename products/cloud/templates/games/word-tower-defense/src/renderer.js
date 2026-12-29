import { COLORS, ENEMIES, HEIGHT, TOWERS, WIDTH, pathPoint, towerRange } from './config.js';

const TAU = Math.PI * 2;
const between = (a, b) => a + Math.random() * (b - a);
const circle = (ctx, x, y, radius) => { ctx.beginPath(); ctx.arc(x, y, radius, 0, TAU); };
const ellipse = (ctx, x, y, rx, ry) => { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, TAU); };
const round = (ctx, x, y, width, height, radius) => { ctx.beginPath(); ctx.roundRect(x, y, width, height, radius); };
const stroke = (ctx, color, width = 1) => { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };
const fill = (ctx, color) => { ctx.fillStyle = color; ctx.fill(); };

function linear(ctx, x, y, endX, endY, ...colors) {
  const gradient = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function trail(ctx, points, offset = 0) {
  ctx.beginPath();
  ctx.moveTo(points[0][0] + offset, points[0][1]);
  for (const [x, y] of points.slice(1)) ctx.lineTo(x + offset, y);
}

function tile(ctx, y, color, highlight) {
  ctx.beginPath();
  ctx.moveTo(0, y - 18);
  ctx.lineTo(22, y - 4);
  ctx.quadraticCurveTo(25, y, 21, y + 3);
  ctx.lineTo(2, y + 16);
  ctx.quadraticCurveTo(0, y + 18, -3, y + 15);
  ctx.lineTo(-22, y + 3);
  ctx.quadraticCurveTo(-25, y, -22, y - 4);
  ctx.closePath();
  fill(ctx, color);
  stroke(ctx, highlight);
}

function glyph(ctx, text, x, y, size, color) {
  ctx.font = '800 ' + size + 'px ui-serif, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function gate(ctx, x, y, exit) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(exit ? 1 : .82, exit ? 1 : .82);
  ellipse(ctx, 0, 11, 40, 16);
  fill(ctx, '#17282067');
  for (const side of [-1, 1]) {
    round(ctx, side * 22 - 5, -25, 10, 36, 3);
    fill(ctx, linear(ctx, side * 22 - 5, 0, side * 22 + 5, 0, '#794133', '#d0875f', '#6d3c35'));
    round(ctx, side * 22 - 8, 6, 16, 8, 2);
    fill(ctx, '#314631');
  }
  round(ctx, -31, -18, 62, 7, 2);
  fill(ctx, '#b86f4e');
  ctx.beginPath();
  ctx.moveTo(-41, -36); ctx.quadraticCurveTo(-25, -29, 0, -33);
  ctx.quadraticCurveTo(25, -29, 41, -36); ctx.lineTo(34, -24);
  ctx.quadraticCurveTo(0, -18, -34, -24); ctx.closePath();
  fill(ctx, linear(ctx, 0, -36, 0, -22, '#78926c', '#273e33'));
  stroke(ctx, '#ccbe875e', 1.5);
  round(ctx, -9, -27, 18, 17, 2);
  fill(ctx, '#243830'); stroke(ctx, '#c8a36a');
  glyph(ctx, exit ? '守' : '影', 0, -18, 12, COLORS.gold);
  ctx.restore();
}

function foliage(ctx, x, y, scale, flip) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale * flip, scale);
  ellipse(ctx, 0, 3, 29, 7);
  fill(ctx, '#192a204a');
  for (let index = 0; index < 5; index++) {
    const angle = -.95 + .21 * index;
    ctx.save();
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(-3, 1);
    ctx.quadraticCurveTo(17, -22 - index * 2, 35 + index * 2, -9 - index * 5);
    ctx.quadraticCurveTo(21, -3, -3, 1);
    fill(ctx, index % 2 ? '#344f3f' : '#49604a');
    ctx.beginPath();
    ctx.moveTo(-1, 0); ctx.quadraticCurveTo(18, -10, 32 + index * 2, -8 - index * 5);
    stroke(ctx, '#8a9c6b70');
    ctx.restore();
  }
  ctx.restore();
}

function terrain(ctx, map, image) {
  ctx.fillStyle = linear(ctx, 0, 0, WIDTH, HEIGHT, '#83966b', '#536e51', '#a2a172');
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (image.naturalWidth) {
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    ctx.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
  }
  ctx.fillStyle = linear(ctx, 0, 0, 0, HEIGHT, '#203b34a6', '#55705391', '#596244bb', '#1e392bdc');
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const light = ctx.createRadialGradient(214, 370, 20, 214, 370, 410);
  light.addColorStop(0, '#ecdf9b35'); light.addColorStop(.62, '#4d615721'); light.addColorStop(1, '#152d26b0');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  round(ctx, 13, 13, WIDTH - 26, HEIGHT - 26, 18);
  stroke(ctx, '#e4d99b59');
  round(ctx, 19, 19, WIDTH - 38, HEIGHT - 38, 14);
  stroke(ctx, '#263b2985');
  for (const [x, y, scale, flip] of [[36, 147, .85, 1], [381, 169, .9, -1], [403, 286, 1.1, -1],
    [35, 398, .8, 1], [388, 496, .72, -1], [56, 552, .85, 1], [36, 609, .72, 1], [386, 600, 1, -1]]) {
    foliage(ctx, x, y, scale, flip);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  trail(ctx, map.points, 2.5);
  stroke(ctx, '#2337268c', 49);
  trail(ctx, map.points);
  stroke(ctx, '#46543a', 44);
  stroke(ctx, COLORS.parchment, 39);
  stroke(ctx, COLORS.path, 33);
  stroke(ctx, '#eed8a275', 26);
  for (let distance = 13; distance < map.length - 8; distance += 8) {
    const { x, y } = pathPoint(map, distance);
    ellipse(ctx, x + Math.sin(distance * .79) * 12, y + Math.cos(distance * .37) * 9, 1.7 + distance % 2, 1.15);
    fill(ctx, distance % 3 ? '#8d734d53' : '#fff0c583');
  }
  for (let distance = 85; distance < map.length - 30; distance += 146) {
    const { x, y } = pathPoint(map, distance);
    const next = pathPoint(map, distance + 5);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(next.y - y, next.x - x));
    ctx.beginPath(); ctx.moveTo(-3, -5); ctx.lineTo(2, 0); ctx.lineTo(-3, 5);
    stroke(ctx, '#68583c6e', 1.5);
    ctx.restore();
  }
  gate(ctx, ...map.points[0], false);
  gate(ctx, ...map.points.at(-1), true);
}

function drawTower(ctx, tower, time) {
  const spec = TOWERS[tower.type];
  const raised = -12 - (tower.rank - 1) * 2;
  tile(ctx, 2, '#1d3028', '#172620');
  tile(ctx, -3, linear(ctx, 0, -22, 0, 14, '#e0d09c', spec.ink), '#d3c598ba');
  ellipse(ctx, 0, -1, 14, 7);
  fill(ctx, '#182e286e');
  ctx.save();
  ctx.translate(0, raised + Math.sin(time * 3 + tower.x) * 1.15);
  ctx.rotate(-.08);
  ctx.shadowColor = '#10221dd9';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 5;
  round(ctx, -15, -15, 30, 32, 7);
  fill(ctx, linear(ctx, -13, -15, 13, 17, spec.color, spec.color, spec.ink));
  ctx.shadowColor = 'transparent';
  stroke(ctx, '#fdf4c7', 1);
  round(ctx, -12, -12, 24, 25, 5);
  stroke(ctx, '#29453770');
  round(ctx, -10, -12, 20, 3, 1.5);
  fill(ctx, '#fff9df8a');
  glyph(ctx, spec.glyph, 0, 1, 23, '#19382e');
  ctx.restore();
  for (let index = 0; index < tower.rank; index++) {
    circle(ctx, (index - (tower.rank - 1) / 2) * 7, 9, 2.1);
    fill(ctx, COLORS.gold);
  }
}

function pad(ctx, x, y, tower, selected, time) {
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 1, 7, 25, 12);
  fill(ctx, '#1828217c');
  if (selected) {
    ellipse(ctx, 0, 2, 28 + Math.sin(time * 6) * 2, 19);
    stroke(ctx, COLORS.gold, 1.6);
  }
  if (tower) drawTower(ctx, tower, time);
  else {
    tile(ctx, 5, '#3b4b38', '#2c4438');
    tile(ctx, 0, linear(ctx, 0, -18, 0, 18, '#899677', '#536d58'), '#c5cb94');
    ctx.beginPath();
    ctx.moveTo(-6, -1); ctx.lineTo(6, -1); ctx.moveTo(0, -7); ctx.lineTo(0, 5);
    stroke(ctx, selected ? '#fff0b5' : '#e2e9c1', 2);
  }
  ctx.restore();
}

function enemySprite(ctx, enemy, time, index) {
  const { x, y, kind, hp, maxHp, flash, slow } = enemy;
  const bounce = Math.sin(time * 10 + index * 1.7) * 2;
  const r = kind.size;
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 0, 6, r + 2, r * .47);
  fill(ctx, '#17232276');
  ctx.translate(0, bounce - 7);
  for (let part = 0; part < 3; part++) {
    circle(ctx, Math.sin(time * 7 + part) * (4 + part * 3), r * (.75 + part * .31), r * (.66 - part * .13));
    fill(ctx, ['#26322fb5', '#26322f78', '#26322f48'][part]);
  }
  circle(ctx, 0, 0, r);
  fill(ctx, linear(ctx, -r * .6, -r, r * .7, r, flash > 0 ? '#e4dccf' : '#52605a', '#202830', '#131c25'));
  stroke(ctx, slow > 0 ? TOWERS.frost.color : kind.color, slow > 0 ? 2 : 1);
  ctx.beginPath();
  ctx.arc(0, 0, r - 3, Math.PI * 1.15, Math.PI * 1.65);
  stroke(ctx, '#f6ecec8f', 1.7);
  glyph(ctx, kind.glyph, 0, 1, r * 1.28, flash > 0 ? '#fff9e5' : kind.color);
  if (hp < maxHp) {
    round(ctx, -r, -r - 7, r * 2, 3.8, 2);
    fill(ctx, '#24232bed');
    round(ctx, -r, -r - 7, Math.max(1, 2 * r * hp / maxHp), 3.8, 2);
    fill(ctx, kind.color);
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = WIDTH * 2;
    this.backdrop.height = HEIGHT * 2;
    this.backdropContext = this.backdrop.getContext('2d');
    this.backdropContext.scale(2, 2);
    this.background = new Image();
    this.background.onload = () => { this.cachedMap = null; };
    this.background.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.reset();
  }

  reset() {
    this.sparks = [];
    this.labels = [];
    this.shots = [];
    this.shake = 0;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const pixelRatio = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(bounds.width * pixelRatio));
    this.canvas.height = Math.max(1, Math.round(bounds.height * pixelRatio));
    this.ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
  }

  react(events) {
    for (const event of events) {
      const { type, x, y, color = COLORS.warning, text, combo, large } = event;
      if (type === 'wave' || type === 'clear') {
        this.labels.push({ x: WIDTH / 2, y: 152, text, color: COLORS.ivory, life: 1.45, banner: true });
        continue;
      }
      if (!Number.isFinite(x)) continue;
      if (Object.hasOwn(TOWERS, type)) this.shots.push({ ...event, life: .21 });
      const count = this.reduced ? 3 : type === 'upgrade' || large ? 21 : type === 'kill' || type === 'leak' ? 12 : 6;
      for (let index = 0; index < count; index++) {
        this.sparks.push({ x, y, vx: between(-75, 75), vy: between(-110, 8), life: between(.22, .62), color, r: between(1.3, 3.9) });
      }
      if (text) this.labels.push({ x: x + between(-11, 11), y: y - 12, text, color: type === 'kill' ? COLORS.gold : color, life: .8 });
      if (combo >= 3 && combo % 3 === 0) this.labels.push({ x, y: y - 29, text: combo + '× COMBO', color: COLORS.ivory, life: 1.05, banner: true });
      if (!this.reduced && (type === 'leak' || large || type === 'upgrade')) this.shake = large ? .24 : .14;
    }
  }

  draw(game, dt) {
    const isTitle = game.phase === 'ready';
    const motionDt = game.phase === 'paused' ? 0 : dt;
    if (!this.reduced) this.time += motionDt;
    const t = this.time;
    const { ctx } = this;
    if (this.cachedMap !== game.map) {
      terrain(this.backdropContext, game.map, this.background);
      this.cachedMap = game.map;
    }
    this.shake = Math.max(0, this.shake - motionDt);
    const offset = this.shake * 20;
    ctx.drawImage(this.backdrop, 0, 0, WIDTH, HEIGHT);
    ctx.save();
    if (offset) ctx.translate(Math.sin(t * 127) * offset, Math.cos(t * 151) * offset * .65);

    const selected = game.map.pads[game.selected];
    if (selected && !isTitle) {
      const tower = game.towers[game.selected];
      const range = tower ? towerRange(tower.type, tower.rank) : TOWERS.thorn.range;
      circle(ctx, ...selected, range);
      fill(ctx, '#dbe7ac22');
      ctx.setLineDash([4, 5]);
      stroke(ctx, '#fff2b7b4', 1.45);
      ctx.setLineDash([]);
    }
    game.map.pads.forEach(([x, y], index) => {
      let tower = game.towers[index];
      if (isTitle && [1, 2, 6, 9, 12].includes(index)) {
        const type = ['ember', 'thorn', 'frost'][index % 3];
        tower = { x, y, type, rank: 1 + index % 3 };
      }
      pad(ctx, x, y, tower, game.selected === index, t);
    });
    if (isTitle) {
      for (let index = 0; index < 8; index++) {
        const kind = ENEMIES[index % 3 === 0 ? 'w' : 's'];
        const distance = (t * 49 + index * 163) % game.map.length;
        enemySprite(ctx, { ...pathPoint(game.map, distance), kind, hp: 1, maxHp: 1 }, t, index);
      }
    } else {
      game.enemies.forEach((enemy, index) => enemySprite(ctx, enemy, t, index));
    }
    if (!this.reduced) {
      for (let index = 0; index < 23; index++) {
        const x = (index * 83 + Math.sin(t * .46 + index) * 20 + WIDTH) % WIDTH;
        const y = (index * 73 - t * (7 + index % 6) % HEIGHT + HEIGHT) % HEIGHT;
        circle(ctx, x, y, 1 + index % 3 * .44);
        ctx.globalAlpha = .2 + (Math.sin(t * 2 + index) + 1) * .17;
        fill(ctx, '#fff0ba');
      }
      ctx.globalAlpha = 1;
    }
    this.effects(motionDt);
    ctx.restore();
  }

  effects(dt) {
    const { ctx } = this;
    ctx.save();
    ctx.lineCap = 'round';
    this.shots = this.shots.filter(shot => {
      shot.life -= dt;
      if (shot.life <= 0) return false;
      ctx.globalAlpha = shot.life / .21;
      ctx.beginPath();
      ctx.moveTo(shot.fromX, shot.fromY);
      ctx.quadraticCurveTo((shot.fromX + shot.x) / 2, (shot.fromY + shot.y) / 2 - 16, shot.x, shot.y - 6);
      stroke(ctx, shot.color, shot.type === 'thorn' ? 3 : 5);
      stroke(ctx, COLORS.ivory, 1.15);
      if (shot.type !== 'thorn') {
        circle(ctx, shot.x, shot.y - 6, 5 + (1 - shot.life / .21) * (shot.type === 'ember' ? 37 : 15));
        stroke(ctx, shot.color, 2);
      }
      return true;
    });
    this.sparks = this.sparks.filter(spark => {
      spark.life -= dt;
      if (spark.life <= 0) return false;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy += 170 * dt;
      ctx.globalAlpha = Math.min(1, spark.life * 3);
      circle(ctx, spark.x, spark.y, spark.r);
      fill(ctx, spark.color);
      return true;
    });
    this.labels = this.labels.filter(label => {
      label.life -= dt;
      if (label.life <= 0) return false;
      label.y -= this.reduced ? 0 : dt * (label.banner ? 8 : 29);
      const size = label.banner ? 13 : 16;
      ctx.font = '800 ' + size + 'px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.globalAlpha = Math.min(1, label.life * 4);
      if (label.banner) {
        const width = ctx.measureText(label.text).width + 22;
        round(ctx, label.x - width / 2, label.y - 11, width, 22, 8);
        fill(ctx, '#1c3027ec');
        stroke(ctx, '#efd08877');
      } else {
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#253328';
        ctx.strokeText(label.text, label.x, label.y);
      }
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x, label.y);
      return true;
    });
    ctx.restore();
  }
}
