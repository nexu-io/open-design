import { FIELD, FOES, PALETTES, TOWERS } from './config.js';
import { pointAt, towerRange } from './game.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const font = 'system-ui, sans-serif';

function gradient(g, x, y, height, colors) {
  const fill = g.createLinearGradient(x, y, x, y + height);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function oval(g, x, y, rx, ry, fill, stroke, line = 1) {
  g.beginPath();
  g.ellipse(x, y, Math.max(.01, rx), Math.max(.01, ry), 0, 0, TAU);
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = line;
    g.stroke();
  }
}

function shape(g, points, fill, stroke, width = 1) {
  g.beginPath();
  points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = width;
    g.stroke();
  }
}

function trail(g, points, color, width) {
  g.beginPath();
  points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function road(g, segments) {
  g.beginPath();
  g.moveTo(segments[0].fromX, segments[0].fromY);
  for (const seg of segments) g.lineTo(seg.fromX + seg.dx, seg.fromY + seg.dy);
}

function terrain(g, game, picture) {
  const [light, dark, stone, edge, highlight] = PALETTES[game.stage.palette];
  g.fillStyle = gradient(g, 0, 0, H, ['#263f55', light, dark]);
  g.fillRect(0, 0, W, H);
  if (picture.naturalWidth) {
    const scale = Math.max(W / picture.naturalWidth, H / picture.naturalHeight);
    const w = picture.naturalWidth * scale;
    const h = picture.naturalHeight * scale;
    g.drawImage(picture, (W - w) / 2, (H - h) / 2, w, h);
  }
  const tint = g.createLinearGradient(0, 0, 0, H);
  tint.addColorStop(0, '#0e2439ba');
  tint.addColorStop(.16, light + 'dc');
  tint.addColorStop(.67, dark + 'ed');
  tint.addColorStop(1, '#071a23f0');
  g.fillStyle = tint;
  g.fillRect(0, 0, W, H);
  const glade = g.createRadialGradient(W * .46, 345, 10, W * .46, 345, 267);
  glade.addColorStop(0, highlight + '43');
  glade.addColorStop(1, highlight + '00');
  g.fillStyle = glade;
  g.fillRect(0, 65, W, 550);

  const rand = randomFrom(13079 + game.level * 26);
  const { segments, length } = game.route;
  for (let i = 0; i < 440; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const size = rand();
    oval(g, x, y, 1 + size * 6, .6 + size * 2, i % 3 ? highlight + '19' : '#10252752');
    if (i % 8 === 0) trail(g, [[x - 5,y + 2],[x - 1,y - 2],[x + 3,y + 1]], '#c3cc9c35', .8);
  }
  const shrubs = [];
  for (let i = 0; i < 105; i++) {
    const x = rand() * W;
    const y = 112 + rand() * 466;
    const clear = segments.every(seg => {
      const t = Math.max(0, Math.min(1, ((x - seg.fromX) * seg.dx + (y - seg.fromY) * seg.dy) / seg.size ** 2));
      return Math.hypot(x - seg.fromX - seg.dx * t, y - seg.fromY - seg.dy * t) > 32;
    });
    if (clear && game.nodes.every(node => Math.hypot(x - node.x, y - node.y) > 32)) shrubs.push({ x, y, s: 3 + rand() * 10 });
  }
  shrubs.sort((a, b) => a.y - b.y);
  for (const { x, y, s } of shrubs) {
    oval(g, x + 2, y + 4, s * 1.28, s * .47, '#12252580');
    oval(g, x - s * .56, y, s * .64, s * .59, edge);
    oval(g, x + s * .55, y - 1, s * .58, s * .68, edge);
    oval(g, x, y - s * .54, s * .74, s * .82, gradient(g, x, y - s, s * 1.5, [highlight, light, dark]));
    oval(g, x - s * .2, y - s * 1.1, s * .26, s * .09, '#fcf0b94c');
    if (s > 11) oval(g, x + s * .45, y - s * .16, 1.7, 1.3, '#ffe5a79c');
  }

  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.translate(0, 5);
  road(g, segments);
  g.strokeStyle = '#101f28ba';
  g.lineWidth = 46;
  g.stroke();
  g.translate(0, -5);
  road(g, segments);
  for (const [width, color] of [[43, edge], [38, highlight], [34, stone], [29, '#c8b496'], [23, '#9e927d'], [19, '#a99b82']]) {
    g.lineWidth = width;
    g.strokeStyle = color;
    g.stroke();
  }
  for (let i = 13; i < length - 12; i += 10) {
    const { x, y, angle } = pointAt(game.route, i);
    const offset = (rand() - .5) * 25;
    const dx = Math.sin(angle) * offset;
    const dy = -Math.cos(angle) * offset;
    oval(g, x + dx, y + dy, 1 + rand() * 2.4, .65 + rand(), i % 3 ? '#473f3c45' : '#f6dcb963');
  }
  for (let i = 54; i < length - 40; i += 82) {
    const { x, y, angle } = pointAt(game.route, i);
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    trail(g, [[-3,-4],[2,0],[-3,4]], '#3e474776', 1.5);
    g.restore();
  }
  g.restore();
  const vignette = g.createRadialGradient(W / 2, H / 2, 185, W / 2, H / 2, 425);
  vignette.addColorStop(0, '#060e1c00');
  vignette.addColorStop(1, '#060e1ccf');
  g.fillStyle = vignette;
  g.fillRect(0, 0, W, H);
}

function gate(g, point, time) {
  g.save();
  g.translate(point.x, point.y - 2);
  oval(g, 2, 7, 36, 11, '#061622a9');
  shape(g, [[-33,6],[-31,-4],[-19,-14],[18,-14],[32,-4],[33,6],[21,14],[-21,14]], '#293941', '#b29c70');
  oval(g, 0, -1, 21, 10, '#597980', '#d4c49d');
  const aura = g.createRadialGradient(0, -21, 1, 0, -21, 36);
  aura.addColorStop(0, '#92fff987');
  aura.addColorStop(1, '#58f6fb00');
  g.fillStyle = aura;
  g.fillRect(-37, -58, 74, 73);
  for (const side of [-1, 1]) {
    const x = side * 26;
    shape(g, [[x-6,1],[x-5,-23],[x,-33],[x+5,-23],[x+6,1],[x,5]], '#41585e', '#8b9c94');
    oval(g, x, -25, 3, 2, '#ffdf93');
  }
  const y = -20 + Math.sin(time * 2) * 2;
  shape(g, [[0,y-20],[12,y-6],[8,y+7],[0,y+13],[-10,y+5],[-13,y-6]], gradient(g, 0, y-20, 32, ['#c3fff5','#64d9d3','#316b83']), '#b4fff3');
  shape(g, [[0,y-20],[1,y+11],[-10,y+5],[-13,y-6]], '#c7fff285');
  g.restore();
}

function platform(g, node, selected, time) {
  const { x, y, tower } = node;
  const accent = tower ? TOWERS[tower.type].color : '#d1e0b5';
  oval(g, x + 2, y + 6, 22, 11, '#091d26ad');
  oval(g, x, y + 3, 19, 12, '#172e35', '#111f2b');
  oval(g, x, y, 19, 12, gradient(g, x, y - 12, 24, ['#829b90','#344e52','#273b43']), selected ? '#fff5b3' : accent + 'af', selected ? 2 : 1);
  oval(g, x, y, 13.5, 8.2, '#162e3f86', accent + '55');
  if (!tower) {
    const glow = .55 + Math.sin(time * 3 + x) * .15;
    g.save();
    g.globalAlpha = selected ? 1 : glow;
    trail(g, [[x-5,y],[x+5,y]], '#f5fed7', 1.7);
    trail(g, [[x,y-4],[x,y+4]], '#f5fed7', 1.7);
    g.restore();
  }
}

function tower(g, x, y, type, rank, time, size = 1) {
  const { color, dark } = TOWERS[type];
  g.save();
  g.translate(x, y);
  g.scale(size, size);
  const glow = g.createRadialGradient(0, -31, 1, 0, -31, 31);
  glow.addColorStop(0, color + '75');
  glow.addColorStop(1, color + '00');
  g.fillStyle = glow;
  g.fillRect(-32, -63, 64, 64);
  shape(g, [[-14,-2],[-9,-23],[-11,-31],[0,-36],[11,-31],[9,-23],[14,-2],[0,5]], gradient(g, 0, -35, 40, ['#91aaa5','#4c666b','#213847']), '#a6afa3');
  shape(g, [[0,-26],[11,-31],[9,-23],[14,-2],[0,5]], '#162f42a8');
  oval(g, 0, -27, 14, 5.5, dark, color);
  const bob = Math.sin(time * 2.6 + x) * 2;
  g.translate(0, bob);
  if (type === 'spark') {
    shape(g, [[0,-49],[10,-36],[5,-29],[-6,-29],[-10,-36]], gradient(g, 0, -49, 20, ['#fff4bc',color,dark]), '#fff1aa');
    trail(g, [[0,-48],[-3,-36],[4,-36],[0,-29]], '#fff9d6', 1.4);
  } else if (type === 'frost') {
    shape(g, [[-13,-33],[-13,-43],[-4,-36],[0,-55],[9,-43],[14,-48],[12,-33],[0,-28]], gradient(g, 0, -55, 28, ['#f1ffff',color,dark]), '#d7fbff');
    trail(g, [[-4,-36],[0,-29],[0,-53]], '#e5ffff', 1.1);
  } else {
    shape(g, [[-14,-32],[-12,-43],[-6,-38],[1,-55],[10,-43],[14,-33],[6,-28],[-6,-28]], gradient(g, 0, -55, 27, ['#fff2c4',color,dark]), '#ffe4a9');
    shape(g, [[-5,-30],[1,-45],[6,-34],[3,-29]], '#fff6b9');
  }
  g.translate(0, -bob);
  for (let i = 0; i < rank; i++) oval(g, (i - (rank - 1) / 2) * 6, -10, 1.9, 1.6, color);
  g.restore();
}

function monster(g, foe, time, demo = false) {
  const spec = FOES[foe.type];
  const r = spec.radius;
  const bounce = Math.sin(time * 15 + foe.progress * .22) * 2;
  const frost = foe.slowUntil > time;
  oval(g, foe.x + 1, foe.y + 4, r * 1.25, r * .52, '#091a20a8');
  g.save();
  g.translate(foe.x, foe.y + bounce - r * .34);
  g.rotate(Math.cos(time * 12 + foe.progress) * .12);
  oval(g, -r * .52, r * .49, r * .46, r * .38, spec.dark);
  oval(g, r * .52, r * .49, r * .46, r * .38, spec.dark);
  if (r >= 11) {
    const horn = frost ? '#a5ecfc' : '#f4d49c';
    shape(g, [[-r*.88,-r*.25],[-r*1.18,-r*1.22],[-r*.36,-r*.73]], horn, spec.dark);
    shape(g, [[r*.88,-r*.25],[r*1.18,-r*1.22],[r*.36,-r*.73]], horn, spec.dark);
  }
  const top = frost ? '#bceef7' : spec.color;
  const body = foe.flash ? '#f5f6d8' : gradient(g, 0, -r, 2*r, [top, spec.dark, '#263744']);
  oval(g, 0, 0, r, r * .83, body, frost ? '#7de3ff' : '#17272c', 1.5);
  oval(g, -r * .28, -r * .5, r * .39, r * .12, '#fff7da5e');
  const look = Math.cos(foe.angle) * r * .23;
  oval(g, look - r * .27, -r * .03, r * .14, r * .19, '#fff8d8');
  oval(g, look + r * .27, -r * .03, r * .14, r * .19, '#fff8d8');
  if (foe.type === 'boss') oval(g, 0, -r * .42, 2.6, 3.6, '#ffe47e', '#a95b49');
  g.restore();
  if (!demo && (foe.hp < foe.maxHp || foe.type === 'boss')) {
    const w = r * 2.4;
    const y = foe.y - r * 1.88 - 2;
    g.fillStyle = '#16242e';
    g.fillRect(foe.x - w / 2 - 1, y - 1, w + 2, 4);
    g.fillStyle = frost ? '#7ce8f5' : (foe.type === 'boss' ? '#ff91a7' : '#deed8c');
    g.fillRect(foe.x - w / 2, y, w * Math.max(0, foe.hp / foe.maxHp), 2);
  }
}

export function createRenderer(canvas) {
  const g = canvas.getContext('2d');
  const plate = document.createElement('canvas');
  plate.width = W * 2;
  plate.height = H * 2;
  const backing = plate.getContext('2d');
  backing.scale(2, 2);
  const picture = new Image();
  let dirty = true;
  picture.addEventListener('load', () => { dirty = true; });
  picture.src = './assets/bg.jpg';
  let stage;
  let effects = [];
  let clock = 0;
  let shake = 0;

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(canvas.clientHeight * dpr);
  }

  function addFx(event, quiet) {
    const { type, x, y } = event;
    if (!Number.isFinite(x)) return;
    const dramatic = type === 'hero' || type === 'leak';
    if (!quiet && (dramatic || type === 'ember')) shake = Math.max(shake, dramatic ? 5 : 1.7);
    const duration = type === 'kill' ? .78 : type === 'hero' ? .8 : type === 'spark' ? .17 : .44;
    const count = quiet ? 0 : dramatic ? 25 : type === 'spark' ? 4 : 10;
    const particles = Array.from({ length: count }, () => {
      const angle = Math.random() * TAU;
      const speed = 17 + Math.random() * (dramatic ? 125 : 52);
      return { vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: 1 + Math.random() * 2.5 };
    });
    effects.push({ ...event, x, y, life: duration, duration, particles });
    if (effects.length > 75) effects.shift();
  }

  function drawFx(effect) {
    const { type, x, y, toX, toY, radius, duration, life, particles } = effect;
    const t = duration - life;
    const progress = t / duration;
    const color = effect.color ?? (type === 'leak' ? '#fa8d8e' : '#ffe598');
    g.save();
    g.globalAlpha = 1 - progress;
    if (type === 'spark' || type === 'frost' || type === 'ember') {
      const cx = (x + toX) / 2;
      const cy = (y + toY) / 2 - 22;
      trail(g, [[x,y-26],[cx + 6,cy],[cx - 2,cy + 6],[toX,toY]], color, type === 'spark' ? 2 : 1.5);
      oval(g, toX, toY, 5 + progress * (radius || 10), 4 + progress * (radius || 10) * .85, color + '23', color, 2);
    }
    if (type === 'hero' || type === 'build' || type === 'leak') {
      const spread = 8 + progress * (radius ?? 30);
      oval(g, x, y, spread, spread * (type === 'hero' ? 1 : .55), color + '27', color, 2.5);
      if (type === 'hero') {
        shape(g, [[x-15,0],[x+14,0],[x+5,y],[x,y+8]], '#fff1a780');
        oval(g, x, y, spread * .66, spread * .66, null, '#fff2bf', 3);
      }
    }
    for (const p of particles) {
      oval(g, (toX ?? x) + p.vx * t, (toY ?? y) - 4 + p.vy * t + 69*t*t, p.r, p.r * .65, color);
    }
    if (type === 'kill') {
      g.textAlign = 'center';
      g.font = '800 13px ' + font;
      g.lineWidth = 3;
      g.strokeStyle = '#18232b';
      g.fillStyle = '#ffe7a0';
      const label = effect.combo >= 3 && effect.combo % 3 === 0 ? '×' + effect.combo + ' COMBO' : '+' + effect.gold;
      const left = Math.max(34, Math.min(W - 34, x));
      g.strokeText(label, left, y - 15 - progress * 28);
      g.fillText(label, left, y - 15 - progress * 28);
    }
    g.restore();
  }

  function render(game, dt, selected, target, quiet) {
    const paused = game.phase === 'paused';
    if (!paused) clock += dt;
    if (dirty || stage !== game.stage) {
      terrain(backing, game, picture);
      stage = game.stage;
      dirty = false;
    }
    if (!canvas.width || !canvas.height) return;
    const demo = game.phase === 'title';
    g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    g.drawImage(plate, 0, 0, W, H);
    g.save();
    if (!paused && shake > 0) {
      g.translate(Math.sin(clock * 163) * shake, Math.cos(clock * 114) * shake * .68);
      shake = Math.max(0, shake - dt * 19);
    }
    const chosen = game.nodes[selected];
    if (!demo && chosen) {
      const radius = chosen.tower ? towerRange(chosen.tower.type, chosen.tower.rank) : TOWERS.frost.range;
      oval(g, chosen.x, chosen.y, radius, radius, '#f1f7c417', '#eef8be91', 1);
    }
    if (target) oval(g, target.x, target.y, FIELD.heroRadius, FIELD.heroRadius, '#ffe09b23', '#ffdc8c', 1.5);
    for (const field of game.fields) {
      const pulse = quiet ? 0 : Math.sin(clock * 6) * 3;
      oval(g, field.x, field.y, field.radius + pulse, field.radius + pulse, '#75dfff26', '#8cf2ff78');
      oval(g, field.x, field.y, field.radius * .72, field.radius * .72, null, '#a8f4ff48');
    }
    const endpoint = pointAt(game.route, game.route.length);
    gate(g, endpoint, quiet ? 0 : clock);
    const entities = game.nodes.map((node, i) => ({ kind: 'node', y: node.y, node, i }));
    if (demo) {
      for (let i = 0; i < 14; i++) {
        const progress = (clock * (quiet ? 0 : 48) + i * 68 + 200) % game.route.length;
        const foe = { ...pointAt(game.route, progress), progress, type: ['grunt', 'runner', 'brute'][i % 3] };
        entities.push({ kind: 'foe', y: foe.y, foe });
      }
    } else {
      for (const foe of game.enemies) entities.push({ kind: 'foe', y: foe.y, foe });
    }
    entities.sort((a, b) => a.y - b.y);
    for (const entity of entities) {
      if (entity.kind === 'foe') {
        monster(g, entity.foe, demo ? (quiet ? 0 : clock) : game.time, demo);
      } else {
        const { node, i } = entity;
        platform(g, node, selected === i, quiet ? 0 : clock);
        const sample = demo && [3, 6, 7, 8].includes(i);
        const built = node.tower ?? (sample ? { type: ['frost','ember','spark'][i % 3], rank: 2 } : null);
        if (built) tower(g, node.x, node.y, built.type, built.rank, quiet ? 0 : clock, demo ? 1.12 : 1);
      }
    }
    if (!quiet) {
      for (let i = 0; i < 28; i++) {
        const x = (i * 79 + Math.sin(clock * .63 + i) * 11 + W) % W;
        const y = (i * 37 - clock * (4 + i % 5) % 486 + 486) % 486 + 101;
        oval(g, x, y, i % 6 ? 1 : 2, i % 6 ? 1 : 2, i % 2 ? '#dbf3a666' : '#e6ffa034');
      }
    }
    if (!paused) effects = effects.filter(effect => (effect.life -= dt) > 0);
    effects.forEach(drawFx);
    g.restore();
  }

  resize();
  new ResizeObserver(resize).observe(canvas);
  return { render, addFx, reset() { effects = []; shake = 0; }, point(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * W / rect.width, y: (event.clientY - rect.top) * H / rect.height };
  } };
}
