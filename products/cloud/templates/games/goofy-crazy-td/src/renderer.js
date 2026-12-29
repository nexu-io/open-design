import { ENEMIES, HEIGHT, TOWERS, WIDTH } from './config.js';
import { routePoint, towerRange } from './game.js';

const TAU = Math.PI * 2;
const INK = '#23304d';
const CREAM = '#fff4d6';

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function round(ctx, x, y, w, h, radius, fill, stroke, lineWidth = 2) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function gradient(ctx, y, bottom, a, b) {
  const fill = ctx.createLinearGradient(0, y, 0, bottom);
  fill.addColorStop(0, a);
  fill.addColorStop(1, b);
  return fill;
}

function line(ctx, points, width, color) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function label(ctx, text, x, y, size, fill = CREAM) {
  ctx.font = '900 ' + size + 'px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = size > 17 ? 5 : 3;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

function rng(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function candyTree(ctx, x, y, scale, hue) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ellipse(ctx, 2, 6, 20, 7, '#16263d48');
  round(ctx, -3, -19, 6, 24, 3, '#ffc194', '#503653');
  const shades = [['#ffd5bc', '#fa798a'], ['#a4fff0', '#54baa8'], ['#f8c4ff', '#a176dc']];
  const [light, dark] = shades[hue];
  ellipse(ctx, 0, -25, 18, 17, '#453b64');
  ellipse(ctx, 0, -27, 16, 15, gradient(ctx, -43, -11, light, dark));
  ctx.beginPath();
  ctx.arc(0, -27, 9, -.35, Math.PI * 1.44);
  ctx.arc(-1, -27, 4, Math.PI * 1.44, Math.PI * .3, true);
  ctx.strokeStyle = '#fff7e8ba';
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.stroke();
  ellipse(ctx, -8, -34, 3, 1.7, '#fff7e8ba');
  ctx.restore();
}

function portal(ctx, x, y, time, exit = false) {
  ctx.save();
  ctx.translate(x, y);
  const glow = exit ? '#ffe58e' : '#ffafda';
  ellipse(ctx, 0, 10, 30, 11, '#222545aa');
  ellipse(ctx, 0, 4, 29, 11, '#8077a7');
  ellipse(ctx, 0, 1, 27, 9, '#ded2e6');
  ctx.beginPath();
  ctx.ellipse(0, -9, 17, 23, 0, 0, TAU);
  ctx.fillStyle = gradient(ctx, -34, 10, '#533865', '#24294b');
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#383351';
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = glow;
  ctx.stroke();
  for (let i = 0; i < 5; i++) {
    const angle = time * 1.65 + i * TAU / 5;
    ellipse(ctx, Math.cos(angle) * (10 + i), -9 + Math.sin(angle) * 18, 1.8, 1.8, glow);
  }
  if (exit) label(ctx, 'BASE', 0, -39, 9, glow);
  ctx.restore();
}

function pad(ctx, slot, time, selected, eligible, title) {
  const { x, y } = slot;
  const edge = selected || eligible ? '#ffe090' : '#8882ae';
  ellipse(ctx, x + 2, y + 8, 25, 13, '#15263778');
  ellipse(ctx, x, y + 5, 24, 12, '#39395f');
  ellipse(ctx, x, y, 24, 12, edge);
  ellipse(ctx, x, y - 2, 21, 9, gradient(ctx, y - 10, y + 8, '#eee5ef', '#9d91af'));
  ellipse(ctx, x, y - 2, 16, 7, '#524b76');
  if (!slot.tower && !title) {
    const pulse = .75 + Math.sin(time * 3 + slot.id) * .17;
    ctx.globalAlpha = eligible ? 1 : pulse;
    line(ctx, [[x - 5, y - 2], [x + 5, y - 2]], 2.6, CREAM);
    line(ctx, [[x, y - 7], [x, y + 3]], 2.6, CREAM);
    ctx.globalAlpha = 1;
  }
}

function turret(ctx, slot, time, elapsed) {
  const tower = slot.tower;
  const { color, dark } = TOWERS[tower.type];
  const recoil = 5 * Math.max(0, 1 - (elapsed - tower.firedAt) * 10);
  ctx.save();
  ctx.translate(slot.x, slot.y - 8);
  ellipse(ctx, 0, 6, 17, 7, '#2c254d');
  round(ctx, -13, -13, 26, 22, 8, gradient(ctx, -14, 10, '#d4c8ee', '#5d5487'), INK);
  const w = tower.type === 'boom' ? 36 : 30;
  round(ctx, -w / 2, -31, w, 31, tower.type === 'boom' ? 8 : 13, gradient(ctx, -32, 1, color, dark), INK, 2.5);
  round(ctx, -w / 2 + 4, -27, w - 8, 4, 2, '#ffffff72');
  ctx.save();
  ctx.translate(0, -15);
  ctx.rotate(tower.angle);
  const tubes = tower.type === 'fizz' ? [-6, 2] : [0];
  for (const offset of tubes) {
    const barrel = tower.type === 'boom' ? 13 : 8;
    round(ctx, 1 - recoil, offset - barrel / 2, 25, barrel, 4, gradient(ctx, -7, 7, CREAM, dark), INK);
    round(ctx, 20 - recoil, offset - barrel / 2 - 1, 7, barrel + 2, 3, color, INK);
    if (recoil > 2) ellipse(ctx, 30 - recoil, offset, recoil + 2, 4, '#fff3a6');
  }
  ctx.restore();
  ellipse(ctx, -1, -14, 8, 7, INK);
  ellipse(ctx, -1, -15, 5.5, 4.5, tower.type === 'fizz' ? '#d2fff5' : CREAM);
  ellipse(ctx, Math.cos(time * 2) * 1.7, -15, 2.4, 2.7, '#423559');
  for (let i = 0; i < tower.rank; i++) ellipse(ctx, (i - (tower.rank - 1) / 2) * 6, 4, 1.9, 1.9, color);
  ctx.restore();
}

function invader(ctx, enemy, time, demo = false) {
  const { radius: r, color, dark } = ENEMIES[enemy.type];
  const bob = Math.sin(time * (enemy.type === 'zip' ? 15 : 10) + enemy.progress * .045);
  ctx.save();
  ctx.translate(enemy.x, enemy.y);
  ellipse(ctx, 1, 6, r * .95, r * .37, '#25254372');
  ctx.translate(0, -r * .66 + bob * 2.5);
  if (enemy.slow > 0) ellipse(ctx, 0, 0, r + 4, r + 2, '#7af2ff80');
  ellipse(ctx, -r * .53, r * .66 + bob * 2, r * .34, r * .24, INK);
  ellipse(ctx, r * .53, r * .66 - bob * 2, r * .34, r * .24, INK);
  if (enemy.type === 'zip' || enemy.type === 'boss') {
    line(ctx, [[-r * .67, -r * .4], [-r * .96, -r * 1.14]], 7, INK);
    line(ctx, [[r * .67, -r * .4], [r * .96, -r * 1.14]], 7, INK);
    line(ctx, [[-r * .67, -r * .4], [-r * .96, -r * 1.14]], 4, color);
    line(ctx, [[r * .67, -r * .4], [r * .96, -r * 1.14]], 4, color);
  }
  ellipse(ctx, 0, 0, r + 2, r * .79 + 2, INK);
  ellipse(ctx, 0, -1, r, r * .79, gradient(ctx, -r, r, enemy.hit > .09 ? '#fff7ed' : color, dark));
  ellipse(ctx, -r * .47, -r * .51, r * .24, r * .11, '#ffffff70');
  const eye = r * .29;
  ellipse(ctx, -eye * 1.15, -2, eye, eye * 1.14, CREAM);
  ellipse(ctx, eye * 1.15, -2, eye, eye * 1.14, CREAM);
  ellipse(ctx, -eye * .82, -1, eye * .46, eye * .57, INK);
  ellipse(ctx, eye * 1.45, -1, eye * .46, eye * .57, INK);
  ellipse(ctx, 0, r * .37, r * .23, r * .15, INK);
  if (!demo && (enemy.hp < enemy.maxHp || enemy.type === 'boss')) {
    round(ctx, -r, -r - 9, 2 * r, 4, 2, INK);
    round(ctx, -r, -r - 9, 2 * r * Math.max(0, enemy.hp / enemy.maxHp), 4, 2, '#f9ec9c');
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.map = document.createElement('canvas');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.clear();
  }

  clear() {
    this.effects = [];
    this.shake = 0;
    this.flash = 0;
  }

  createMap(game, scale) {
    this.map.width = WIDTH * scale;
    this.map.height = HEIGHT * scale;
    const ctx = this.map.getContext('2d');
    ctx.scale(scale, scale);
    const [light, deep, path] = game.level.theme;
    ctx.fillStyle = gradient(ctx, 0, HEIGHT, '#223755', '#171b38');
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    if (this.image.complete && this.image.naturalWidth) {
      const cover = Math.max(WIDTH / this.image.naturalWidth, HEIGHT / this.image.naturalHeight);
      const w = this.image.naturalWidth * cover;
      const h = this.image.naturalHeight * cover;
      ctx.drawImage(this.image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    }
    const haze = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    haze.addColorStop(0, '#15192f48');
    haze.addColorStop(.31, '#2e253c00');
    haze.addColorStop(1, '#211f4290');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.beginPath();
    ctx.moveTo(-15, 224);
    ctx.bezierCurveTo(54, 138, 113, 136, 173, 146);
    ctx.bezierCurveTo(258, 157, 314, 114, 405, 187);
    ctx.lineTo(417, 716);
    ctx.quadraticCurveTo(198, 770, -20, 685);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, 150, 697, light, deep);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffd9b677';
    ctx.stroke();
    const rand = rng(game.levelIndex + 96);
    const samples = Array.from({ length: Math.ceil(game.route.length / 10) }, (_, index) => routePoint(game.route, index * 10));
    const reserved = (x, y, routeRadius, padRadius) =>
      samples.some((point) => Math.hypot(point.x - x, point.y - y) < routeRadius) ||
      game.slots.some((point) => Math.hypot(point.x - x, point.y - y) < padRadius);
    for (let i = 0; i < 420; i++) {
      const x = rand() * WIDTH;
      const y = 208 + rand() * 435;
      const size = rand() * 2.1 + .4;
      ellipse(ctx, x, y, size * 1.4, size * .62, i % 2 ? '#f9dfbb3e' : '#23385056');
    }
    const points = game.level.path;
    line(ctx, points.map(([x, y]) => [x, y + 7]), 48, '#273251a6');
    line(ctx, points, 45, '#4c456c');
    line(ctx, points, 39, '#fff0bd');
    line(ctx, points, 34, path);
    line(ctx, points.map(([x, y]) => [x, y + 5]), 21, '#a64f642b');
    ctx.setLineDash([2, 14]);
    line(ctx, points, 2.6, '#fff8d9a3');
    ctx.setLineDash([]);
    const trees = [];
    for (let i = 0; i < 170 && trees.length < 22; i++) {
      const x = 9 + rand() * 372;
      const y = 206 + rand() * 418;
      if (!reserved(x, y, 32, 34) && !trees.some((tree) => Math.hypot(tree.x - x, tree.y - y) < 27)) {
        trees.push({ x, y, scale: .48 + rand() * .31, hue: i % 3 });
      }
    }
    trees.sort((a, b) => a.y - b.y).forEach(({ x, y, scale: size, hue }) => candyTree(ctx, x, y, size, hue));
    this.mapLevel = game.level;
    this.mapScale = scale;
    this.imageReady = !!this.image.naturalWidth;
  }

  event(kind, data) {
    if (!data) return;
    const { x, y, color = '#ffe9a7', label: text } = data;
    if (kind === 'shot') {
      this.effects.push({ kind, ...data, life: data.type === 'boom' ? .22 : .14, max: data.type === 'boom' ? .22 : .14 });
    }
    if (['shot', 'pop', 'build', 'merge', 'leak', 'skill'].includes(kind)) {
      const count = this.reduced ? 3 : { shot: 3, pop: 9, build: 13, merge: 22, leak: 12, skill: 40 }[kind];
      const originX = data.targetX ?? x;
      const originY = (data.targetY ?? y) - 8;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const speed = 23 + Math.random() * (kind === 'skill' ? 380 : 110);
        const life = .22 + Math.random() * .44;
        this.effects.push({ kind: 'spark', x: originX, y: originY, vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 27, size: 1.6 + Math.random() * 3.8, color, life, max: life });
      }
    }
    if (text) this.effects.push({ kind: 'word', x, y: y - 22, text, color, life: .83, max: .83, big: ['skill', 'wave', 'clear'].includes(kind) });
    if (!this.reduced && (kind === 'skill' || kind === 'merge' || kind === 'leak')) this.shake = kind === 'skill' ? .36 : .18;
    if (!this.reduced && kind === 'skill') this.flash = .38;
    if (this.effects.length > 420) this.effects.splice(0, this.effects.length - 420);
  }

  drawEffects(ctx, dt) {
    for (const effect of this.effects) {
      effect.life -= dt;
      if (effect.life <= 0) continue;
      const alpha = effect.life / effect.max;
      ctx.globalAlpha = Math.min(1, alpha * 2);
      if (effect.kind === 'spark') {
        effect.x += effect.vx * dt;
        effect.y += effect.vy * dt;
        effect.vy += 115 * dt;
        ellipse(ctx, effect.x, effect.y, effect.size * alpha, effect.size * alpha, effect.color);
      } else if (effect.kind === 'word') {
        effect.y -= 33 * dt;
        label(ctx, effect.text, Math.min(WIDTH - 62, Math.max(62, effect.x)), effect.y, effect.big ? 20 : 13, effect.color);
      } else {
        const from = [effect.x, effect.y - 23];
        const to = [effect.targetX, effect.targetY - 8];
        if (effect.type === 'boom') {
          ctx.beginPath();
          ctx.ellipse(to[0], to[1] + 5, 11 + 34 * (1 - alpha), 7 + 14 * (1 - alpha), 0, 0, TAU);
          ctx.lineWidth = 4;
          ctx.strokeStyle = effect.color;
          ctx.stroke();
        }
        line(ctx, [from, to], effect.type === 'fizz' ? 5 : 3.5, effect.color);
        line(ctx, [from, to], 1.3, '#fff7df');
      }
    }
    ctx.globalAlpha = 1;
    this.effects = this.effects.filter((effect) => effect.life > 0);
  }

  render(game, dt) {
    this.time += dt;
    const time = this.reduced ? 0 : this.time;
    const scale = Math.min(3, Math.max(1, Math.round(window.devicePixelRatio || 1)));
    if (this.canvas.width !== WIDTH * scale || this.canvas.height !== HEIGHT * scale) {
      this.canvas.width = WIDTH * scale;
      this.canvas.height = HEIGHT * scale;
    }
    if (this.mapLevel !== game.level || this.mapScale !== scale || this.imageReady !== !!this.image.naturalWidth) this.createMap(game, scale);
    const ctx = this.ctx;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.drawImage(this.map, 0, 0, WIDTH, HEIGHT);
    this.shake = Math.max(0, this.shake - dt);
    this.flash = Math.max(0, this.flash - dt);
    const title = game.phase === 'title';
    const [entryX, entryY] = game.level.path[0];
    const [exitX, exitY] = game.level.path.at(-1);

    ctx.save();
    ctx.translate(Math.sin(time * 89) * this.shake * 11, Math.cos(time * 76) * this.shake * 9);
    portal(ctx, entryX < 0 ? 19 : WIDTH - 19, entryY, time);
    portal(ctx, exitX, exitY - 3, time, true);
    const selected = game.slots[game.selected];
    if (selected?.tower && !title) {
      const radius = towerRange(selected.tower);
      ellipse(ctx, selected.x, selected.y, radius, radius, '#ffe8a722');
      ctx.beginPath();
      ctx.arc(selected.x, selected.y, radius, 0, TAU);
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = '#fff0b9a9';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const actors = [];
    for (const slot of game.slots) {
      const previewTypes = { 1: 'pop', 2: 'fizz', 4: 'boom' };
      const preview = title && previewTypes[slot.id];
      const display = preview ? { ...slot, tower: { type: preview, rank: 2, angle: time * .4 + slot.id * 2, firedAt: -10 } } : slot;
      pad(ctx, display, time, selected === slot, game.canMerge(game.slots[game.mergeFrom], slot), title);
      if (display.tower) actors.push({ y: slot.y, draw: () => turret(ctx, display, time, game.elapsed) });
    }
    const enemies = title ? Array.from({ length: 10 }, (_, index) => {
      const progress = (time * 49 + index * 112 + 90) % game.route.length;
      return { ...routePoint(game.route, progress), progress, type: ['blob', 'zip', 'tank', 'blob', 'boss'][index % 5] };
    }) : game.enemies;
    for (const enemy of enemies) actors.push({ y: enemy.y, draw: () => invader(ctx, enemy, time, title) });
    actors.sort((a, b) => a.y - b.y).forEach((actor) => actor.draw());
    this.drawEffects(ctx, game.phase === 'paused' ? 0 : dt);
    if (this.flash) {
      ctx.fillStyle = 'rgba(255,224,154,' + this.flash * .46 + ')';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    ctx.restore();
  }
}
