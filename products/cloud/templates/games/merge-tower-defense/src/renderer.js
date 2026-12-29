import { ELEMENTS, ENEMIES, WORLD } from './config.js';
import { canMerge } from './game.js';

const TAU = Math.PI * 2;
const random = seed => {
  const value = Math.sin(seed * 127.1 + 4.7) * 43758.5453;
  return value - Math.floor(value);
};
const font = 'system-ui, sans-serif';

function ellipse(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function shape(ctx, points, fill, stroke, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function gradient(ctx, y, end, ...colors) {
  const fill = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function line(ctx, points, color, width) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke();
}

function shard(ctx, x, y, size, light, mid, dark) {
  shape(ctx, [[x, y - size], [x + size * .6, y - size * .23], [x + size * .35, y + size * .62],
    [x, y + size], [x - size * .57, y + size * .27], [x - size * .64, y - size * .25]], mid);
  shape(ctx, [[x, y - size], [x + size * .6, y - size * .23], [x, y + size], [x + size * .05, y - size * .18]], dark);
  shape(ctx, [[x, y - size], [x + size * .05, y - size * .18], [x - size * .57, y + size * .27], [x - size * .64, y - size * .25]], light);
}

function tree(ctx, x, y, size, palette, seed) {
  const depth = size * .7;
  ellipse(ctx, x + 2, y + 1, size * .91, size * .31, '#183b3844');
  line(ctx, [[x, y], [x + 1, y - size]], '#565a48', size * .28);
  const leaves = gradient(ctx, y - size * 2, y, palette.top, palette.grass, palette.edge);
  ellipse(ctx, x - size * .33, y - depth, size * .72, size * .62, leaves);
  ellipse(ctx, x + size * .44, y - depth * 1.15, size * .72, size * .65, leaves);
  ellipse(ctx, x, y - size * 1.37, size * .75, size * .76, leaves);
  ellipse(ctx, x - size * .23, y - size * 1.66, size * .39, size * .15, '#fffad44d', -.45);
  if (seed % 3 === 0) ellipse(ctx, x + 1, y - size, 2, 2, palette.flora);
}

function terrain(ctx, stage, route) {
  const p = stage.palette;
  const outline = [[16, 184], [68, 164], [125, 171], [190, 160], [265, 170], [322, 164],
    [372, 184], [384, 230], [378, 296], [385, 367], [378, 466], [383, 513], [366, 567],
    [335, 582], [276, 598], [199, 608], [134, 603], [64, 583], [22, 561], [8, 513],
    [13, 442], [5, 381], [12, 301], [7, 244]];
  ellipse(ctx, 196, 608, 173, 37, '#19464d23');
  shape(ctx, [...outline.slice(11, 19), [62, 605], [109, 619], [148, 626], [199, 658],
    [239, 639], [283, 631], [331, 606], [366, 567]], gradient(ctx, 555, 652, p.edge, '#273f4f'));
  shape(ctx, [[65, 583], [134, 603], [148, 626], [109, 619]], '#96a27f8c');
  shape(ctx, [[134, 603], [199, 608], [199, 658], [148, 626]], '#1a395440');
  shape(ctx, [[276, 598], [335, 582], [283, 631], [239, 639]], '#bbba8c55');
  shape(ctx, [[199, 608], [276, 598], [239, 639], [199, 658]], '#d1ccb82b');
  shape(ctx, outline, gradient(ctx, 170, 595, p.top, p.grass, p.edge), p.edge, 2);
  line(ctx, outline.slice(0, 11), '#ffffff54', 2);

  for (let i = 0; i < 350; i++) {
    const x = 22 + random(i + 6) * 347, y = 186 + random(i * 3 + 60) * 390;
    if (y > 540 && Math.abs(x - 194) > 294 - y * .30) continue;
    const size = random(i + 491) * 3;
    ellipse(ctx, x, y, size + 1, size * .42 + .3, i % 4 ? '#f9ffd531' : '#294f4934', -.3);
    if (i % 15 === 0) {
      line(ctx, [[x - 3, y + 3], [x, y - 1], [x + 2, y + 2]], p.edge, 1.3);
      ellipse(ctx, x, y - 2, 1.8, 1.3, p.flora);
    }
  }

  line(ctx, route.samples.map(([x, y]) => [x, y + 4]), p.edge, 40);
  line(ctx, route.samples, p.glow, 37);
  line(ctx, route.samples, p.path, 32);
  line(ctx, route.samples, '#fff1c437', 23);
  let mark = 26;
  for (const segment of route.segments) {
    while (mark < segment.start + segment.size) {
      const t = (mark - segment.start) / segment.size;
      const x = segment.startX + segment.dx * t, y = segment.startY + segment.dy * t;
      if (Math.floor(mark / 26) % 3 !== 0) {
        ellipse(ctx, x + 6 * Math.sin(mark), y + 4 * Math.cos(mark), 3, 1, '#96654535', -.15);
      } else {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.atan2(segment.dy, segment.dx));
        line(ctx, [[-3,-3], [1,0], [-3,3]], '#fff9d8a0', 1.5);
        ctx.restore();
      }
      mark += 26;
    }
  }

  for (let i = 0; i < 19; i++) {
    const x = i < 7 ? 71 + i * 41 : i % 2 ? 23 + random(i) * 8 : 360 + random(i) * 9;
    const y = i < 7 ? 195 + 4 * Math.sin(i) : 240 + (i - 7) * 29;
    if (route.samples.some(([px, py]) => Math.hypot(px - x, py - y) < 27)) continue;
    tree(ctx, x, y, 7 + random(i + 12) * 6, p, i);
  }
  for (const [x, y] of [[74, 567], [52, 544], [313, 568], [343, 557], [153, 590], [242, 590]]) {
    if (Math.abs(x - stage.route.at(-1)[0]) > 33) tree(ctx, x, y, 9 + random(x) * 4, p, x);
  }
  for (const [x, y] of stage.pads) {
    ellipse(ctx, x, y + 6, 27, 16, '#23444136');
    ellipse(ctx, x, y + 2, 25, 15, p.edge);
    ellipse(ctx, x, y, 25, 14, p.top);
    ellipse(ctx, x, y, 21, 11, '#244e4d3b');
    line(ctx, [[x - 5, y], [x + 5, y]], '#fbffdb9e', 1.4);
    line(ctx, [[x, y - 4], [x, y + 4]], '#fbffdb9e', 1.4);
  }
}

function drawPortal(ctx, x, y, time) {
  ellipse(ctx, x, y + 4, 28, 10, '#24455150');
  ctx.save();
  ctx.translate(x, y - 4);
  ctx.beginPath();
  ctx.ellipse(0, 0, 17, 20, 0, Math.PI, TAU);
  ctx.lineTo(17, 6);
  ctx.strokeStyle = '#52636f';
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.strokeStyle = '#a9afb9';
  ctx.lineWidth = 5;
  ctx.stroke();
  const glow = ctx.createRadialGradient(0, -4, 2, 0, -4, 23);
  glow.addColorStop(0, '#eaabfe');
  glow.addColorStop(.45, '#8143be');
  glow.addColorStop(1, '#432e5c00');
  ellipse(ctx, 0, -3, 18, 21, glow);
  shard(ctx, 0, -9 + 2 * Math.sin(time * 3), 9, '#ffd2fa', '#bb74ef', '#7949b7');
  ctx.restore();
}

function drawCore(ctx, x, y, time, core) {
  ellipse(ctx, x, y + 7, 28, 13, '#143b4955');
  ellipse(ctx, x, y + 3, 25, 12, '#365a67');
  ellipse(ctx, x, y, 25, 10, '#b9ddcc');
  ellipse(ctx, x, y + 1, 18, 7, '#428c8d');
  const glow = ctx.createRadialGradient(x, y - 14, 3, x, y - 14, 35);
  glow.addColorStop(0, core > 2 ? '#b6ffe6c9' : '#ff9775c9');
  glow.addColorStop(1, '#a8ffde00');
  ellipse(ctx, x, y - 14, 35, 28, glow);
  const bob = Math.sin(time * 2.6) * 3;
  shard(ctx, x, y - 19 + bob, 19, '#d8fff2', '#6de4ce', '#298894');
  shard(ctx, x - 14, y - 7 - bob * .5, 7, '#e5fff2', '#8ce4c7', '#419eb3');
  shard(ctx, x + 15, y - 6 - bob * .5, 8, '#e5fff2', '#8ce4c7', '#419eb3');
}

function drawTower(ctx, x, y, tower, time, label = true) {
  const p = ELEMENTS[tower.type];
  const height = 17 + tower.tier * 2;
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 3, 7, 24, 10, '#17363055');
  ellipse(ctx, 0, 2, 22, 11, '#28434d');
  ellipse(ctx, 0, -2, 22, 10, gradient(ctx, -13, 8, '#e6efdf', '#7d9b98', '#36515f'));
  ellipse(ctx, 0, -4, 17, 7, p.ink);
  shape(ctx, [[-17,-4],[-14,-height],[14,-height],[17,-4],[10,3],[-10,3]],
    gradient(ctx, -height, 4, p.dark, '#416274', '#233b51'));
  line(ctx, [[-13, -height + 2], [-14,-7], [-8,-2]], '#fffeea70', 2);
  line(ctx, [[-10,-4], [9,-4]], p.ink, 2);
  ellipse(ctx, 0, -height + 2, 17, 9, '#294653');
  ellipse(ctx, 0, -height, 16, 9, gradient(ctx, -height - 9, -height + 8, p.light, p.ink, p.dark));

  if (tower.type === 'frost') {
    const bob = Math.sin(time * 4 + x) * 1.4;
    shard(ctx, -11, -height - 1, 8, '#e7ffff', '#64cadf', '#397f9d');
    shard(ctx, 12, -height, 7, '#e7ffff', '#64cadf', '#397f9d');
    shard(ctx, 0, -height - 7 + bob, 14 + tower.tier, p.light, p.ink, p.dark);
    ellipse(ctx, -3, -height - 13 + bob, 2, 4, '#ffffffb3', .25);
  } else {
    ctx.save();
    ctx.translate(0, -height);
    ctx.rotate(tower.angle);
    const length = 18 + tower.tier;
    if (tower.type === 'laser') {
      shape(ctx, [[-12,-8],[5,-9],[length,-4],[length,4],[5,9],[-12,8]], p.dark);
      line(ctx, [[-7,-5],[6,-5],[length,-2]], p.light, 3);
      line(ctx, [[2,0],[length,0]], p.ink, 3);
      ellipse(ctx, length, 0, 3, 4, '#fff3ff');
    } else {
      shape(ctx, [[-11,-8],[length,-9],[length,9],[-11,8]], '#745046');
      shape(ctx, [[-11,-7],[length,-7],[length,1],[-11,3]], p.ink);
      line(ctx, [[-8,-5],[length - 3,-5]], p.light, 2);
      ellipse(ctx, length, 0, 4, 9, '#855143');
      ellipse(ctx, length + 1, 0, 2, 6, '#3c2d3b');
    }
    ctx.restore();
  }
  if (label) {
    ellipse(ctx, 15, 5, 9, 9, p.light);
    ellipse(ctx, 15, 5, 7.3, 7.3, p.dark);
    ctx.font = '800 10px ' + font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.fillText(tower.tier, 15, 5);
  }
  ctx.restore();
}

function drawEnemy(ctx, enemy, time) {
  const p = ENEMIES[enemy.type], r = p.size;
  ctx.save();
  ctx.translate(enemy.x, enemy.y);
  ellipse(ctx, 2, 3, r * 1.18, r * .63, '#533e5260');
  ctx.scale(1, .84);
  ctx.rotate(enemy.angle);
  for (const side of [-1, 1]) {
    for (let leg = 0; leg < 3; leg++) {
      const x = r * (leg * .52 - .66), walk = Math.sin(time * 16 + leg * 2) * 3;
      line(ctx, [[x, side * 4], [x - 4, side * r], [x - 7 + walk, side * r * 1.25]], '#553950', r * .22);
    }
  }
  ellipse(ctx, 0, 0, r * 1.12, r * .82, '#523b58');
  ellipse(ctx, -r * .25, 0, r * .8, r * .73, enemy.flash ? '#fff1ec' : p.shell);
  ellipse(ctx, -r * .43, -r * .21, r * .44, r * .18, '#ffffff5c', .22);
  line(ctx, [[-r * .96, 0], [r * .21, 0]], '#563d5a92', 1);
  ellipse(ctx, r * .58, 0, r * .51, r * .53, enemy.slow ? '#779ead' : '#664651');
  ellipse(ctx, r * .78, -r * .24, 2, 1.7, p.eye);
  ellipse(ctx, r * .78, r * .24, 2, 1.7, p.eye);
  if (enemy.type === 'boss' || enemy.type === 'armor') {
    shape(ctx, [[r*.20,-r*.64],[r*.69,-r*.86],[r*.91,-r*.7],[r*.57,-r*.4]], p.eye);
    shape(ctx, [[r*.20,r*.64],[r*.69,r*.86],[r*.91,r*.7],[r*.57,r*.4]], p.eye);
  }
  ctx.restore();
  if (enemy.hp < enemy.maxHp || enemy.type === 'boss') {
    const width = r * 2.3, y = enemy.y - r - 6;
    line(ctx, [[enemy.x - width / 2, y], [enemy.x + width / 2, y]], '#3c3248', 4);
    line(ctx, [[enemy.x - width / 2, y], [enemy.x + width * (enemy.hp / enemy.maxHp - .5), y]],
      enemy.slow ? '#a4fbff' : '#ffac84', 2.5);
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.board = document.createElement('canvas');
    this.board.width = WORLD.width * 2;
    this.board.height = WORLD.height * 2;
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.effects = [];
    this.shake = 0;
    this.time = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.width = this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.height = this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.scale = Math.min(this.width / WORLD.width, this.height / WORLD.height);
    this.x = (this.width - WORLD.width * this.scale) / 2;
    this.y = (this.height - WORLD.height * this.scale) / 2;
  }

  point(event) {
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * this.width / bounds.width - this.x) / this.scale,
      y: ((event.clientY - bounds.top) * this.height / bounds.height - this.y) / this.scale,
    };
  }

  reset() {
    this.effects.length = 0;
    this.shake = 0;
  }

  receive(events) {
    for (const event of events) {
      const { kind, x, y, type } = event;
      if (kind === 'wave') continue;
      const ink = ELEMENTS[type]?.ink ?? ENEMIES[type]?.eye ?? '#ff9b72';
      const ttl = kind === 'shot' ? .22 : .62;
      this.effects.push({ ...event, ink, ttl, life: ttl });
      if (kind === 'shot' && type !== 'cannon') continue;
      const strength = kind === 'merge' ? 12 : kind === 'kill' ? 7 : 5;
      for (let i = 0; i < strength; i++) {
        const angle = Math.random() * TAU, speed = 22 + Math.random() * 115;
        this.effects.push({ kind: 'spark', x: event.tx ?? x, y: event.ty ?? y, ink, ttl, life: ttl,
          vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 26, size: 1.5 + Math.random() * 2.5 });
      }
      if (kind === 'merge' || kind === 'leak') this.shake = kind === 'merge' ? 4 : 6;
    }
    if (this.effects.length > 260) this.effects.splice(0, this.effects.length - 260);
  }

  drawBackground() {
    const c = this.ctx, w = this.width, h = this.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    const img = this.background;
    if (img.naturalWidth) {
      const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
      const iw = img.naturalWidth * scale, ih = img.naturalHeight * scale;
      c.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
    } else {
      c.fillStyle = gradient(c, 0, h, '#f9eac9', '#91d9ed', '#b8ebdd', '#74965a');
      c.fillRect(0, 0, w, h);
    }
    c.fillStyle = gradient(c, 0, h, '#f3f6df2e', '#d8ffff12', '#153f435d');
    c.fillRect(0, 0, w, h);
  }

  drawEffects(dt) {
    const c = this.ctx;
    this.effects = this.effects.filter(effect => (effect.life -= dt) > 0);
    for (const effect of this.effects) {
      const { x, y, tx, ty, kind, ink, type, life, ttl } = effect;
      const alpha = life / ttl;
      c.globalAlpha = alpha;
      if (kind === 'shot') {
        if (type === 'laser') {
          line(c, [[x,y],[tx,ty]], '#ae5aff66', 12);
          line(c, [[x,y],[tx,ty]], '#cf89ff', 5);
          line(c, [[x,y],[tx,ty]], '#fff4ff', 1.7);
        } else if (type === 'frost') {
          for (let i = 1; i < 6; i++) {
            const t = Math.min(1, i / 6 + (1 - alpha) * .3);
            shard(c, x + (tx - x) * t, y + (ty - y) * t, 3 + i * .4, '#f1ffff', ink, '#489caf');
          }
        } else {
          line(c, [[x,y],[tx,ty]], '#ffe8ad93', 3);
          ellipse(c, tx, ty, 9 + (1 - alpha) * 22, 6 + (1 - alpha) * 16, '#ffbd6ca1');
          ellipse(c, tx, ty, 7 * alpha + 2, 5 * alpha + 1, '#fff5cf');
        }
      } else if (kind === 'spark') {
        const age = ttl - life;
        ellipse(c, x + effect.vx * age, y + effect.vy * age + 90 * age ** 2, effect.size, effect.size * .66, ink);
      } else if (kind === 'kill' || kind === 'merge' || kind === 'leak') {
        const text = kind === 'merge' ? 'TIER ' + effect.tier : kind === 'leak' ? 'BREACH' :
          effect.combo >= 3 ? '+' + effect.reward + '  /  ×' + effect.combo : '+' + effect.reward;
        c.font = '900 ' + (kind === 'merge' ? 16 : 12) + 'px ' + font;
        c.textAlign = 'center';
        c.lineWidth = 3;
        c.strokeStyle = '#234052';
        c.fillStyle = kind === 'merge' ? '#fff6b4' : ink;
        c.strokeText(text, x, y - 15 - (1 - alpha) * 28);
        c.fillText(text, x, y - 15 - (1 - alpha) * 28);
      } else {
        c.beginPath();
        c.ellipse(x, y, 11 + 23 * (1 - alpha), 6 + 13 * (1 - alpha), 0, 0, TAU);
        c.strokeStyle = ink;
        c.lineWidth = 2;
        c.stroke();
      }
      c.globalAlpha = 1;
    }
  }

  render(game, dt, drag, selected, cursor) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 16);
    const c = this.ctx, time = this.time;
    const title = game.phase === 'title';
    const shake = this.reduced ? 0 : this.shake;
    this.drawBackground();
    c.setTransform(this.scale, 0, 0, this.scale, this.x, this.y);
    if (title) {
      const extra = Math.min(1, this.y / this.scale / 62);
      c.translate(21, 124 - 36 * extra);
      c.scale(.89, .653 + .107 * extra);
    } else {
      c.translate(Math.sin(time * 143) * shake, Math.cos(time * 123) * shake * .53);
    }
    if (this.cached !== game.stage) {
      this.cached = game.stage;
      const ctx = this.board.getContext('2d');
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      ctx.clearRect(0, 0, WORLD.width, WORLD.height);
      terrain(ctx, game.stage, game.route);
    }
    c.drawImage(this.board, 0, 0, WORLD.width, WORLD.height);
    drawPortal(c, ...game.stage.route[0], time);
    drawCore(c, ...game.stage.route.at(-1), time, game.core);

    const source = drag?.from ?? selected;
    const activeTower = game.towers[source];
    const towers = title ? ['laser', 'frost', 'cannon', null, 'cannon', null, 'frost', null, 'laser']
      .map((type, i) => type && ({ type, tier: i < 3 ? 2 : 1, angle: -.7 + i * .6 })) : game.towers;
    const objects = game.enemies.map(enemy => ({ y: enemy.y, draw: () => drawEnemy(c, enemy, time) }));
    if (title) {
      for (let i = 0; i < 6; i++) {
        const distance = (time * 44 + i * 54 + 150) % game.route.length;
        const part = game.route.segments.find(segment => distance <= segment.start + segment.size);
        const t = (distance - part.start) / part.size;
        const enemy = { x: part.startX + part.dx * t, y: part.startY + part.dy * t, angle: Math.atan2(part.dy, part.dx),
          type: i % 3 ? 'scout' : 'runner', hp: 1, maxHp: 1 };
        objects.push({ y: enemy.y, draw: () => drawEnemy(c, enemy, time) });
      }
    }
    game.stage.pads.forEach(([x, y], index) => {
      const tower = towers[index];
      if (activeTower) {
        const compatible = tower === null || canMerge(activeTower, tower);
        if (index === source || compatible) {
          ellipse(c, x, y, 27, 14, index === source ? '#ffe18d8a' : '#c2ffe06d');
          if (drag?.over === index) ellipse(c, x, y, 21, 11, '#f1fff2ae');
        }
      }
      if (cursor === index && game.phase === 'playing') {
        c.beginPath();
        c.ellipse(x, y, 27, 15, 0, 0, TAU);
        c.strokeStyle = '#fff6b2';
        c.lineWidth = 2;
        c.stroke();
      }
      if (tower) objects.push({ y, draw: () => {
        c.globalAlpha = drag?.moved && drag.from === index ? .38 : 1;
        drawTower(c, x, y, tower, time, !title);
        c.globalAlpha = 1;
      } });
    });
    objects.sort((a, b) => a.y - b.y).forEach(object => object.draw());
    if (drag?.moved && activeTower) {
      const [x, y] = game.stage.pads[source];
      drawTower(c, x + drag.x - drag.startX, y + drag.y - drag.startY, activeTower, time);
    }
    this.drawEffects(game.phase === 'paused' ? 0 : dt);

    for (let i = 0; i < 19; i++) {
      const x = (random(i * 17) * 429 + Math.sin(time * .5 + i) * 10) % 390;
      const y = 184 + (random(i + 28) * 480 + time * (i % 4 + 3)) % 480;
      c.globalAlpha = .28 + .24 * Math.sin(time * 1.8 + i);
      ellipse(c, x, y, 1.3 + random(i) * 1.4, 1.4, i % 3 ? '#fffbc4' : '#d5fff6');
    }
    c.globalAlpha = 1;
  }
}
