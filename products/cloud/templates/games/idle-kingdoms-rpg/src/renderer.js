import { CHAPTERS, GENERALS } from './config.js';

const W = 420;
const H = 746;
const TAU = Math.PI * 2;

function shape(ctx, fill, points, stroke, width = 1) {
  ctx.beginPath();
  for (const [i, [x, y]] of points.entries()) {
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function oval(ctx, color, x, y, rx, ry) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fill();
}

function gradient(ctx, y1, y2, ...colors) {
  const ramp = ctx.createLinearGradient(0, y1, 0, y2);
  colors.forEach((color, i) => ramp.addColorStop(i / (colors.length - 1), color));
  return ramp;
}

function motif(ctx, x, y, size, color) {
  shape(ctx, color, [[x, y-size], [x+size*.64, y], [x, y+size], [x-size*.64,y]]);
}

function pagoda(ctx, x, y, scale, chapter, silhouette = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const wall = silhouette ? '#1b2b3b' : '#362a30';
  for (let i = 0; i < 3; i++) {
    const w = 33 - i * 7;
    const h = -i * 26;
    ctx.fillStyle = wall;
    ctx.fillRect(-w / 2, h - 22, w, 24);
    if (!silhouette) {
      ctx.fillStyle = '#9f5e49';
      ctx.fillRect(-w / 2 + 4, h - 18, 2, 16);
      ctx.fillRect(w / 2 - 6, h - 18, 2, 16);
      ctx.fillStyle = chapter.glow;
      ctx.fillRect(-3, h - 16, 6, 9);
    }
    shape(ctx, silhouette ? '#172535' : '#202434', [[-w, h-22], [-w*.5,h-27], [0,h-42], [w*.5,h-27], [w,h-22], [w*.62,h-19], [-w*.62,h-19]]);
    if (!silhouette) shape(ctx, '#815953', [[-w,h-22], [-w*.55,h-25], [0,h-38], [w*.55,h-25], [w,h-22], [0,h-34]]);
  }
  ctx.restore();
}

function banner(ctx, x, y, direction, time, mark, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(direction, 1);
  const swing = Math.sin(time * 1.9 + x) * 3;
  ctx.fillStyle = gradient(ctx, -100, 8, '#d5a572', '#56414a', '#261d28');
  ctx.fillRect(-2, -102, 4, 108);
  oval(ctx, '#e0b882', 0, -104, 4, 4);
  shape(ctx, gradient(ctx, -91, -32, color, '#291f35'), [[1,-94],[35,-91+swing],[42,-50+swing],[22,-57+swing],[7,-39],[1,-43]], '#c09569', 1);
  shape(ctx, '#ffffff20', [[4,-90],[10,-89],[14,-48],[6,-44]]);
  ctx.save();
  ctx.translate(20, -69 + swing * .5);
  ctx.scale(direction, 1);
  ctx.fillStyle = '#f4d4a6';
  ctx.font = 'bold 14px serif';
  ctx.textAlign = 'center';
  ctx.fillText(mark, 0, 0);
  ctx.restore();
  ctx.restore();
}

function blade(ctx, weapon, enemy) {
  ctx.save();
  ctx.translate(24, -33);
  ctx.rotate(enemy ? .45 : -.30);
  ctx.fillStyle = '#201d2c';
  ctx.fillRect(-3, -33, 6, 64);
  ctx.fillStyle = '#bd854f';
  ctx.fillRect(-1, -33, 2, 64);
  const steel = gradient(ctx, -57, -10, '#fff1c5', '#a9dbe1', '#51798c');
  if (weapon === 'glaive') {
    shape(ctx, steel, [[0,-31],[-4,-52],[9,-54],[17,-68],[18,-48],[8,-35]], '#343448', 1.2);
    shape(ctx, '#f7eace', [[3,-49],[12,-53],[16,-61],[14,-49],[6,-42]]);
  } else if (weapon === 'spear') {
    shape(ctx, steel, [[0,-64],[8,-46],[0,-33],[-8,-46]], '#343448', 1.2);
    shape(ctx, '#f8f0cc', [[0,-62],[0,-36],[-4,-46]]);
    shape(ctx, '#e97756', [[-3,-35],[4,-35],[10,-21],[1,-24],[-5,-18]]);
  } else {
    shape(ctx, steel, [[0,-62],[6,-50],[4,-14],[-4,-14],[-6,-50]], '#343448', 1.2);
    shape(ctx, '#fffbd4', [[0,-60],[0,-16],[-3,-16],[-4,-50]]);
    shape(ctx, '#dda46b', [[-9,-14],[9,-14],[6,-8],[-6,-8]]);
  }
  ctx.restore();
}

function warrior(ctx, { x, y, scale, general, direction = 1, frame = 0, enemy = false, defeated = false }) {
  const { color, dark, weapon, mark } = general;
  oval(ctx, '#0d1429a0', x, y + 3, 31 * scale, 8 * scale);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(direction * scale, scale);
  if (defeated) {
    ctx.rotate(-.24);
    ctx.globalAlpha = .58;
  }
  ctx.translate(0, Math.sin(frame) * 1.5);
  const gold = gradient(ctx, -90, -13, '#fff2b5', '#d29a62', '#775847');
  const armor = gradient(ctx, -66, -12, color, dark, '#19273a');
  const edge = '#151c2a';
  shape(ctx, gradient(ctx, -61, -6, dark, '#202237'), [[-14,-63],[-31,-48],[-34,-13+Math.sin(frame)*4],[-14,-20],[8,-7],[17,-48]], edge, 2);
  shape(ctx, '#161e31', [[-17,-25],[-3,-26],[-5,-7],[-4,1],[-24,1],[-24,-5],[-18,-10]], edge, 2);
  shape(ctx, '#283044', [[4,-27],[17,-27],[17,-11],[25,-4],[24,1],[6,1],[3,-8]], edge, 2);
  shape(ctx, armor, [[-18,-59],[15,-59],[23,-46],[17,-32],[21,-17],[6,-15],[0,-21],[-9,-15],[-23,-19],[-17,-34],[-24,-46]], edge, 2);
  shape(ctx, '#ffffff27', [[-14,-53],[12,-53],[14,-38],[0,-31],[-15,-38]]);
  shape(ctx, gold, [[-17,-34],[-3,-30],[16,-34],[16,-29],[0,-25],[-17,-29]], edge);
  motif(ctx, 0, -33, 6, '#ffe4a0');
  for (const side of [-1, 1]) {
    shape(ctx, armor, [[side*12,-57],[side*25,-55],[side*31,-44],[side*24,-37],[side*15,-43]], edge, 2);
    shape(ctx, gold, [[side*14,-54],[side*25,-52],[side*29,-45],[side*25,-46],[side*21,-48]]);
    shape(ctx, '#533c43', [[side*24,-39],[side*29,-36],[side*27,-28],[side*20,-28],[side*18,-33]], edge, 1.5);
  }
  oval(ctx, edge, 1, -69, 19, 17);
  oval(ctx, gradient(ctx, -81, -53, '#f4c999', '#bb795f'), 3, -68, 14, 13);
  shape(ctx, enemy ? '#382344' : '#242438', [[-12,-69],[-4,-61],[5,-64],[15,-61],[11,-56],[6,-49],[-2,-53],[-9,-59]]);
  shape(ctx, '#3f2c37', [[-6,-70],[0,-69],[-1,-67],[-6,-68]]);
  shape(ctx, '#3f2c37', [[6,-69],[12,-71],[12,-68],[6,-67]]);
  shape(ctx, armor, [[-20,-72],[-17,-84],[-7,-93],[5,-94],[17,-86],[22,-73],[11,-75],[1,-72],[-9,-75]], edge, 2);
  shape(ctx, gold, [[-19,-76],[-11,-81],[1,-80],[13,-81],[20,-76],[11,-76],[1,-73],[-11,-76]], edge);
  shape(ctx, enemy ? '#ee776c' : color, [[-6,-88],[-4,-104],[4,-112],[11,-105],[6,-95],[4,-88]], edge, 1.3);
  motif(ctx, 1, -83, 4, '#fff1c3');
  blade(ctx, weapon, enemy);
  oval(ctx, '#f2c094', 24, -34, 4.4, 4.1);
  if (mark && enemy) {
    ctx.fillStyle = '#ffe0a0';
    ctx.font = 'bold 9px serif';
    ctx.textAlign = 'center';
    ctx.fillText(mark, 0, -40);
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.scene = document.createElement('canvas');
    this.scene.width = W * 2;
    this.scene.height = H * 2;
    this.sceneChapter = null;
    this.bg = new Image();
    this.bg.onload = () => { this.sceneChapter = null; };
    this.bg.src = './assets/bg.jpg';
    this.time = 0;
    this.fx = [];
    this.attack = Array(5).fill(0);
    this.shake = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.fit();
    new ResizeObserver(() => this.fit()).observe(canvas);
  }

  fit() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  backdrop(chapter) {
    const ctx = this.scene.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, H, '#101626', chapter.sky, '#181a2a');
    ctx.fillRect(0, 0, W, H);
    if (this.bg.naturalWidth) {
      const scale = Math.max(W / this.bg.width, H / this.bg.height);
      const w = this.bg.width * scale;
      const h = this.bg.height * scale;
      ctx.globalAlpha = .53;
      ctx.drawImage(this.bg, (W - w) * .55, (H - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = gradient(ctx, 0, H, '#111623ec', '#22263910', '#24243720', '#0e1421f0');
    ctx.fillRect(0, 0, W, H);
    const moonlight = ctx.createRadialGradient(283, 205, 20, 283, 205, 220);
    moonlight.addColorStop(0, chapter.glow + '6c');
    moonlight.addColorStop(1, chapter.glow + '00');
    ctx.fillStyle = moonlight;
    ctx.fillRect(0, 0, W, 480);
    oval(ctx, chapter.glow + '42', 289, 196, 42, 42);
    const moon = gradient(ctx, 161, 232, '#fff0d0', chapter.glow, chapter.glow + '85');
    oval(ctx, moon, 289, 196, 35, 35);
    oval(ctx, '#b4755f25', 304, 192, 7, 3);
    oval(ctx, '#b4755f22', 277, 213, 9, 4);

    shape(ctx, '#202638b0', [[0,326],[52,264],[71,276],[124,215],[146,246],[187,216],[257,298],[310,243],[338,278],[377,236],[420,270],[420,505],[0,505]]);
    shape(ctx, '#273145c9', [[0,325],[64,312],[116,269],[182,321],[228,275],[273,309],[336,266],[382,293],[420,268],[420,510],[0,510]]);
    pagoda(ctx, 70, 331, .56, chapter, true);
    pagoda(ctx, 331, 351, .96, chapter);
    pagoda(ctx, 384, 361, .5, chapter, true);
    const mist = gradient(ctx, 310, 422, '#e0a59300', chapter.glow + '32', '#38425400');
    ctx.fillStyle = mist;
    ctx.fillRect(0, 310, W, 113);
    this.sceneChapter = chapter;
  }

  event(event, state) {
    const y = 337;
    if (event.type === 'march') {
      this.attack.fill(0);
      this.fx.length = 0;
      this.shake = 0;
    }
    if (event.type === 'hit' || event.type === 'enemy') {
      const hostile = event.type === 'enemy';
      const x = hostile ? 103 : 302;
      this.attack[hostile ? 4 : event.actor] = 1;
      this.shake = event.special ? 8 : event.critical ? 4 : 1.8;
      const color = hostile ? '#ff9983' : event.critical ? '#ffe19b' : '#edfcf5';
      this.fx.push({ kind: 'number', x, y: y - 84, life: 1.05, max: 1.05, color, text: event.special ? 'RALLY  ' + event.damage : String(event.damage), large: event.critical });
      this.fx.push({ kind: 'slash', x, y: y - 40, life: .28, max: .28, color, hostile });
      if (event.combo === 4 || event.combo === 8) {
        this.fx.push({ kind: 'number', x: 212, y: y - 56, life: .8, max: .8, color: '#fae0a7', text: event.combo + ' HIT COMBO' });
      }
      this.burst(x, y - 43, color, event.special ? 25 : 9);
    }
    if (event.type === 'loot') {
      this.fx.push({ kind: 'number', x: 207, y: y - 39, life: 1.25, max: 1.25, color: '#ffd88f', text: '+' + event.pay + ' GOLD', large: true });
      this.burst(302, y - 27, '#ffc878', event.boss ? 40 : 16);
    }
    if (event.type === 'train' || event.type === 'forge') this.burst(106, y - 38, '#9cf1d4', 18);
    if (event.type === 'boss') {
      this.shake = 7;
      this.burst(301, y - 47, CHAPTERS[state.level].glow, 28);
    }
    if (event.type === 'regroup') this.fx.push({ kind: 'number', x: 105, y: y-80, life: 1.1, max: 1.1, color: '#9cf1d4', text: 'REGROUPED' });
  }

  burst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 32 + Math.random() * 120;
      const life = .25 + Math.random() * .45;
      this.fx.push({ kind: 'spark', x, y, vx: Math.cos(angle)*speed, vy: Math.sin(angle)*speed - 18, size: 1 + Math.random()*2, life, max: life, color });
    }
    if (this.fx.length > 180) this.fx.splice(0, this.fx.length - 180);
  }

  draw(dt, state, preview) {
    this.time += dt;
    const ctx = this.ctx;
    const title = state.phase === 'ready';
    const chapter = CHAPTERS[title ? preview : state.level];
    if (chapter !== this.sceneChapter) this.backdrop(chapter);
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.drawImage(this.scene, 0, 0, W, H);
    const y = title ? 476 : 345;
    this.shake *= Math.max(0, 1 - dt * 13);
    ctx.save();
    if (!this.reducedMotion.matches) ctx.translate(Math.sin(this.time * 119) * this.shake, Math.cos(this.time * 101) * this.shake * .45);

    const deck = gradient(ctx, y - 34, y + 85, '#131e2b00', '#282c3cdd', '#111725');
    shape(ctx, deck, [[0,y-22],[100,y-34],[320,y-34],[420,y-22],[420,y+90],[0,y+90]]);
    for (let i = 0; i < 6; i++) {
      const rowY = y-26+i*i*4;
      ctx.strokeStyle = i < 4 ? '#bfb0992c' : '#bfb09910';
      ctx.beginPath();
      ctx.moveTo(0, rowY);
      ctx.lineTo(W, rowY);
      ctx.stroke();
      for (let j = 0; j < 7; j++) {
        const x = j * 77 - (i % 2) * 36;
        ctx.beginPath();
        ctx.moveTo(x, rowY);
        ctx.lineTo(x + (x-210)*.07, rowY+7+i*5);
        ctx.stroke();
      }
    }
    banner(ctx, 31, y-25, 1, this.time, '蜀', '#427f79');
    banner(ctx, 389, y-25, -1, this.time, '魏', '#a54950');
    for (let i = 0; i < 33; i++) {
      const x = (i * 79.73 + this.time * (5 + i % 4)) % W;
      const py = y + 26 - ((i * 43 + this.time * (8 + i % 5)) % 282);
      ctx.globalAlpha = .28 + .2 * Math.sin(this.time * 2 + i);
      oval(ctx, i % 4 ? chapter.glow : '#b2f9dd', x, py, i % 5 === 0 ? 1.8 : .85, i % 5 === 0 ? 1.8 : .85);
    }
    ctx.globalAlpha = 1;
    const visibleRanks = title ? [1, 1, 1, 0] : state.ranks;
    const squad = [[118, 1.10, 5], [64, .86, -11], [170, .80, -17], [29, .66, 9]];
    for (const i of [2, 1, 3, 0]) {
      this.attack[i] = Math.max(0, this.attack[i] - dt * 3.8);
      if (!visibleRanks[i]) continue;
      const [x, scale, offset] = squad[i];
      const lunge = Math.sin(this.attack[i] * Math.PI) * 67;
      const titleMotion = title && i === 0 ? Math.sin(this.time * 1.5) * 4 : 0;
      warrior(ctx, { x: x + lunge + titleMotion, y: y + offset, scale: title ? scale * 1.06 : scale, general: GENERALS[i], frame: this.time * 2.4 + i });
    }
    this.attack[4] = Math.max(0, this.attack[4] - dt * 3.8);
    const boss = state.boss || title;
    warrior(ctx, {
      x: 308 - Math.sin(this.attack[4] * Math.PI) * 62, y: y + 2, scale: boss ? 1.32 : 1.03,
      direction: -1, frame: this.time * 2, enemy: true, defeated: !title && state.foeHp === 0,
      general: { color: boss ? '#e87f76' : '#e6b678', dark: boss ? '#70364f' : '#6b514c', weapon: chapter.weapon, mark: boss ? '將' : '兵' },
    });
    this.drawEffects(dt);
    ctx.restore();
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    for (const f of this.fx) {
      f.life -= dt;
      if (f.life <= 0) continue;
      const progress = 1 - f.life / f.max;
      ctx.globalAlpha = Math.min(1, f.life * 5);
      if (f.kind === 'spark') {
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.vy += 155 * dt;
        motif(ctx, f.x, f.y, f.size, f.color);
      } else if (f.kind === 'slash') {
        ctx.strokeStyle = f.color;
        ctx.lineWidth = (1-progress)*7 + 1;
        ctx.beginPath();
        ctx.ellipse(f.x + (f.hostile ? 8 : -8), f.y, 18 + progress * 12, 37, f.hostile ? -.48 : .58, .05, Math.PI*1.23);
        ctx.stroke();
      } else {
        ctx.font = `900 ${f.large ? 21 : 13}px system-ui`;
        ctx.textAlign = 'center';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#202133';
        ctx.fillStyle = f.color;
        ctx.strokeText(f.text, f.x, f.y - progress * 35);
        ctx.fillText(f.text, f.x, f.y - progress * 35);
      }
    }
    ctx.globalAlpha = 1;
    this.fx = this.fx.filter(f => f.life > 0);
  }
}
