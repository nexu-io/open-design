import { BOARD, FIELD, FONT, INK, SERIF } from './config.js';

const { width: W, height: H } = FIELD;
const { x: BX, y: BY, w: BW, h: BH } = BOARD;
const paths = new Map();
const hitInk = document.createElement('canvas').getContext('2d');
hitInk.lineWidth = 18;
hitInk.lineJoin = 'round';

function path(data) {
  if (!paths.has(data)) paths.set(data, new Path2D(data));
  return paths.get(data);
}

function gradient(ctx, x, y, endX, endY, colors) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function box(ctx, x, y, w, h, radius, fill, outline) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function disk(ctx, x, y, radius, fill, outline) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.stroke();
  }
}

function ink(ctx, data, fill, outline, width = 1) {
  const shape = path(data);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(shape);
  }
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = width;
    ctx.stroke(shape);
  }
}

function label(ctx, text, x, y, size, color, family = FONT, weight = 700) {
  ctx.font = `${weight} ${size}px ${family}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function diamond(ctx, x, y, radius, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = fill;
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
  ctx.restore();
}

function mountMark(ctx, x, y, turn = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ink(ctx, 'M0 19V6Q0 0 6 0H19M5 15V7Q5 5 8 5H15', null, '#af8455', 1);
  ctx.restore();
}

function background(ctx, image, hasImage) {
  ctx.fillStyle = gradient(ctx, 0, 0, W, H, ['#224d42', '#092b25', '#081b19']);
  ctx.fillRect(0, 0, W, H);
  if (hasImage) {
    const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.globalAlpha = .36;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient(ctx, 0, 0, W, H, ['#081f1ada', '#24554cd4', '#061c18f7']);
    ctx.fillRect(0, 0, W, H);
  }

  const halo = ctx.createRadialGradient(195, 315, 0, 195, 315, 308);
  halo.addColorStop(0, '#96cd9185');
  halo.addColorStop(.55, '#74a98424');
  halo.addColorStop(1, '#315f5100');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.strokeStyle = '#d1e8bd1b';
  ctx.lineWidth = 1;
  for (let i = 0; i < 10; i++) {
    ctx.beginPath();
    ctx.ellipse(190, 326, 215 + i * 15, 83 + i * 13, -.56, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let row = 0; row < 41; row++) {
    for (let column = 0; column < 24; column++) {
      ctx.fillStyle = (row + column) % 4 ? '#e7fbd517' : '#00000029';
      ctx.fillRect(9 + column * 16 + (row % 2) * 3, 16 + row * 16, 1, 1);
    }
  }
  ctx.restore();
}

function titleArtwork(ctx, time) {
  const y = 332 + Math.sin(time * 1.14) * 3;
  ctx.save();
  ctx.translate(195, y);
  ctx.lineWidth = 1;
  disk(ctx, 0, 0, 109, '#092a2466', '#d6bf8378');
  disk(ctx, 0, 0, 100, null, '#e1c89532');
  ctx.setLineDash([2, 7]);
  disk(ctx, 0, 0, 120, null, '#e7ce9862');
  ctx.setLineDash([]);
  for (let index = 0; index < 8; index++) {
    const angle = index * Math.PI / 4;
    diamond(ctx, Math.cos(angle) * 110, Math.sin(angle) * 110, 2.5, '#eec583');
  }
  ctx.save();
  ctx.rotate(-.095);
  ctx.shadowColor = '#001410c9';
  ctx.shadowBlur = 27;
  ctx.shadowOffsetY = 14;
  box(ctx, -78, -78, 156, 156, 15, gradient(ctx, 0, -78, 0, 83, ['#f6e5bb', '#ddbd83', '#bc8a54']), '#f7dda2');
  ctx.shadowColor = 'transparent';
  box(ctx, -70, -70, 140, 140, 10, '#e9cb9300', '#91653a72');
  mountMark(ctx, -64, -64);
  mountMark(ctx, 64, -64, Math.PI / 2);
  mountMark(ctx, 64, 64, Math.PI);
  mountMark(ctx, -64, 64, -Math.PI / 2);
  ctx.setLineDash([3, 5]);
  ink(ctx, 'M0 -62V62M-62 0H62M-53 -53L53 53M53 -53L-53 53', null, '#ae805053');
  ctx.setLineDash([]);
  label(ctx, '字', 0, 5, 106, '#f7deaa8c', SERIF, 900);
  label(ctx, '字', 0, 2, 106, '#193a2d', SERIF, 900);
  box(ctx, 42, 40, 19, 20, 3, '#a13d30');
  label(ctx, '印', 51.5, 51, 11, '#ffe4ae', SERIF);
  ctx.restore();

  for (const glyph of [
    { text: '拆', x: -100, y: -41 + Math.sin(time * 1.7) * 3, rotation: -.18, top: '#4f7867', bottom: '#234d41', edge: '#a6b889' },
    { text: '谜', x: 103, y: 38 + Math.cos(time * 1.6) * 4, rotation: .19, top: '#c27155', bottom: '#8c3f34', edge: '#ed9e72' },
  ]) {
    ctx.save();
    ctx.translate(glyph.x, glyph.y);
    ctx.rotate(glyph.rotation);
    ctx.shadowColor = '#001310b0';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 7;
    box(ctx, -25, -25, 50, 50, 9, gradient(ctx, 0, -25, 0, 25, [glyph.top, glyph.bottom]), glyph.edge);
    ctx.shadowColor = 'transparent';
    box(ctx, -20, -20, 40, 40, 6, '#00000000', '#fff2ba42');
    label(ctx, glyph.text, 0, 1, 26, '#fbe1aa', SERIF);
    ctx.restore();
  }
  ctx.restore();
}

function itemState(game, item, ui) {
  return {
    found: game.found.includes(item.id),
    hint: game.hinted === item.id,
    focus: ui.focus === item.id,
    miss: ui.miss === item.id,
  };
}

function outlineFor(state) {
  if (state.miss) return INK.coral;
  if (state.focus || state.hint) return '#ffedab';
  return state.found ? '#c3edaf' : null;
}

function drawTile(ctx, item, state) {
  const { x, y } = item;
  ctx.save();
  ctx.shadowColor = '#4f311557';
  ctx.shadowOffsetY = 6;
  ctx.shadowBlur = 11;
  const colors = state.found ? ['#bde1b1', '#77b294'] : state.miss ? ['#f8c297', '#dc9278'] : ['#fff1ce', '#e8c68c'];
  box(ctx, x - 42, y - 48, 84, 95, 13, gradient(ctx, x, y - 48, x, y + 48, colors), '#8d643c98');
  ctx.shadowColor = 'transparent';
  box(ctx, x - 37, y - 43, 74, 84, 9, '#ffffff00', outlineFor(state) || '#fff8e180');
  label(ctx, item.glyph, x, y - 1, 49, state.found ? '#144b40' : INK.darkInk, SERIF, 800);
  if (state.found) {
    disk(ctx, x + 29, y - 34, 8, '#235d47');
    ink(ctx, `M${x + 25} ${y - 34}l3 3 5 -6`, null, '#e7f1c5', 1.5);
  } else {
    diamond(ctx, x, y + 31, 1.65, '#98704c');
  }
  ctx.restore();
}

function strokeArtwork(ctx, stage, game, ui) {
  ctx.save();
  ctx.setLineDash([4, 6]);
  ink(ctx, 'M57 31H287V241H57ZM172 31V241M57 136H287M57 31L287 241M287 31L57 241', null, '#9c714d65');
  ctx.setLineDash([]);
  for (const item of stage.items) {
    const state = itemState(game, item, ui);
    ctx.save();
    ctx.shadowColor = '#47291d51';
    ctx.shadowOffsetY = 3;
    ctx.shadowBlur = 4;
    const color = state.miss ? '#ae4531' : state.hint ? '#91632b' : gradient(ctx, 60, 40, 280, 220, ['#305d46', '#142f27']);
    ink(ctx, item.path, state.found ? '#59817125' : color);
    ctx.shadowColor = 'transparent';
    const outline = outlineFor(state);
    if (outline) ink(ctx, item.path, null, outline, state.found ? 1.5 : 3);
    ctx.restore();
  }
  ctx.restore();
}

function sceneBackdrop(ctx, theme) {
  const sky = theme === 'dusk' ? ['#73698b', '#d6a69d', '#f9d6a3'] :
    theme === 'rain' ? ['#698e90', '#a9bbaa', '#e2d4ab'] : ['#81b3a0', '#c5d5a0', '#f8dfac'];
  ctx.fillStyle = gradient(ctx, 0, 12, 0, 166, sky);
  ctx.fillRect(0, 0, BW, BH);
  ink(ctx, 'M0 117L44 86Q59 70 71 81L122 113L190 67Q209 57 228 80L284 109L323 80L344 90V170H0Z', '#829684');
  ink(ctx, 'M0 132L46 112Q64 107 92 130L117 136L189 99Q210 87 234 105L274 133Q313 103 344 112V169H0Z', '#6f8d75');
  ink(ctx, 'M0 144Q55 136 95 149Q149 161 185 141Q255 119 344 147V273H0Z',
    gradient(ctx, 0, 135, 0, BH, ['#70967b', '#426e5e', '#254f48']));
  ink(ctx, 'M0 154Q53 137 122 153L87 181L0 201ZM344 140Q302 143 266 175Q250 204 286 245L344 273Z', '#728b57');
  ink(ctx, 'M0 162Q57 144 94 154M285 172Q308 153 344 151', null, '#c5ba80', 2);
  for (let i = 0; i < 16; i++) {
    const x = 24 + (i * 79) % 295;
    const y = 153 + (i * 27) % 105;
    ink(ctx, `M${x} ${y}q12 -2 24 0m-8 4h10`, null, '#e0ebaf59');
  }
  for (const [x, y] of [[23, 167], [48, 163], [313, 197], [322, 217], [31, 230], [306, 239]]) {
    ctx.save();
    ctx.translate(x, y);
    ink(ctx, 'M0 0q-3 -12 -10 -15m10 15Q1 -16 8 -22M1 0q8 -10 14 -10', null, '#254b3b', 2);
    ctx.restore();
  }
}

function drawObject(ctx, id) {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  switch (id) {
    case 'rain':
    case 'cloud':
      ink(ctx, 'M-29 5Q-34 -9 -20 -13Q-19 -25 -6 -25Q6 -26 11 -15Q28 -19 30 -5Q33 9 17 11H-20Q-29 10 -29 5Z',
        id === 'rain' ? '#d7dfd1' : '#fcf2c8', '#4c6d68', 1.4);
      ink(ctx, 'M-22 -8Q-20 -14 -12 -14Q-7 -23 3 -18', null, '#fff7d7', 2);
      if (id === 'rain') ink(ctx, 'M-18 15l-5 9m16 -9l-5 9m16 -9l-5 9m16 -9l-5 9m16 -9l-5 9', null, '#f3e1ad', 2.4);
      break;
    case 'sun':
    case 'moon': {
      const sun = id === 'sun';
      disk(ctx, 0, 0, 28, sun ? '#f9d69445' : '#fff0cc2e');
      disk(ctx, 0, 0, 20, sun ? '#ffdc89' : '#f3eaca', '#ffffe896');
      if (sun) {
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          diamond(ctx, Math.cos(angle) * 27, Math.sin(angle) * 27, 1.5, '#ffe9b9');
        }
      } else {
        disk(ctx, -7, -2, 4, '#d6c8af');
        disk(ctx, 5, 8, 5, '#d6c8af');
        disk(ctx, 6, -9, 2, '#d6c8af');
      }
      break;
    }
    case 'path':
      ink(ctx, 'M-24 24Q-9 3 8 -9L25 -18L25 -8Q2 3 -7 24Z', '#b8ac84');
      ink(ctx, 'M-27 15L-7 12L-2 22L-20 26ZM-15 5L2 -1L8 6L-8 12ZM0 -6L14 -13L19 -7L6 0ZM16 -15L25 -21L29 -16L21 -10Z', '#efe0b2', '#6d745c');
      break;
    case 'lotus':
      ink(ctx, 'M-29 11Q-21 -4 3 2L-2 7L25 9Q19 23 -5 23Q-25 23 -29 11Z', '#95ae73', '#37594a');
      ink(ctx, 'M-3 7V-4M-16 16Q-6 14 18 12', null, '#487653', 1.5);
      ink(ctx, 'M-1 3Q-16 5 -22 -14Q-12 -13 -7 -8Q-10 -18 -1 -29Q10 -21 8 -10Q14 -17 23 -18Q19 1 -1 3Z', '#e6a19e', '#8b5260', 1.5);
      ink(ctx, 'M-1 1Q-10 -4 -13 -14Q-4 -13 0 -7Q5 -16 13 -16Q9 -3 -1 1Z', '#f9c7ae');
      disk(ctx, 0, -7, 3, '#f9da8e');
      break;
    case 'fish':
      ink(ctx, 'M-14 -1L-28 -9L-27 11L-12 5Q9 19 26 1Q11 -17 -14 -1Z', '#ca7857', '#633e3a', 1.5);
      ink(ctx, 'M-10 -2Q6 -8 19 -1M8 -7Q5 2 11 10', null, '#f2b484', 1.5);
      disk(ctx, 18, 1, 2, '#293a32');
      break;
    case 'heron':
      ink(ctx, 'M-5 9L-9 26L0 26M4 8L4 23L15 21', null, '#513e44', 2);
      ink(ctx, 'M-25 6Q-15 4 -11 -5Q-1 -12 10 -5Q13 -7 7 -14Q2 -25 16 -26Q22 -27 26 -22L33 -18L23 -17Q18 -17 19 -12Q29 14 7 14H-10Z', '#fbedd2', '#6c7272', 1.3);
      ink(ctx, 'M-16 6Q2 -3 8 4Q0 12 -16 10Z', '#a9aca6');
      disk(ctx, 22, -22, 1.4, '#303532');
      break;
    case 'deer':
      ink(ctx, 'M-21 4L-24 26M-10 6L-12 25m22 -22l-1 23m9 -26l4 22M16 -15l-8 -10m7 7l1 -10m4 13l7 -11m-2 5l7 -2',
        null, '#4a4737', 2.6);
      ink(ctx, 'M-25 -5Q-20 -15 -4 -9L8 -6L13 -16Q20 -22 28 -13L32 -9L24 -5L19 -6L16 5Q2 14 -14 8Q-22 8 -25 -5Z', '#d2a471', '#684b42', 1.5);
      ink(ctx, 'M-22 -7l-9 -5 5 11Z', '#f0c285');
      for (const [x, y] of [[-15, -4], [-7, -4], [-11, 1], [0, 0]]) disk(ctx, x, y, 1.6, '#fae6ab');
      disk(ctx, 24, -13, 1.4, '#3b3833');
      break;
    case 'water':
      ink(ctx, 'M-28 -9Q-21 -19 -14 -9T0 -9T14 -9T28 -9M-28 1Q-21 -9 -14 1T0 1T14 1T28 1M-22 11Q-15 1 -8 11T6 11T20 11',
        null, '#caefcf', 3);
      break;
    case 'flute':
      ctx.rotate(-.56);
      box(ctx, -31, -6, 62, 12, 4, '#d7b76d', '#4d5f42');
      ink(ctx, 'M-26 -3H26M-24 -6V6m48 -12V6M-15 5q0 13 -5 19m5 -15q8 7 5 15', null, '#faf0a4', 1.5);
      for (const x of [-12, -4, 4, 12, 20]) disk(ctx, x, 0, 2.2, '#524735');
      break;
  }
}

function sceneArtwork(ctx, stage, game, ui) {
  sceneBackdrop(ctx, stage.theme);
  for (const item of stage.items) {
    const state = itemState(game, item, ui);
    ctx.save();
    ctx.translate(item.x, item.y);
    const outline = outlineFor(state);
    if (outline) {
      ctx.lineWidth = 1.5;
      disk(ctx, 0, 0, 34, '#173e394d', outline);
    }
    drawObject(ctx, item.id);
    ctx.restore();
    if (state.found) {
      disk(ctx, item.x + 24, item.y - 23, 9, '#215a42', '#e0f0b7');
      ink(ctx, `M${item.x + 20} ${item.y - 23}l3 3 5 -6`, null, '#f5f3c9', 1.6);
    }
  }
}

function boardArtwork(ctx, game, ui) {
  const stage = game.stage;
  ctx.save();
  ctx.translate(BX, BY);
  ctx.shadowColor = '#001310a8';
  ctx.shadowOffsetY = 10;
  ctx.shadowBlur = 22;
  box(ctx, 0, 0, BW, BH, 18, gradient(ctx, 0, 0, 310, 270, [INK.paper, '#e7c991', INK.darkPaper]), '#eed09a');
  ctx.shadowColor = 'transparent';
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(6, 6, BW - 12, BH - 12, 13);
  ctx.clip();
  if (stage.type === 'scene') {
    sceneArtwork(ctx, stage, game, ui);
  } else {
    for (let i = 0; i < 170; i++) {
      disk(ctx, 9 + (i * 79) % 326, 9 + (i * 41) % 254, i % 4 ? .5 : 1, '#66432224');
    }
    if (stage.type === 'tiles') {
      for (const item of stage.items) drawTile(ctx, item, itemState(game, item, ui));
    } else {
      strokeArtwork(ctx, stage, game, ui);
    }
  }
  ctx.restore();
  box(ctx, 6, 6, BW - 12, BH - 12, 13, '#ffffff00', '#815e3b73');
  mountMark(ctx, 13, 13);
  mountMark(ctx, BW - 13, 13, Math.PI / 2);
  mountMark(ctx, BW - 13, BH - 13, Math.PI);
  mountMark(ctx, 13, BH - 13, -Math.PI / 2);
  ctx.restore();
}

export function targetAt(stage, x, y) {
  x -= BX;
  y -= BY;
  if (stage.type === 'strokes') {
    const strokes = [...stage.items].sort((a, b) => b.priority - a.priority);
    return (strokes.find((item) => hitInk.isPointInPath(path(item.path), x, y)) ||
      strokes.find((item) => hitInk.isPointInStroke(path(item.path), x, y)))?.id;
  }
  const candidates = stage.items.filter((item) => Math.abs(x - item.x) <= (item.w || 84) / 2 &&
    Math.abs(y - item.y) <= (item.h || 96) / 2);
  candidates.sort((a, b) => (b.priority || 0) - (a.priority || 0) ||
    Math.hypot(x - a.x, y - a.y) - Math.hypot(x - b.x, y - b.y));
  return candidates[0]?.id;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.image = new Image();
    this.source = document.createElement('canvas');
    this.sourceCtx = this.source.getContext('2d');
    this.image.addEventListener('load', () => this.refreshBackdrop());
    this.image.src = './assets/bg.jpg';
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.particles = [];
    this.popups = [];
    this.time = 0;
    this.shake = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 3);
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (width === this.canvas.width && height === this.canvas.height && this.source.width === width) return;
    this.canvas.width = this.source.width = width;
    this.canvas.height = this.source.height = height;
    this.refreshBackdrop();
  }

  refreshBackdrop() {
    this.sourceCtx.setTransform(this.source.width / W, 0, 0, this.source.height / H, 0, 0);
    background(this.sourceCtx, this.image, this.image.complete && this.image.naturalWidth > 0);
  }

  clearEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  burst(item, event) {
    const x = BX + item.x;
    const y = BY + item.y;
    const good = event.kind === 'hit';
    if (!good && !this.motion.matches) this.shake = .23;
    if (good) this.popups.push({ x, y: y - 18, life: .95, points: event.points, combo: event.combo });
    if (this.motion.matches) return;
    for (let i = 0; i < (good ? 20 : 9); i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 38 + Math.random() * 135;
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 50,
        life: .35 + Math.random() * .3, size: 1 + Math.random() * 3,
        color: good ? [INK.gold, '#fef2b8', '#75cd99'][i % 3] : INK.coral,
      });
    }
  }

  draw(game, ui, dt) {
    const { ctx } = this;
    this.time += dt;
    const time = this.motion.matches ? 0 : this.time;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.drawImage(this.source, 0, 0, W, H);
    if (game.phase === 'title') {
      titleArtwork(ctx, time);
      if (!this.motion.matches) {
        for (let i = 0; i < 18; i++) {
          const x = 46 + (i * 137) % 298 + Math.sin(time * .8 + i) * 6;
          const y = 222 + (i * 37 - time * (7 + (i % 3) * 4) % 220 + 220) % 220;
          ctx.globalAlpha = .24 + Math.abs(Math.sin(time + i)) * .58;
          diamond(ctx, x, y, i % 6 ? 1 : 2, '#f3e1a1');
        }
        ctx.globalAlpha = 1;
      }
      return;
    }

    ctx.save();
    if (this.shake > 0) ctx.translate(Math.sin(time * 108) * 20 * this.shake, 0);
    boardArtwork(ctx, game, ui);
    ctx.restore();
    if (game.phase === 'paused') return;
    this.shake = Math.max(0, this.shake - dt);
    for (const particle of this.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 238 * dt;
      ctx.globalAlpha = Math.min(1, Math.max(0, particle.life * 3));
      diamond(ctx, particle.x, particle.y, particle.size, particle.color);
    }
    this.particles = this.particles.filter((particle) => particle.life > 0);
    for (const popup of this.popups) {
      popup.life -= dt;
      if (!this.motion.matches) popup.y -= dt * 55;
      ctx.globalAlpha = Math.min(1, Math.max(0, popup.life * 3));
      const x = Math.max(60, Math.min(popup.x, W - 60));
      box(ctx, x - 43, popup.y - 13, 86, 26, 11, '#143e34', '#dec28d');
      const text = popup.combo > 1 ? `+${popup.points}  ×${popup.combo}` : `+${popup.points}`;
      label(ctx, text, x, popup.y + .5, 13, '#ffe4a9');
    }
    this.popups = this.popups.filter((popup) => popup.life > 0);
    ctx.globalAlpha = 1;
  }
}
