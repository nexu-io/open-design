import { BIOMES, FIELD, HEROES, RAIDERS, TOWERS } from './config.js';
import { atDistance, distance, STAGE_MAPS, towerStats } from './game.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;

function rounded(ctx, x, y, w, h, radius, fill, stroke, line = 1) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = line; ctx.stroke(); }
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function polygon(ctx, points, fill, stroke, line = 1) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = line; ctx.stroke(); }
}

function gradient(ctx, y, bottom, ...colors) {
  const ink = ctx.createLinearGradient(0, y, 0, bottom);
  colors.forEach((color, index) => ink.addColorStop(index / (colors.length - 1), color));
  return ink;
}

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function drawTree(ctx, x, y, size, biome, variant = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  oval(ctx, 4, 1, 13, 5, '#203b415a');
  rounded(ctx, -2, -16, 4, 17, 2, '#6c5548');
  if (variant === 1) {
    for (let i = 0; i < 3; i++) {
      const y = -12 - i * 7;
      const w = 11 - i * 2;
      polygon(ctx, [[-w,y + 3],[0,y - 17],[w,y + 3],[0,y + 6]], gradient(ctx, y - 16, y + 6, biome.rim, biome.leaf));
      polygon(ctx, [[0,y - 17],[w,y + 3],[0,y + 6]], '#123f512a');
    }
  } else {
    oval(ctx, -6, -15, 9, 10, biome.leaf);
    oval(ctx, 6, -15, 9, 10, biome.leaf);
    oval(ctx, 0, -22, 12, 14, gradient(ctx, -34, -9, biome.rim, biome.leaf));
    oval(ctx, -3, -27, 5, 3, '#fff0bc43');
  }
  ctx.restore();
}

function drawGate(ctx, point, exit, time = 0) {
  const { x, y } = point;
  ctx.save();
  ctx.translate(x, y);
  const glow = exit ? '#a4faf5' : '#ffb376';
  oval(ctx, 0, 4, 28, 10, '#17333d65');
  rounded(ctx, -24, -4, 48, 10, 4, '#9a8f79', '#5b605d');
  rounded(ctx, -21, -22, 42, 23, 6, gradient(ctx, -22, 1, '#b2b8a8', '#536e72'), '#395460', 1.4);
  rounded(ctx, -10, -18, 20, 23, [10, 10, 2, 2], '#223745');
  oval(ctx, 0, 1, 8 + Math.sin(time * 3) * 1.4, 2, glow + 'a0');
  for (const side of [-1, 1]) {
    const cx = side * 19;
    rounded(ctx, cx - 6, -23, 12, 25, 3, gradient(ctx, -23, 1, '#e3d7b3', '#747f78'), '#455b62');
    polygon(ctx, [[cx - 8,-20],[cx,-31],[cx + 8,-20]], glow, '#405b63');
    rounded(ctx, cx - 2, -15, 4, 8, 1, '#50646c');
    oval(ctx, cx, -14, 1.6, 2, glow);
  }
  ctx.restore();
}

function drawTerrain(index, stage) {
  const canvas = document.createElement('canvas');
  canvas.width = W * 2;
  canvas.height = H * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const { route, plots } = STAGE_MAPS[index];
  const biome = BIOMES[stage.biome];
  const random = seededRandom(433 + index * 357);
  const island = [[18,153],[35,136],[76,127],[121,132],[166,120],[222,128],[266,122],[325,128],[366,146],[378,178],[371,216],[379,258],[369,312],[379,365],[372,418],[379,464],[369,519],[349,550],[301,563],[251,559],[207,573],[151,564],[107,568],[61,554],[25,538],[15,506],[18,463],[10,410],[19,363],[11,313],[20,265],[13,220]];
  ctx.lineJoin = 'round';
  ctx.save();
  ctx.shadowColor = '#1d47536b';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 10;
  polygon(ctx, island.map(([x, y]) => [x, y + 14]), biome.cliff, '#314c5866', 3);
  ctx.restore();
  polygon(ctx, island.map(([x, y]) => [x, y + 8]), gradient(ctx, 140, 590, biome.grass, biome.cliff), biome.cliff, 2);
  for (let i = 8; i < 25; i++) {
    const [x, y] = island[i];
    polygon(ctx, [[x - 9,y],[x + 9,y + 2],[x + 6,y + 12],[x - 3,y + 17]], i % 2 ? '#ffffff16' : '#20384725');
  }
  polygon(ctx, island, gradient(ctx, 120, 570, biome.rim, biome.grass, biome.shade), biome.rim, 2);
  ctx.save();
  ctx.clip();
  const onRoad = [];
  for (let progress = 0; progress < route.length; progress += 10) onRoad.push(atDistance(route, progress));
  const clear = (point, margin) => !onRoad.some(road => distance(road, point) < 18 + margin)
    && !plots.some(plot => distance(plot, point) < 17 + margin);

  for (let i = 0; i < 115; i++) {
    const x = random() * W;
    const y = 120 + random() * 450;
    oval(ctx, x, y, 6 + random() * 48, 3 + random() * 13, i % 2 ? '#f3f6bf13' : '#224f5d10');
  }
  for (let i = 0; i < 570; i++) {
    const x = random() * W;
    const y = 122 + random() * 450;
    if (!clear({ x, y }, 0)) continue;
    const size = 0.75 + random() * 2.4;
    if (i % 7 === 0) {
      oval(ctx, x, y, size + 1, size / 2, '#465f6055');
      oval(ctx, x - 1, y - 1, size, size / 2, '#e5dbc17e');
    } else if (i % 5 === 0) {
      polygon(ctx, [[x - 3,y],[x - 5,y - size * 2],[x,y - 1],[x + 2,y - size * 3],[x + 4,y]], biome.leaf + 'b0');
      oval(ctx, x + 1, y - size * 3, 1.2, 1.2, i % 2 ? '#fff4bc' : '#f7ab9d');
    } else {
      oval(ctx, x, y, size, 0.6, i % 2 ? biome.fleck + '5c' : biome.leaf + '61');
    }
  }
  const strokeRoute = (width, color, offset = 0) => {
    ctx.beginPath();
    route.nodes.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y + offset) : ctx.moveTo(x, y + offset));
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  strokeRoute(40, '#283e4a36', 3);
  strokeRoute(36, biome.edge);
  strokeRoute(33, biome.fleck + 'ba', -1);
  strokeRoute(30, biome.road);
  strokeRoute(24, '#fbdeb337', -2);
  for (let progress = 13; progress < route.length - 14; progress += 3 + random() * 5) {
    const { x, y, angle } = atDistance(route, progress);
    const offset = (random() - 0.5) * 27;
    oval(ctx, x - Math.sin(angle) * offset, y + Math.cos(angle) * offset, 0.7 + random() * 1.4, 0.55, random() > 0.5 ? '#fff3c570' : '#684d4e42');
    if (Math.round(progress) % 7 === 0) {
      const edge = i => 14 * i;
      for (const side of [-1, 1]) oval(ctx, x - Math.sin(angle) * edge(side), y + Math.cos(angle) * edge(side), 2.5, 1.4, '#fff3c58c');
    }
  }
  const trees = [];
  for (let i = 0; i < 105 && trees.length < 30; i++) {
    const point = { x: 16 + random() * 358, y: 151 + random() * 398 };
    if (clear(point, 9) && !trees.some(tree => distance(tree, point) < 24)) trees.push(point);
  }
  trees.sort((a, b) => a.y - b.y).forEach(({ x, y }, i) => drawTree(ctx, x, y, 0.45 + random() * 0.53, biome, i % 3 === 1 ? 1 : 0));
  ctx.restore();
  return canvas;
}

function drawPlot(ctx, x, y, selected) {
  oval(ctx, x, y + 4, 20, 10, '#163d4b68');
  oval(ctx, x, y + 1, 19, 10, '#425d60');
  oval(ctx, x, y - 2, 18, 9, selected ? '#fbe4aa' : '#c1c3a4');
  oval(ctx, x, y - 2, 14, 6.6, selected ? '#e2b96e' : '#718f7b');
  rounded(ctx, x - 5, y - 3, 10, 2, 1, '#f7e9b8');
  rounded(ctx, x - 1, y - 6, 2, 8, 1, '#f7e9b8');
}

export function drawTower(ctx, x, y, tower, scale = 1) {
  const { rank, kind, angle } = tower;
  const { color, dark } = TOWERS[kind];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  oval(ctx, 2, 3, 20, 9, '#1236466d');
  rounded(ctx, -16, -9, 32, 15, 6, gradient(ctx, -10, 6, '#dce3cc', '#527075'), '#355561', 1.3);
  polygon(ctx, [[-13,-10],[-10,-27],[10,-27],[13,-10],[7,-5],[-7,-5]], gradient(ctx, -27, -6, '#d7d8c5', '#708581'), '#47616a');
  polygon(ctx, [[2,-25],[10,-26],[13,-10],[7,-5],[1,-6]], '#233d5250');
  rounded(ctx, -3, -19, 6, 10, 2, '#45616a');
  oval(ctx, 0, -17, 2.4, 3.4, color);
  oval(ctx, 0, -25, 15, 7, dark);
  oval(ctx, 0, -28, 14.5, 7, gradient(ctx, -37, -21, '#fff3bf', color, dark));
  ctx.translate(0, -30);
  if (kind === 'frost') {
    polygon(ctx, [[-9,-1],[-6,-13],[0,-20],[7,-13],[10,0],[0,5]], gradient(ctx, -20, 5, '#e6fffa', color, dark), '#335b77');
    polygon(ctx, [[0,-20],[1,3],[7,-3],[7,-13]], '#d8ffffa0');
    polygon(ctx, [[-7,-12],[-4,-2],[0,-4],[0,-20]], '#ffffff60');
  } else {
    ctx.save();
    ctx.rotate(angle);
    const barrel = kind === 'mortar' ? 10 : 5;
    rounded(ctx, -4, -barrel / 2, 22, barrel, 3, gradient(ctx, -barrel / 2, barrel / 2, '#fff5c6', color, dark), dark);
    rounded(ctx, 14, -barrel / 2 - 1, 6, barrel + 2, 2, dark);
    rounded(ctx, 17, -barrel / 2 + 1, 3, Math.max(2, barrel - 2), 1, '#292b3d');
    ctx.restore();
    oval(ctx, 0, 0, 7.5, 6.5, gradient(ctx, -7, 6, '#fff1ae', color, dark));
    oval(ctx, -2, -3, 3, 1.3, '#ffffdeae');
  }
  for (let i = 0; i < rank; i++) oval(ctx, (i - (rank - 1) / 2) * 5, 31, 1.5, 1.3, '#fff1ad');
  ctx.restore();
}

function drawEnemy(ctx, enemy, time) {
  const spec = RAIDERS[enemy.kind];
  const { x, y, angle } = enemy;
  const stride = enemy.frozen ? 0 : Math.sin(time * (enemy.kind === 's' ? 19 : 12) + enemy.seed);
  const scale = spec.size / 11;
  oval(ctx, x + 1, y + 3, 11 * scale, 4.6 * scale, '#1d293b64');
  ctx.save();
  ctx.translate(x, y - 4.5 * scale);
  ctx.scale(scale, scale);
  const look = Math.cos(angle) < -0.1 ? -1 : 1;
  ctx.scale(look, 1);
  rounded(ctx, -7, stride * 2, 6, 6, 2, '#43334b');
  rounded(ctx, 2, -stride * 2, 6, 6, 2, '#43334b');
  const armor = enemy.kind === 'b' || enemy.kind === 'a';
  const shell = enemy.frozen ? '#aeefff' : enemy.hit > 0.07 ? '#ffe7c8' : spec.color;
  rounded(ctx, -10, -11 - stride * 0.65, 20, 14, 5, gradient(ctx, -12, 4, shell, spec.dark), '#392e47', 1.35);
  rounded(ctx, -7, -17 - stride * 0.65, 15, 10, 4, gradient(ctx, -18, -6, '#fae3c0', shell, spec.dark), '#43374c');
  rounded(ctx, 1, -13, 6, 3, 1, '#492e43');
  rounded(ctx, 3, -12.7, 3.4, 1.2, 1, '#fff2a8');
  if (armor) {
    polygon(ctx, [[-11,-10],[-15,-15],[-14,-5],[-10,0],[-6,-7]], shell, spec.dark);
    polygon(ctx, [[7,-10],[11,-14],[12,-6],[9,-2],[6,-7]], shell, spec.dark);
    polygon(ctx, [[-6,-15],[-10,-23],[-4,-19],[-2,-16]], '#ffe49f', spec.dark);
    polygon(ctx, [[5,-15],[10,-22],[10,-16],[8,-13]], '#ffe49f', spec.dark);
  }
  if (enemy.frozen) polygon(ctx, [[-11,2],[-9,-14],[-4,-10],[0,-19],[5,-10],[11,-14],[13,1],[1,5]], '#aaf7ff50', '#ceffffba');
  ctx.restore();
  if (enemy.hp < enemy.maxHp || enemy.kind === 'b') {
    const w = enemy.kind === 'b' ? 47 : 23;
    const healthY = y - (enemy.kind === 'b' ? 49 : 27 * scale);
    rounded(ctx, x - w / 2, healthY, w, 4, 2, '#362e48d9');
    rounded(ctx, x - w / 2 + 1, healthY + 1, (w - 2) * enemy.hp / enemy.maxHp, 2, 1, enemy.kind === 'b' ? '#ffad65' : '#fff0a4');
  }
}

function drawRange(ctx, plot, time) {
  const range = plot.tower ? towerStats(plot.tower.kind, plot.tower.rank).range : TOWERS.bolt.range;
  ctx.beginPath();
  ctx.arc(plot.x, plot.y, range, 0, TAU);
  ctx.fillStyle = '#fff0b621';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#fff4c6bd';
  ctx.setLineDash([4, 6]);
  ctx.lineDashOffset = -time * 14;
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawArrow(ctx, x, y, direction, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(direction);
  polygon(ctx, [[-4,-4],[1,-4],[5,0],[1,4],[-4,4],[0,0]], color);
  ctx.restore();
}

export function drawAbilityIcon(ctx, kind, x, y) {
  ctx.save();
  ctx.translate(x, y);
  for (let i = 0; i < (kind === 'flare' ? 8 : 6); i++) {
    ctx.rotate(TAU / (kind === 'flare' ? 8 : 6));
    if (kind === 'flare') polygon(ctx, [[-1.8,-7],[0,-13],[1.8,-7]], '#ffe7a0');
    else {
      rounded(ctx, -0.7, -11, 1.4, 12, 1, '#c6f9f8');
      polygon(ctx, [[-4,-10],[0,-7],[4,-10],[3,-7],[0,-5],[-3,-7]], '#c6f9f8');
    }
  }
  if (kind === 'flare') oval(ctx, 0, 0, 6, 6, gradient(ctx, -6, 6, '#fffbe6', '#fdb96e'));
  ctx.restore();
}

export class Battlefield {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.terrain = null;
    this.stageIndex = -1;
    this.time = 0;
    this.shake = 0;
    this.effects = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  reset() {
    this.effects = [];
    this.shake = 0;
    this.time = 0;
  }

  burst(x, y, color, count = 10, force = 75) {
    for (let i = 0; i < (this.reduced ? Math.ceil(count / 3) : count); i++) {
      const angle = Math.random() * TAU;
      const speed = force * (0.28 + Math.random() * 0.72);
      this.effects.push({ type: 'spark', x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 23,
        color, size: 1 + Math.random() * 2.6, life: 0.43 + Math.random() * 0.24, age: 0 });
    }
  }

  ring(x, y, color, radius, life = 0.48) {
    this.effects.push({ type: 'ring', x, y, color, radius, life, age: 0 });
  }

  react(events, enemies) {
    for (const event of events) {
      const { x, y, type } = event;
      if (type === 'shot') {
        const { tx, ty, kind } = event;
        const color = TOWERS[kind].color;
        this.effects.push({ type, x, y, tx, ty, kind, color, life: kind === 'mortar' ? 0.28 : 0.17, age: 0 });
        if (kind === 'mortar') this.ring(tx, ty + 8, color, 35, 0.32);
        this.burst(tx, ty, color, kind === 'mortar' ? 8 : 3);
      } else if (type === 'kill' || type === 'leak') {
        const color = type === 'leak' ? '#ffac91' : '#ffeaaa';
        const boss = event.kind === 'b';
        this.burst(x, y - 10, color, boss ? 24 : 11, boss ? 125 : 68);
        this.ring(x, y, color, boss ? 48 : 22);
        this.effects.push({ type: 'text', x, y: y - 24, color, label: type === 'leak' ? `−${event.lives} HP` : event.combo >= 3 ? `×${event.combo}  +${event.bounty}` : `+${event.bounty}`,
          big: boss || event.combo >= 3, life: 0.85, age: 0 });
        if (boss || type === 'leak') this.shake = boss ? 6 : 3;
      } else if (type === 'build') {
        this.ring(x, y, '#fff1b5', 29);
        this.burst(x, y - 19, '#fff1b5', 12);
      } else if (type === 'flare') {
        this.effects.push({ type, x, y, radius: event.radius, life: 0.58, age: 0 });
        this.ring(x, y, HEROES.flare.color, event.radius, 0.65);
        this.burst(x, y, '#ffd67e', 34, 158);
        this.shake = 6;
      } else if (type === 'freeze') {
        for (const enemy of enemies) {
          this.ring(enemy.x, enemy.y, HEROES.freeze.color, 24);
          this.burst(enemy.x, enemy.y - 7, '#aefcff', 6);
        }
      }
    }
  }

  backgroundLayer(ctx, title) {
    ctx.fillStyle = gradient(ctx, 0, H, '#31545f', '#72a8a7', '#b7c584');
    ctx.fillRect(0, 0, W, H);
    const image = this.background;
    if (image.complete && image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.fillStyle = title
      ? gradient(ctx, 0, H, '#102d46c9', '#28596d24', '#28596d18', '#0f344796')
      : gradient(ctx, 0, H, '#102d44df', '#244a6260', '#2a64662c', '#102f42cf');
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 24; i++) {
      const x = ((i * 83.71 + this.time * (3 + i % 3)) % (W + 22)) - 11;
      const y = (i * 67.09) % H + Math.sin(this.time * 1.6 + i) * 6;
      const alpha = 0.16 + (Math.sin(this.time * 1.8 + i) + 1) * 0.17;
      ctx.globalAlpha = alpha;
      oval(ctx, x, y, i % 4 === 0 ? 2 : 1, 1, '#fff6cb');
    }
    ctx.globalAlpha = 1;
  }

  paint(dt, game) {
    const ctx = this.ctx;
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 19);
    const title = game.phase === 'title';
    if (this.stageIndex !== game.stageIndex) {
      this.stageIndex = game.stageIndex;
      this.terrain = drawTerrain(game.stageIndex, game.stage);
    }
    const scaleX = this.canvas.width / W;
    const scaleY = this.canvas.height / H;
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    this.backgroundLayer(ctx, title);
    ctx.save();
    if (title) {
      ctx.translate(25, 138 + Math.sin(this.time * 1.8) * 2.5);
      ctx.scale(0.87, 0.72);
    } else if (!this.reduced && this.shake > 0) {
      ctx.translate(Math.sin(this.time * 124) * this.shake, Math.cos(this.time * 98) * this.shake * 0.55);
    }
    ctx.drawImage(this.terrain, 0, 0, W, H);
    const plot = game.plots[game.selected];
    if (plot && !title) drawRange(ctx, plot, this.time);
    if (game.wave === 0 && !title) {
      for (let position = 21 + (this.time * 23) % 45; position < game.route.length - 17; position += 45) {
        const { x, y, angle } = atDistance(game.route, position);
        drawArrow(ctx, x, y, angle, '#fff1bf96');
      }
    }
    const start = atDistance(game.route, 2);
    const end = atDistance(game.route, game.route.length - 2);
    drawGate(ctx, { x: start.x, y: start.y + 15 }, false, this.time);
    const actors = [];
    game.plots.forEach(({ x, y, tower }, index) => {
      const demo = title && index % 3 === 1 ? { kind: Object.keys(TOWERS)[Math.floor(index / 3) % 3], rank: 2, angle: Math.sin(this.time * 1.8 + index) * 1.3 - 1 } : null;
      if (tower || demo) actors.push({ y, draw: () => drawTower(ctx, x, y, tower ?? demo) });
      else drawPlot(ctx, x, y, index === game.selected);
    });
    if (title) {
      for (let i = 0; i < 8; i++) {
        const point = atDistance(game.route, (this.time * 42 + i * 32 + 180) % game.route.length);
        const kind = i === 3 ? 'b' : i % 2 ? 's' : 'r';
        actors.push({ y: point.y, draw: () => drawEnemy(ctx, { ...point, kind, seed: i, hp: 100, maxHp: 100 }, this.time) });
      }
    } else {
      for (const enemy of game.enemies) actors.push({ y: enemy.y, draw: () => drawEnemy(ctx, enemy, game.elapsed) });
    }
    actors.push({ y: end.y + 2, draw: () => drawGate(ctx, end, true, this.time) });
    actors.sort((a, b) => a.y - b.y).forEach(actor => actor.draw());
    this.paintEffects(ctx, dt);
    ctx.restore();
  }

  paintEffects(ctx, dt) {
    for (const effect of this.effects) {
      effect.age += dt;
      const t = effect.age / effect.life;
      if (t >= 1) continue;
      const { type, x, y, color } = effect;
      ctx.globalAlpha = 1 - t;
      if (type === 'spark') {
        effect.vy += 135 * dt;
        effect.y += effect.vy * dt;
        effect.x += effect.vx * dt;
        oval(ctx, x, y, effect.size * (1 - t * 0.6), effect.size * 0.7, color);
      } else if (type === 'ring') {
        ctx.beginPath();
        ctx.ellipse(x, y, 2 + effect.radius * t, 2 + effect.radius * t * 0.66, 0, 0, TAU);
        ctx.lineWidth = 2.4 * (1 - t) + 0.25;
        ctx.strokeStyle = color;
        ctx.stroke();
      } else if (type === 'text') {
        ctx.font = `900 ${effect.big ? 16 : 13}px system-ui`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#263346';
        ctx.fillStyle = color;
        ctx.strokeText(effect.label, x, y - 29 * t);
        ctx.fillText(effect.label, x, y - 29 * t);
      } else if (type === 'flare') {
        const light = ctx.createRadialGradient(x, y, 2, x, y, effect.radius * (0.52 + 0.48 * t));
        light.addColorStop(0, '#fff8cb');
        light.addColorStop(0.38, '#ffcd6baf');
        light.addColorStop(1, '#f67b3e00');
        oval(ctx, x, y, effect.radius, effect.radius, light);
      } else if (type === 'shot') {
        const { tx, ty, kind } = effect;
        const px = x + (tx - x) * t;
        const py = y + (ty - y) * t - (kind === 'mortar' ? Math.sin(t * Math.PI) * 28 : 0);
        if (kind === 'mortar') {
          oval(ctx, px, py, 6, 6, '#ff9e6a89');
          oval(ctx, px, py, 3.2, 3.2, '#fff0ba');
        } else {
          ctx.beginPath();
          ctx.moveTo(x + (tx - x) * Math.max(0, t - 0.42), y + (ty - y) * Math.max(0, t - 0.42));
          ctx.lineTo(kind === 'frost' ? tx : px, kind === 'frost' ? ty : py);
          ctx.strokeStyle = color;
          ctx.lineCap = 'round';
          ctx.lineWidth = kind === 'frost' ? 3 : 2;
          ctx.stroke();
          oval(ctx, px, py, 2, 2, '#fffbda');
        }
      }
    }
    ctx.globalAlpha = 1;
    this.effects = this.effects.filter(effect => effect.age < effect.life);
  }
}

export function drawCrest(ctx) {
  ctx.save();
  ctx.scale(2, 2);
  ctx.translate(36, 29);
  ctx.shadowColor = '#14304299';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;
  polygon(ctx, [[-23,-18],[0,-25],[23,-18],[19,9],[0,28],[-19,9]], gradient(ctx, -25, 27, '#fff1bb', '#b57453'), '#664950', 1.2);
  ctx.shadowColor = 'transparent';
  polygon(ctx, [[-18,-15],[0,-20],[18,-15],[15,7],[0,21],[-15,7]], gradient(ctx, -20, 20, '#365968', '#203a52'));
  polygon(ctx, [[-16,-13],[0,-18],[16,-13],[13,6],[0,18],[-13,6]], '#5b8a871f', '#b8dcc253', 0.7);
  polygon(ctx, [[-10,9],[-10,-6],[-6,-6],[-6,-1],[-3,-1],[-3,-6],[2,-6],[2,-1],[6,-1],[6,-6],[10,-6],[10,9]], gradient(ctx, -6, 10, '#fff0b0', '#df9c62'));
  rounded(ctx, -2.2, 3, 4.4, 7, [2, 2, 0, 0], '#41606c');
  polygon(ctx, [[-2,-12],[0,-15],[2,-12],[0,-9]], '#fff8c8');
  for (const side of [-1, 1]) {
    polygon(ctx, [[side * 24,-3],[side * 33,-3],[side * 29,2],[side * 32,5],[side * 22,5]], '#f4d895');
  }
  ctx.restore();
}
