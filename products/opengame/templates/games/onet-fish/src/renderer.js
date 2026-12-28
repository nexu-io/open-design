import { PALETTE, SPECIES } from './config.js';

const TAU = Math.PI * 2;
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

function linear(ctx, x, y, endX, endY, stops) {
  const paint = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([at, color]) => paint.addColorStop(at, color));
  return paint;
}

function oval(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function box(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function shape(ctx, path, fill, stroke, width = 1.25) {
  const outline = new Path2D(path);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(outline);
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(outline);
  }
}

const FISH = {
  clown: {
    fins: 'M28 35 Q17 29 5 24 Q12 40 5 56 Q19 52 29 45Z M36 28 Q41 10 60 18 L66 30Z M40 52 Q50 72 65 55Z',
    body: 'M22 40 C29 21 57 18 77 27 Q94 36 84 48 C67 66 34 61 22 40Z',
    marks: 'M38 22 Q29 39 39 58 L48 58 Q38 37 47 21Z M65 22 Q55 39 66 59 L74 54 Q65 40 73 25Z',
    eye: [78, 35],
  },
  tang: {
    fins: 'M29 34 L8 21 Q13 40 7 59 L30 46Z M37 25 Q48 8 67 15 L76 28Z M38 55 Q58 73 73 52Z',
    body: 'M25 40 C35 20 68 16 84 29 Q96 37 83 48 C64 65 37 63 25 40Z',
    marks: 'M26 40 Q47 13 78 25 Q64 25 61 34 Q55 48 36 49 L29 47 Q44 43 47 34 Q36 35 26 40Z',
    eye: [82, 34], tail: 'M28 35 L8 22 Q13 40 7 58 L28 46Z',
  },
  puffer: {
    fins: 'M29 35 L10 29 Q16 40 10 53 L30 46Z M33 28 L31 15 L42 22 L48 12 L54 21 L64 13 L69 23 L80 22 L78 33Z M30 53 L36 64 L46 60 L53 69 L58 61 L69 65 L73 57Z',
    body: 'M24 40 C23 17 55 14 72 23 Q93 35 82 52 C69 70 30 69 24 40Z',
    marks: 'M30 47 Q51 48 69 44 Q79 42 84 44 Q81 60 61 63 Q38 62 30 47Z',
    eye: [73, 34], dots: true,
  },
  jelly: {
    fins: 'M35 44 C18 53 48 53 30 66 Q48 62 44 54 L46 43Z M50 44 C43 58 63 56 48 73 Q71 63 59 50 L61 43Z M67 42 Q80 52 69 59 Q65 63 73 68 Q77 60 81 56 Q85 46 74 42Z',
    body: 'M21 42 Q20 14 49 13 Q75 9 87 33 Q91 43 81 47 Q71 53 60 47 Q50 54 39 47 Q25 51 21 42Z',
    marks: 'M26 35 Q42 16 55 19 Q42 23 38 32 Q34 38 26 35Z',
    eye: [71, 37], face: [55, 37],
  },
  ray: {
    fins: 'M44 46 Q20 54 6 65 Q14 54 31 51 L44 42Z',
    body: 'M35 32 Q39 16 44 10 Q53 22 59 24 Q65 20 73 24 L77 20 L78 28 Q89 32 94 39 Q85 44 68 48 Q56 59 56 68 Q46 64 37 53 L18 46 Q24 38 35 32Z',
    marks: 'M26 43 Q51 41 73 35 Q66 41 61 47 Q49 54 41 49Z',
    eye: [74, 32], dots: true,
  },
  horse: {
    fins: 'M41 35 Q25 36 26 48 Q33 48 43 44Z M43 23 L38 15 L48 17 L47 10 L56 14 L60 8 L66 16Z',
    body: 'M39 35 C33 24 45 13 59 14 Q72 13 73 24 L89 30 L86 39 L70 38 Q69 45 70 53 C68 73 37 75 36 61 Q35 52 45 54 Q52 55 47 61 Q54 63 56 55 Q57 51 49 48 Q41 45 39 35Z',
    marks: 'M51 32 Q64 38 63 49 Q63 56 55 62 Q60 52 52 46 Q48 42 51 32Z',
    eye: [65, 25],
  },
  octo: {
    fins: 'M34 42 C33 56 13 52 13 65 Q19 73 30 61 Q35 59 40 56 C34 63 32 71 39 73 Q48 76 50 60 Q56 58 56 65 Q55 73 63 73 Q71 69 66 59 Q73 61 79 66 Q90 69 91 60 Q84 64 81 56 Q81 48 72 43Z',
    body: 'M29 39 C27 22 40 11 59 12 Q79 11 85 30 Q92 49 69 55 Q43 61 29 39Z',
    marks: 'M36 34 Q38 17 58 17 Q55 21 51 23 Q42 25 36 34Z',
    eye: [72, 37], face: [54, 39], dots: true,
  },
  lion: {
    fins: 'M29 38 L7 20 L12 39 L5 58 L28 47Z M30 32 L26 19 L37 25 L35 12 L46 21 L48 8 L56 21 L65 10 L67 24 L78 15 L77 31Z M33 50 L29 66 L41 57 L42 72 L50 60 L56 69 L61 56Z',
    body: 'M25 41 Q34 22 65 23 Q83 24 89 37 Q87 49 70 53 Q52 62 25 41Z',
    marks: 'M35 27 L45 24 Q40 35 48 55 L40 52 Q32 42 35 27Z M54 23 L62 23 Q57 38 64 56 L56 56 Q48 38 54 23Z M70 24 L77 27 Q72 38 79 51 L72 54 Q64 42 70 24Z',
    eye: [81, 34],
  },
  angler: {
    fins: 'M30 35 L12 25 L15 39 L11 53 L30 47Z M36 31 Q35 13 54 15 L70 29Z M37 51 Q49 69 66 57Z',
    body: 'M24 41 C28 23 56 18 76 27 Q91 32 91 44 L75 43 Q77 48 88 48 Q81 61 60 63 Q31 64 24 41Z',
    marks: 'M38 35 Q53 22 67 28 Q50 29 42 42Z M71 47 L77 44 L79 50 L83 46 L84 51 Q77 53 71 47Z',
    eye: [76, 35], lure: true,
  },
  sword: {
    fins: 'M27 38 Q14 32 5 16 L9 34 L18 41 L7 51 L4 64 Q16 55 27 45Z M32 33 Q43 13 54 12 L49 31Z M44 46 Q47 56 35 63 Q52 60 59 46Z',
    body: 'M21 40 Q40 25 67 31 Q79 32 83 38 L99 41 L83 44 Q75 53 52 51 Q35 50 21 40Z',
    marks: 'M24 41 Q51 48 82 39 Q75 51 55 51 Q37 50 24 41Z',
    eye: [74, 36],
  },
};

function drawSpecies(ctx, species) {
  const art = FISH[species.shape];
  const body = linear(ctx, 37, 17, 58, 66, [[0, species.light], [.45, species.color], [1, species.dark]]);
  const fin = linear(ctx, 15, 13, 49, 67, [[0, species.light], [.62, species.color], [1, species.dark]]);
  shape(ctx, art.fins, fin, species.dark);
  if (art.tail) shape(ctx, art.tail, species.pearl, species.dark);
  shape(ctx, art.body, body, species.dark);
  shape(ctx, art.marks, species.shape === 'tang' ? species.dark : species.pearl);
  if (art.dots) {
    [[36,35],[43,29],[50,34],[43,40],[55,27],[27,44]].forEach(([x, y], i) => {
      oval(ctx, x, y, i % 2 ? 1.3 : 2, 1.3, i % 2 ? species.pearl : species.dark);
    });
  }
  shape(ctx, 'M36 30 Q45 22 57 23', null, '#ffffff86', 1.8);
  for (const [x, y] of [art.eye, art.face].filter(Boolean)) {
    oval(ctx, x, y, 4.8, 5, species.pearl);
    oval(ctx, x + .9, y + .2, 3.45, 3.75, PALETTE.ink);
    oval(ctx, x + 1.9, y - 1.2, 1.25, 1.25, '#fff');
  }
  if (art.lure) {
    shape(ctx, 'M61 28 Q62 7 78 10 Q85 11 87 19', null, species.light, 2);
    oval(ctx, 87, 19, 4, 4, species.pearl);
  }
}

function seeded(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function reef(ctx, w, h) {
  const random = seeded(129);
  ctx.save();
  ctx.scale(w / 400, h / 820);
  for (let layer = 0; layer < 3; layer++) {
    const colors = ['#0d526478', '#0a3b56', '#061e37'];
    for (let plant = 0; plant < 23; plant++) {
      const side = plant % 2 ? 1 : -1;
      const x = side < 0 ? 122 * random() : 400 - 122 * random();
      const base = 806 + 36 * random();
      const height = 22 + 154 * random() * (1 - Math.min(x, 400 - x) / 154);
      const sway = side * (8 + 21 * random());
      const tipX = x + sway;
      const tipY = base - height;
      const path = `M${x} ${base} Q${x - sway} ${base - height * .55} ${tipX} ${tipY}`;
      shape(ctx, path, null, colors[layer], 1.4 + random() * (layer + 2));
      for (let leaf = 1; leaf < 5; leaf++) {
        const t = leaf / 6;
        const by = base - height * t;
        const bx = x + sway * (2 * t * t - t);
        const len = (5 - leaf) * (2 + random() * 3) * (leaf % 2 ? 1 : -1);
        shape(ctx, `M${bx} ${by} q${len * .25} ${-Math.abs(len)} ${len} ${-Math.abs(len) * 1.2} q${-len * .2} ${Math.abs(len) * .85} ${-len} ${Math.abs(len) * 1.2}Z`, colors[layer]);
      }
    }
  }
  shape(ctx, 'M0 785 Q43 777 75 802 T161 811 Q219 827 254 810 T325 795 Q365 796 400 780 V820 H0Z', '#061a30');
  for (const [x, y, scale, flip] of [[16,801,1,1],[382,793,.94,-1],[58,814,.6,1],[341,812,.55,-1]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale * flip, scale);
    shape(ctx, 'M0 4 Q8 -27 8 -60 M6 -26 Q-8 -40 -10 -59 M8 -43 Q23 -57 20 -80 M9 -33 Q31 -35 33 -60 M-5 -45 Q-21 -45 -24 -61 M21 -54 Q25 -64 31 -70 M30 -48 Q45 -51 49 -64', null, '#be65758c', 4);
    shape(ctx, 'M1 3 Q9 -28 9 -59 M8 -43 Q24 -59 20 -79 M10 -34 Q30 -36 33 -60', null, '#ffa38e72', 1.1);
    ctx.restore();
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.back = document.createElement('canvas');
    this.image = new Image();
    this.image.onload = () => { this.backDirty = true; };
    this.image.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.elapsed = 0;
    this.effects = [];
    this.sprites = SPECIES.map(species => {
      const sprite = document.createElement('canvas');
      sprite.width = 200;
      sprite.height = 160;
      const ctx = sprite.getContext('2d');
      ctx.scale(2, 2);
      drawSpecies(ctx, species);
      return sprite;
    });
    const random = seeded(35);
    this.bubbles = Array.from({ length: 54 }, () => ({
      x: random(), y: random(), r: .6 + random() * 4, speed: .01 + random() * .035, phase: random() * TAU,
    }));
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const ratio = Math.min(2, devicePixelRatio || 1);
    if (!width || !height || (this.width === width && this.height === height && this.ratio === ratio)) return;
    this.width = width;
    this.height = height;
    this.ratio = ratio;
    this.canvas.width = this.back.width = Math.round(width * ratio);
    this.canvas.height = this.back.height = Math.round(height * ratio);
    this.backDirty = true;
  }

  background() {
    const ctx = this.back.getContext('2d');
    const w = this.width;
    const h = this.height;
    ctx.setTransform(this.back.width / w, 0, 0, this.back.height / h, 0, 0);
    ctx.fillStyle = linear(ctx, 0, 0, 0, h, [[0, PALETTE.surface], [.48, PALETTE.middle], [1, PALETTE.abyss]]);
    ctx.fillRect(0, 0, w, h);
    if (this.image.complete && this.image.naturalWidth) {
      const scale = Math.max(w / this.image.naturalWidth, h / this.image.naturalHeight);
      const drawnWidth = this.image.naturalWidth * scale;
      const drawnHeight = this.image.naturalHeight * scale;
      ctx.save();
      ctx.globalAlpha = .21;
      ctx.globalCompositeOperation = 'soft-light';
      ctx.drawImage(this.image, (w - drawnWidth) / 2, (h - drawnHeight) / 2, drawnWidth, drawnHeight);
      ctx.restore();
    }

    const glow = ctx.createRadialGradient(w * .48, h * .03, 0, w * .48, h * .06, h * .64);
    glow.addColorStop(0, '#69f4e360');
    glow.addColorStop(.32, '#2dbbd94d');
    glow.addColorStop(.85, '#1174a300');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    for (const [x, end, spread] of [[.04,.42,.19],[.25,.06,.17],[.44,.68,.12],[.59,.9,.22],[.79,.77,.11],[.9,.38,.14]]) {
      ctx.beginPath();
      ctx.moveTo(w * x, 0);
      ctx.lineTo(w * (x + spread * .18), 0);
      ctx.lineTo(w * (end + spread), h * .64);
      ctx.lineTo(w * end, h * .64);
      ctx.fillStyle = linear(ctx, 0, 0, 0, h * .64, [[0, '#cbfff62b'], [.48, '#6ee9e91c'], [1, '#6ee9e900']]);
      ctx.fill();
    }
    const vignette = ctx.createRadialGradient(w / 2, h * .4, w * .18, w / 2, h * .42, h * .64);
    vignette.addColorStop(0, '#00112600');
    vignette.addColorStop(1, '#001126b5');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
    reef(ctx, w, h);
    this.backDirty = false;
  }

  ambience(ctx) {
    const w = this.width;
    const h = this.height;
    const t = this.reduced ? 0 : this.elapsed;
    const shaft = ctx.createRadialGradient(w * .46, h * .04, 0, w * .46, h * .04, h * .32);
    shaft.addColorStop(0, '#82ffec21');
    shaft.addColorStop(1, '#82ffec00');
    ctx.globalAlpha = .7 + Math.sin(t * .55) * .2;
    ctx.fillStyle = shaft;
    ctx.fillRect(0, 0, w, h * .36);
    ctx.globalAlpha = 1;
    for (const bubble of this.bubbles) {
      const x = bubble.x * w + Math.sin(t * .65 + bubble.phase) * 8;
      const y = ((bubble.y - t * bubble.speed) % 1 + 1) % 1 * h;
      if (bubble.r < 2) {
        oval(ctx, x, y, bubble.r, bubble.r, '#c4fff582');
        continue;
      }
      ctx.beginPath();
      ctx.arc(x, y, bubble.r, 0, TAU);
      ctx.lineWidth = .65;
      ctx.strokeStyle = '#a1fff474';
      ctx.stroke();
      oval(ctx, x - bubble.r * .25, y - bubble.r * .47, bubble.r * .25, bubble.r * .16, '#ddfff4a5');
    }
  }

  fish(ctx, species, x, y, size, flip = false, tilt = 0, shadow = true) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    if (flip) ctx.scale(-1, 1);
    if (shadow) {
      ctx.shadowColor = '#001827c9';
      ctx.shadowBlur = size * .12;
      ctx.shadowOffsetY = size * .07;
    }
    ctx.drawImage(this.sprites[species], -size / 2, -size * .4, size, size * .8);
    ctx.restore();
  }

  hero(ctx) {
    const w = this.width;
    const h = this.height;
    const size = Math.min(w, h * .55, 475);
    const t = this.reduced ? 0 : this.elapsed;
    const center = h * (h < 620 ? .42 : .425);
    const halo = ctx.createRadialGradient(w * .47, center, 0, w * .47, center, size * .51);
    halo.addColorStop(0, '#4bf4e136');
    halo.addColorStop(.68, '#209ec223');
    halo.addColorStop(1, '#209ec200');
    ctx.fillStyle = halo;
    ctx.fillRect(0, center - size * .51, w, size * 1.02);
    ctx.save();
    ctx.translate(w / 2, center + size * .014);
    ctx.rotate(-.22);
    ctx.strokeStyle = '#afeedf47';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 8]);
    ctx.beginPath();
    ctx.ellipse(0, 0, size * .414, size * .262, 0, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#80f6dc3d';
    ctx.beginPath();
    ctx.ellipse(0, 0, size * .365, size * .211, 0, .22, 2.9);
    ctx.stroke();
    ctx.restore();
    this.fish(ctx, 1, w * .71, center + size * .111 + Math.sin(t * 1.4 + 1.5) * 5, size * .50, true, .19);
    this.fish(ctx, 3, w * .26, center + size * .131 + Math.sin(t * 1.8 + 3) * 6, size * .29, false, -.15);
    this.fish(ctx, 0, w * .45, center - size * .057 + Math.sin(t * 1.5) * 6, size * .62, false, -.17);
    for (const [x, y, radius] of [[.2,-.21,5],[.81,-.15,7],[.11,.02,3],[.55,.25,4],[.89,.1,3]]) {
      const yPx = center + size * y;
      const xPx = w * x;
      ctx.globalAlpha = .7 + .25 * Math.sin(t * 2 + x * 8);
      shape(ctx, `M${xPx - radius} ${yPx}h${radius * 2} M${xPx} ${yPx - radius}v${radius * 2}`, null, PALETTE.foam, 1.3);
    }
    ctx.globalAlpha = 1;
  }

  layout(board) {
    const columns = board[0].length;
    const rows = board.length;
    const { width, height } = this;
    const top = height < 480 ? 170 : 198;
    const bottom = height < 620 ? 70 : 94;
    const available = Math.max(85, height - top - bottom);
    const step = Math.min((width - 20) / (columns + .88), available / (rows + .8), 72);
    const left = (width - columns * step) / 2;
    const y = top + (available - rows * step) / 2;
    return { columns, rows, step, left, top: y };
  }

  cellAt(x, y, board) {
    if (!board.length || !this.width) return null;
    const layout = this.layout(board);
    const column = Math.floor((x - layout.left) / layout.step);
    const row = Math.floor((y - layout.top) / layout.step);
    if (board[row]?.[column] == null) return null;
    return { x: column, y: row };
  }

  pos(cell, layout) {
    return {
      x: layout.left + (cell.x + .5) * layout.step,
      y: layout.top + (cell.y + .5) * layout.step,
    };
  }

  tile(ctx, x, y, step, species, glow) {
    const size = step - clamp(step * .09, 3, 6);
    const left = x - size / 2;
    const top = y - size / 2;
    const corner = clamp(size * .22, 5, 14);
    if (species == null) {
      box(ctx, left, top, size, size, corner, '#143f571d', '#88d4da14');
      return;
    }
    box(ctx, left, top + Math.min(4, size * .085), size, size, corner, '#02192c');
    const colors = glow === 'miss' ? ['#b7657d','#783953']
      : glow ? ['#258487','#185168'] : ['#246984','#0b3958'];
    box(ctx, left, top, size, size, corner, linear(ctx, 0, top, 0, top + size, [[0, colors[0]], [1, colors[1]]]),
      glow === 'miss' ? PALETTE.coral : glow ? PALETTE.mint : '#8cdded73');
    box(ctx, left + 2, top + 2, size - 4, size * .41, corner * .75,
      linear(ctx, 0, top, 0, top + size * .45, [[0, '#d2ffff36'], [1, '#a2eff600']]));
    this.fish(ctx, species, x, y + size * .025, size * .94);
    if (glow) oval(ctx, left + size * .15, top + size * .16, 2, 2, glow === 'miss' ? PALETTE.coral : PALETTE.mint);
  }

  board(ctx, game) {
    const layout = this.layout(game.board);
    const { left, top, step, columns, rows } = layout;
    const pad = step * .42;
    ctx.save();
    const recent = this.effects.findLast(effect => effect.type === 'match' && effect.age < .24);
    if (recent && !this.reduced) {
      const power = (1 - recent.age / .24) * Math.min(recent.combo + 1, 4);
      ctx.translate(Math.sin(recent.age * 100) * power, Math.cos(recent.age * 87) * power * .45);
    }
    box(ctx, left - pad, top - pad, columns * step + pad * 2, rows * step + pad * 2, 19,
      linear(ctx, 0, top - pad, 0, top + rows * step + pad, [[0, '#0b365398'], [1, '#041930d9']]), '#9eeaf63c');
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        const at = this.pos({ x, y }, layout);
        const marked = this.effects.findLast(effect => effect.cells?.some(cell => cell.x === x && cell.y === y));
        const selected = game.selected?.x === x && game.selected?.y === y;
        this.tile(ctx, at.x, at.y, step, game.board[y][x], marked?.type ?? (selected ? 'selected' : null));
      }
    }
    if (this.cursor) {
      const { x, y } = this.pos(this.cursor, layout);
      const side = step - 2;
      box(ctx, x - side / 2, y - side / 2, side, side, 8, '#ffffff08', PALETTE.gold);
    }
    for (const effect of this.effects) this.paintEffect(ctx, effect, layout);
    ctx.restore();
  }

  event(event) {
    if (event.type === 'start') this.effects = [];
    if (event.type === 'match' || event.type === 'shuffle' || event.type === 'hint') {
      this.effects = this.effects.filter(effect => !effect.cells);
    }
    const duration = { match: .92, hint: 2.25, miss: .37, shuffle: .47, win: 1.5 }[event.type];
    if (!duration) return;
    const effect = { ...event, duration, age: 0 };
    if (event.type === 'match' || event.type === 'win') {
      const random = seeded(1 + Math.round(this.elapsed * 1000));
      effect.sparks = Array.from({ length: event.type === 'win' ? 40 : 18 }, (_, index) => ({
        angle: (index + random()) * 2.4, speed: 22 + random() * 91, radius: 1 + random() * 2.9,
      }));
    }
    this.effects.push(effect);
  }

  paintEffect(ctx, effect, layout) {
    const { age, type } = effect;
    if (type === 'shuffle') {
      ctx.globalAlpha = Math.sin(age / effect.duration * Math.PI) * .34;
      box(ctx, layout.left, layout.top, layout.columns * layout.step, layout.rows * layout.step, 12, PALETTE.mint);
      ctx.globalAlpha = 1;
      return;
    }
    if (type !== 'match' && type !== 'win') return;
    const ratio = age / effect.duration;
    const points = effect.path?.map(cell => this.pos(cell, layout));
    ctx.save();
    if (points && age < .38) {
      ctx.globalAlpha = 1 - age / .38;
      ctx.beginPath();
      points.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.lineWidth = 11;
      ctx.strokeStyle = '#51fbd156';
      ctx.stroke();
      ctx.lineWidth = 4;
      ctx.strokeStyle = PALETTE.mint;
      ctx.stroke();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    const last = points?.at(-1) ?? { x: this.width / 2, y: layout.top + layout.rows * layout.step / 2 };
    const color = points ? SPECIES[effect.species].light : PALETTE.gold;
    if (!this.reduced) {
      ctx.globalAlpha = 1 - ratio;
      effect.sparks.forEach(({ angle, speed, radius }, index) => {
        const origin = points ? (index % 2 ? points[0] : last) : last;
        const x = origin.x + Math.cos(angle) * speed * age;
        const y = origin.y + Math.sin(angle) * speed * age - 22 * age;
        oval(ctx, x, y, radius * (1 - ratio * .65), radius * (1 - ratio * .65), index % 3 ? color : PALETTE.foam);
      });
    }
    if (points) {
      const x = clamp(last.x, 58, this.width - 58);
      const y = last.y - 14 - (this.reduced ? 0 : 42 * age);
      const label = effect.combo > 1 ? `+${effect.points}  ×${effect.combo}` : `+${effect.points}`;
      ctx.globalAlpha = Math.min(1, (1 - ratio) * 2.7);
      ctx.font = '900 17px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#05253e';
      ctx.strokeText(label, x, y);
      ctx.fillStyle = effect.combo > 1 ? PALETTE.gold : PALETTE.foam;
      ctx.fillText(label, x, y);
    }
    ctx.restore();
  }

  draw(game, dt) {
    if (!this.width || !this.height) return;
    this.elapsed += dt;
    if (this.backDirty) this.background();
    const ctx = this.ctx;
    ctx.setTransform(this.canvas.width / this.width, 0, 0, this.canvas.height / this.height, 0, 0);
    ctx.drawImage(this.back, 0, 0, this.width, this.height);
    this.ambience(ctx);
    if (game.phase === 'title') {
      this.hero(ctx);
      return;
    }
    if (game.phase !== 'paused') this.effects = this.effects.filter(effect => (effect.age += dt) < effect.duration);
    this.board(ctx, game);
  }
}
