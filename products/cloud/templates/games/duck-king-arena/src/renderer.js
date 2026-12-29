import { PLAYER, VIEW } from './config.js';

const { width, height } = VIEW;
const ink = '#25313c';

function ellipse(ctx, x, y, rx, ry, color, outline, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
}

function shape(ctx, points, color, outline, weight = 2.5) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) {
    if (point.length === 2) ctx.lineTo(...point);
    else ctx.bezierCurveTo(...point);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
}

function shade(ctx, top, bottom, colors) {
  const gradient = ctx.createLinearGradient(0, top, 0, bottom);
  colors.forEach((value, index) => gradient.addColorStop(index / (colors.length - 1), value));
  return gradient;
}

function line(ctx, points, color, weight) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) {
    if (point.length === 2) ctx.lineTo(...point);
    else ctx.bezierCurveTo(...point);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.stroke();
}

function paintBackdrop(ctx, image) {
  ctx.fillStyle = shade(ctx, 0, height, ['#235e71', '#a3dcd0', '#23564c']);
  ctx.fillRect(0, 0, width, height);
  if (image) {
    const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
  }
  ctx.fillStyle = shade(ctx, 0, height, ['#102839ab', '#15434b42', '#173e3d03', '#0c363b7a']);
  ctx.fillRect(0, 0, width, height);
  shape(ctx, [[0, 363], [87, 345, 129, 352, 199, 372], [290, 393, 367, 328, 450, 348], [450, 800], [0, 800]],
    shade(ctx, 345, 750, ['#7dc0a4', '#317f7a', '#1a5b63', '#123940']));
  shape(ctx, [[0, 419], [104, 384, 113, 439, 203, 423], [290, 407, 380, 384, 450, 434], [450, 800], [0, 800]],
    shade(ctx, 399, 800, ['#479996', '#267782', '#153c4b']));
  for (let i = 0; i < 7; i++) {
    const side = i % 2 ? 1 : -1;
    const x = 225 + side * (159 + i * 5);
    const y = 389 + i * 14;
    for (let stalk = -1; stalk <= 1; stalk++) {
      const tip = x + stalk * 9;
      line(ctx, [[x, y + 17], [x, y, tip, y - 7, tip, y - 25]], '#386d58', 2.6);
      ellipse(ctx, tip, y - 23, 3, 9, '#895b44', undefined, stalk * .22);
    }
  }
}

function crown(ctx, x, y, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  shape(ctx, [[-31, -6], [-36, -31], [-17, -19], [0, -38], [17, -19], [36, -31], [31, -6]],
    shade(ctx, -38, -5, ['#fff4a8', '#ffc54e', '#d4812b']), '#864829');
  for (const [tip, tipY] of [[-36, -31], [0, -38], [36, -31]]) ellipse(ctx, tip, tipY, 4.5, 4.5, '#fff3a4', '#864829');
  line(ctx, [[-29, -9], [29, -9]], '#fff5b5', 2);
  shape(ctx, [[0, -24], [7, -17], [0, -10], [-7, -17]], '#e76163', '#8d4346', 1.5);
  ctx.restore();
}

function stageBanner(ctx, stage, number) {
  line(ctx, [[0, 178], [115, 248, 329, 248, 450, 178]], '#265456', 2);
  for (let i = 0; i < 13; i++) {
    const x = 8 + i * 35;
    const y = 180 + 48 * Math.sin(Math.PI * x / width);
    const slope = .32 * (1 - x / 225);
    const colors = i % 2 ? ['#ffdd88', '#c47d41'] : ['#d9ecab', stage.trim];
    shape(ctx, [[x, y], [x + 21, y + slope * 21], [x + 11, y + 23]], shade(ctx, y, y + 24, colors), '#355758', 1);
  }
  ctx.save();
  ctx.translate(225, 268);
  ctx.shadowBlur = 12;
  ctx.shadowColor = '#18364050';
  shape(ctx, [[-97, -22], [97, -22], [107, 0], [97, 22], [-97, 22], [-107, 0]],
    shade(ctx, -22, 22, ['#366862', '#19454c']), '#e9c580', 2);
  ctx.shadowBlur = 0;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffdb85';
  ctx.font = '750 10px system-ui';
  ctx.fillText('R I N G   ' + String(number).padStart(2, '0'), 0, -4);
  ctx.fillStyle = '#fff1ca';
  ctx.font = '850 17px system-ui';
  ctx.fillText(stage.title, 0, 14);
  ctx.restore();
}

function dock(ctx) {
  ellipse(ctx, 225, 509, 208, 55, '#103e476b');
  ellipse(ctx, 225, 493, 201, 55, shade(ctx, 457, 553, ['#97634a', '#543b3b', '#25414a']), '#1d3e44');
  ellipse(ctx, 225, 472, 202, 58, shade(ctx, 410, 530, ['#f9d892', '#c99261', '#94604c']), '#624f44');
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 9; i++) {
    const y = 420 + i * 13;
    line(ctx, [[18, y], [430, y]], '#865b4b89', 1.5);
    line(ctx, [[18, y + 2], [430, y + 2]], '#ffe8a86b', 1);
    for (let j = 0; j < 3; j++) {
      const x = 73 + j * 138 + Math.sin(i * 4.1 + j) * 45;
      line(ctx, [[x, y + 3], [x + 11, y + 9, x + 37, y - 1, x + 53, y + 5]], '#6d51433c', 1.2);
    }
  }
  ctx.restore();
  ctx.beginPath();
  ctx.ellipse(225, 472, 175, 46, 0, 0, Math.PI * 2);
  ctx.strokeStyle = '#fff1bc75';
  ctx.lineWidth = 2;
  ctx.stroke();
  crown(ctx, 225, 497, .64);
  for (const x of [51, 399]) {
    line(ctx, [[x, 478], [x, 521]], '#553c39', 12);
    line(ctx, [[x - 3, 482], [x - 3, 521]], '#9e6b4f', 3);
    ellipse(ctx, x, 478, 6, 3.5, '#e8b878', '#714938');
    line(ctx, [[x - 7, 496], [x + 7, 495]], '#efd28e', 3);
    line(ctx, [[x - 7, 500], [x + 7, 499]], '#b08c57', 3);
  }
}

function hat(ctx, kind, trim) {
  switch (kind) {
    case 'crown': crown(ctx, 14, -115, .71); break;
    case 'leaf':
      shape(ctx, [[9, -116], [-16, -120, -16, -143, -27, -143], [0, -150, 29, -134, 9, -116]],
        shade(ctx, -148, -114, ['#e0ed86', '#5d9f50']), ink);
      line(ctx, [[10, -117], [-14, -139]], '#3f7953', 2);
      break;
    case 'cap':
    case 'sailor':
    case 'admiral':
      shape(ctx, [[-10, -115], [-13, -128], [4, -143, 22, -144, 34, -126], [39, -115]],
        shade(ctx, -144, -115, [kind === 'sailor' ? '#ecfbf9' : '#d2b47d', trim]), ink);
      shape(ctx, [[-11, -116], [35, -121], [66, -110, 45, -105, 32, -111]], trim, ink);
      ellipse(ctx, 20, -126, 4, 4, '#ffdc7a');
      break;
    case 'goggles':
      line(ctx, [[-11, -115], [40, -119]], trim, 8);
      for (const x of [17, 38]) {
        ellipse(ctx, x, -118, 10, 8, '#d7a55f', ink);
        ellipse(ctx, x + 1, -119, 6, 5, '#8adee9', '#4b6391');
      }
      break;
    case 'bubble':
      ellipse(ctx, 16, -123, 19, 15, shade(ctx, -138, -108, ['#e8fbff', '#c1b3f4', '#a87dce']), ink);
      ellipse(ctx, 10, -130, 8, 3, '#fff9ff', undefined, -.45);
      break;
    case 'wrench':
      shape(ctx, [[-4, -116], [5, -136], [3, -145], [15, -152], [14, -142], [25, -139], [31, -148],
        [34, -138], [23, -130], [16, -115]], shade(ctx, -152, -115, ['#f2f5df', '#6e98a3']), ink);
      break;
    case 'pepper':
      shape(ctx, [[-9, -118], [3, -138, 32, -142, 39, -123], [31, -105, 6, -111, -9, -118]],
        shade(ctx, -139, -111, ['#ffd084', '#dc594c', '#a63348']), ink);
      line(ctx, [[30, -132], [39, -133, 45, -140, 42, -145]], '#5e8b51', 4);
      break;
    case 'moon':
      shape(ctx, [[22, -117], [2, -117, -8, -140, 17, -149], [7, -134, 19, -124, 33, -132],
        [32, -123, 27, -117, 22, -117]], shade(ctx, -149, -117, ['#fff5a7', '#edaf5b']), ink);
      break;
  }
}

function duck(ctx, { x, y, direction, colors, trim, headgear, gear, lean, bob, flash, guard, down }) {
  ellipse(ctx, x, y + 3, down ? 49 : 55, 12, '#45383658');
  ctx.save();
  ctx.translate(x, y + bob);
  ctx.scale(direction, 1);
  ctx.rotate(lean + (down ? -.25 : 0));
  if (down) ctx.translate(0, 17);
  const feather = shade(ctx, -120, -21, flash ? ['#fff9df', '#fff2bc', colors[2]] : colors);
  const orange = shade(ctx, -91, -5, ['#ffe180', '#ffb047', '#df722c']);
  for (const fx of [-25, 15]) {
    shape(ctx, [[fx - 10, -11], [fx + 1, -20], [fx + 15, -15], [fx + 27, -4], [fx + 17, 2, fx - 3, 4, fx - 14, -1]], orange, ink);
    line(ctx, [[fx + 15, -4], [fx + 21, 0]], '#a95528', 1.6);
  }
  shape(ctx, [[-46, -56], [-64, -58, -70, -76, -68, -80], [-58, -75, -48, -75, -39, -73],
    [-18, -76, 36, -79, 46, -50], [61, -15, 30, -8, -3, -8], [-37, -9, -58, -27, -46, -56]], feather, ink, 3);
  shape(ctx, [[-25, -23], [-8, -13, 29, -12, 42, -26], [53, -40, 44, -50, 31, -52],
    [9, -49, 13, -29, -25, -23]], '#fff3b54f');
  shape(ctx, [[-16, -78], [-32, -112, -9, -131, 17, -130], [42, -130, 56, -112, 53, -90],
    [52, -69, 36, -62, 16, -64], [-2, -62, -12, -67, -16, -78]], feather, ink, 3);
  ellipse(ctx, 2, -116, 14, 5, '#fff9ddaa', undefined, -.48);
  if (headgear) {
    hat(ctx, headgear, trim);
  } else {
    shape(ctx, [[-17, -106], [-3, -104, 22, -111, 49, -116], [51, -107], [30, -99, 2, -96, -17, -98]],
      shade(ctx, -119, -97, ['#f77967', trim, '#812d3e']), ink);
    shape(ctx, [[-14, -105], [-30, -105, -43, -119, -45, -122], [-23, -122, -15, -111, -9, -108]], trim, ink);
    shape(ctx, [[-16, -103], [-25, -106, -35, -102, -43, -88], [-27, -91, -20, -95, -12, -97]], '#dc554d', ink);
  }
  ellipse(ctx, 35, -92, 12, 14, '#fff7d8', ink);
  ellipse(ctx, 39, -91, 5.4, 8.5, '#22313b');
  ellipse(ctx, 40, -94, 2.3, 2.5, '#fff7df');
  line(ctx, [[24, -108], [33, -111], [45, -105]], ink, 3.2);
  ellipse(ctx, 21, -77, 7, 3.5, '#fa968084');
  shape(ctx, [[44, -82], [56, -83, 67, -88, 72, -79], [78, -70, 62, -63, 50, -68], [40, -69, 37, -76, 44, -82]], orange, ink);
  line(ctx, [[47, -75], [66, -71, 69, -77, 72, -77]], '#a85437', 2);
  ellipse(ctx, 57, -80, 2, 1.2, '#964c39');
  shape(ctx, [[-42, -44], [-27, -53, -4, -52, 6, -38], [-2, -23, -26, -21, -38, -31],
    [-43, -35, -45, -39, -42, -44]], shade(ctx, -53, -23, [colors[0], colors[1], colors[2]]), ink);
  line(ctx, [[-31, -35], [-18, -29, -10, -30, -5, -34]], '#fff3ca8a', 2);
  if (gear) {
    ellipse(ctx, 0, -34, 14 + gear, 12 + gear * .6, shade(ctx, -51, -19, ['#ffe7a6', '#c99860', '#8e5a53']), ink);
    shape(ctx, [[0, -44], [7, -34], [0, -24], [-7, -34]], trim, '#704849', 1.5);
    ellipse(ctx, -8, -42, 2.4, 1.5, '#fff4c6');
  }
  ctx.restore();
  if (guard) {
    ctx.save();
    ctx.globalAlpha = .78;
    ellipse(ctx, x, y - 60, 70, 76, '#8ae7e928', '#bafaec');
    ctx.globalAlpha = .22;
    ellipse(ctx, x - 3, y - 62, 76, 82, '#7ee8e91a', '#d5ffed');
    ctx.restore();
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = width;
    this.backdrop.height = height;
    const backgroundCtx = this.backdrop.getContext('2d');
    paintBackdrop(backgroundCtx);
    const image = new Image();
    image.onload = () => paintBackdrop(backgroundCtx, image);
    image.src = './assets/bg.jpg';
    this.time = 0;
    this.shake = 0;
    this.fx = [];
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  event({ type, damage, combo }, game) {
    if (type === 'start') {
      this.fx = [];
      this.shake = 0;
      return;
    }
    const event = {
      hit: [game.rivalX, 400, '#ffdf83', '−' + damage, 12],
      burst: [game.rivalX, 400, '#fff0a4', 'BURST  −' + damage, 31],
      hurt: [game.x, 400, '#ffa386', '−' + damage, 14],
      block: [game.x, 413, '#a9ffee', 'GUARDED', 16],
      train: [game.x, 401, '#bcfac0', '+ POWER', 12],
      gear: [game.x, 401, '#ffe28a', 'GEAR UP', 20],
      win: [225, 369, '#ffe699', '', 44],
    }[type];
    if (!event) return;
    const [x, y, color, word, count] = event;
    if (!this.reduced) this.shake = type === 'burst' ? 10 : ['hit', 'hurt', 'block'].includes(type) ? 4 : this.shake;
    if (word) this.fx.push({ x, y: y - 20, dx: 0, dy: -48, life: .65, age: 0, color, word });
    if (combo >= 3) this.fx.push({ x, y: y + 17, dx: 0, dy: -29, life: .55, age: 0, color: '#fff1b1', word: combo + '× COMBO', small: true });
    for (let i = 0; i < (this.reduced ? Math.ceil(count / 3) : count); i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 35 + Math.random() * 200;
      this.fx.push({ x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed - 34,
        life: .28 + Math.random() * .54, age: 0, size: 2 + Math.random() * 4, color });
    }
  }

  ambient(ctx, t) {
    for (let i = 0; i < 18; i++) {
      const x = (39 + i * 59 + t * (3 + i % 4)) % 480 - 15;
      const y = 364 + (i * 29) % 260 + 4 * Math.sin(t + i);
      if (y > 429 && y < 526 && x > 27 && x < 423) continue;
      const shine = .15 + .35 * (1 + Math.sin(t * 2 + i)) / 2;
      ellipse(ctx, x, y, 8 + i % 9, 1.45, 'rgba(218, 255, 202,' + shine + ')');
    }
    for (let i = 0; i < 12; i++) {
      const x = (i * 79 + 11) % 450 + 4 * Math.sin(t * .8 + i);
      const y = 245 + i * 29 % 320 + 8 * Math.cos(t * .65 + i);
      ctx.globalAlpha = .22 + .5 * (1 + Math.sin(t * 1.6 + i)) / 2;
      ellipse(ctx, x, y, 1.3 + i % 3 / 2, 1.3 + i % 3 / 2, '#fff8b5');
    }
    ctx.globalAlpha = 1;
  }

  effects(ctx, dt) {
    for (const item of this.fx) {
      item.age += dt;
      item.x += item.dx * dt;
      item.y += item.dy * dt;
      if (!item.word) item.dy += 235 * dt;
      ctx.globalAlpha = Math.max(0, 1 - item.age / item.life);
      if (item.word) {
        ctx.font = '950 ' + (item.small ? 16 : 23) + 'px system-ui';
        ctx.textAlign = 'center';
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#263139';
        ctx.strokeText(item.word, item.x, item.y);
        ctx.fillStyle = item.color;
        ctx.fillText(item.word, item.x, item.y);
      } else {
        shape(ctx, [[item.x, item.y - item.size * 1.5], [item.x + item.size, item.y],
          [item.x, item.y + item.size * 1.5], [item.x - item.size, item.y]], item.color);
      }
    }
    ctx.globalAlpha = 1;
    this.fx = this.fx.filter(item => item.age < item.life);
  }

  draw(game, dt) {
    const { canvas, ctx } = this;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const pixelWidth = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const pixelHeight = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const activeDt = game.phase === 'paused' ? 0 : dt;
    this.time += activeDt;
    const t = this.reduced ? 0 : this.time;
    this.shake = Math.max(0, this.shake - activeDt * 40);
    ctx.drawImage(this.backdrop, 0, 0);
    const title = game.phase === 'title';
    if (!title) stageBanner(ctx, game.stage, game.level + 1);
    this.ambient(ctx, t);
    ctx.save();
    ctx.translate(Math.sin(this.time * 130) * this.shake, Math.cos(this.time * 104) * this.shake * .4);
    dock(ctx);
    const bob = Math.sin(t * 3.8) * 3;
    const warning = !title && game.phase === 'playing' && game.round === 'fight' && game.clock <= game.windup;
    const feint = game.intent === 'fake' && game.clock > .29;
    if (warning) {
      const strength = 1 - game.clock / game.windup;
      ellipse(ctx, game.rivalX, 479, 54 + strength * 10, 14 + strength * 4, '#ff84535f', '#ffbc78');
      const y = 324 - strength * 7;
      ellipse(ctx, game.rivalX, y, 11, 11, feint ? '#c5e7ce' : '#ffda83', '#633f47');
      ctx.font = '950 15px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#633f47';
      ctx.fillText(feint ? '?' : '!', game.rivalX, y + 5);
    }
    duck(ctx, { x: game.x, y: 477, direction: 1, colors: PLAYER.body, trim: PLAYER.trim,
      gear: title ? 1 : game.gear, lean: game.lunge * 1.15, bob,
      flash: game.playerFlash, guard: game.guardTime > 0, down: game.hp === 0 });
    duck(ctx, { x: game.rivalX, y: 477, direction: -1, colors: game.stage.colors, trim: game.stage.trim,
      headgear: title ? 'crown' : game.stage.hat, gear: title ? 1 : Math.floor(game.level / 3),
      lean: game.rivalLunge * 1.15 - (warning ? .15 : 0), bob: -bob, flash: game.rivalFlash, down: game.rivalHp === 0 });
    this.effects(ctx, activeDt);
    ctx.restore();
    if (title) crown(ctx, 225, 336 + bob, .72);
    if (game.phase === 'victory' && game.level === 9) crown(ctx, game.x, 334 + bob, .87);
  }
}
