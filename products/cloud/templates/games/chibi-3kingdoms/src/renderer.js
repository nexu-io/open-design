import { HEIGHT, STAGES, WIDTH, WORLD } from './config.js';

const INK = '#211b28';
const GOLD = '#fbd394';
const CREAM = '#fff4d7';

function oval(ctx, x, y, rx, ry, color, stroke = true) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (stroke) ctx.stroke();
}

function form(ctx, color, points, stroke = true) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) {
    if (point.length === 2) ctx.lineTo(...point);
    else if (point.length === 4) ctx.quadraticCurveTo(...point);
    else ctx.bezierCurveTo(...point);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (stroke) ctx.stroke();
}

function tone(ctx, top, bottom, y1, y2) {
  const gradient = ctx.createLinearGradient(0, y1, 0, y2);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  return gradient;
}

function line(ctx, color, width, points) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) {
    if (point.length === 2) ctx.lineTo(...point);
    else ctx.quadraticCurveTo(...point);
  }
  ctx.stroke();
  ctx.restore();
}

function insignia(ctx, x, y, size, color) {
  form(ctx, color, [[x, y - size], [x + size * .68, y], [x, y + size], [x - size * .68, y]], false);
}

function weapon(ctx, unit) {
  const art = unit.art;
  if (art === 'bow') {
    line(ctx, CREAM, 1, [[49, -69], [49, 4]]);
    line(ctx, INK, 8, [[49, -70], [84, -42, 60, -9], [49, 4]]);
    line(ctx, GOLD, 4, [[49, -70], [84, -42, 60, -9], [49, 4]]);
  } else if (art === 'shield') {
    form(ctx, unit.dark, [[31, -53], [53, -60], [67, -49], [63, -24, 50, -18], [33, -31]]);
    line(ctx, GOLD, 2, [[38, -49], [53, -54], [62, -47], [57, -29, 50, -24]]);
    insignia(ctx, 49, -39, 7, GOLD);
  } else if (art === 'fan') {
    form(ctx, GOLD, [[40, -30], [33, -61], [47, -76, 72, -67], [88, -51], [40, -30]]);
    for (const tip of [[39, -63], [51, -70], [65, -67], [78, -59]]) line(ctx, unit.dark, 2, [[42, -33], tip]);
  } else {
    const pole = art !== 'sword';
    line(ctx, INK, 7, [[30, -12], [pole ? 66 : 49, pole ? -94 : -55]]);
    line(ctx, '#d59f63', 3, [[30, -12], [pole ? 66 : 49, pole ? -94 : -55]]);
    const x = pole ? 64 : 48;
    const y = pole ? -91 : -51;
    ctx.save();
    ctx.translate(x, y);
    form(ctx, tone(ctx, '#ecffff', '#799caf', -48, 9), art === 'glaive'
      ? [[-5, 9], [-5, -22], [13, -19, 32, -47], [31, -13, 9, 4], [-5, 9]]
      : [[-5, 9], [-6, -22], [art === 'spear' ? 16 : 18, -45], [12, -15], [3, 10]]);
    line(ctx, CREAM, 1.5, [[0, 1], [12, -33]]);
    line(ctx, GOLD, 4, [[-9, 3], [8, 10]]);
    form(ctx, unit.dark, [[3, 10], [18, 18], [10, 34], [1, 20]]);
    ctx.restore();
  }
}

function face(ctx, unit, enemy, time) {
  const bow = unit.art === 'bow' && !enemy;
  const beard = unit.art === 'glaive' && !enemy;
  const helmet = tone(ctx, unit.light, unit.dark, -136, -64);
  const hair = enemy ? '#4c2a2e' : '#292234';
  oval(ctx, 0, -92, 35, 40, hair);
  if (bow) {
    oval(ctx, -35, -111, 16, 16, hair);
    oval(ctx, 34, -111, 16, 16, hair);
    form(ctx, unit.light, [[-25, -110], [-49, -117], [-44, -93]]);
    form(ctx, unit.light, [[23, -109], [47, -119], [47, -96]]);
  }
  oval(ctx, 0, -82, 31, 30, tone(ctx, '#ffe3bc', '#e5a278', -109, -50));
  oval(ctx, -29, -80, 6, 8, '#f1b689');
  oval(ctx, 30, -80, 6, 8, '#f1b689');
  oval(ctx, -21, -75, 5, 2.6, '#ef9b85', false);
  oval(ctx, 21, -75, 5, 2.6, '#ef9b85', false);
  const blink = Math.sin(time * 1.53 + (unit.slot ?? 0) * 2) > .994;
  for (const eye of [-12, 12]) {
    if (enemy) {
      line(ctx, '#4e2a37', 3, [[eye - 6, -94 + Math.sign(eye) * 2], [eye + 6, -94 - Math.sign(eye) * 2]]);
    }
    oval(ctx, eye, -85, 4.5, blink ? .9 : 6, '#292033', false);
    if (!blink) oval(ctx, eye + 1, -87, 1.25, 1.7, '#fff5df', false);
  }
  if (unit.id === 4) {
    form(ctx, INK, [[-20, -91], [-6, -89], [-8, -80, -16, -80], [-23, -85]], false);
    line(ctx, INK, 2, [[-30, -97], [-20, -90]]);
  }
  line(ctx, '#934e51', 1.5, [[-4, -72], [2, -68, 7, -72]]);
  if (beard) form(ctx, hair, [[-20, -67], [-13, -45, 12, -40], [25, -51, 22, -71], [11, -59, 3, -67], [-7, -71, -20, -67]]);
  if (bow) {
    form(ctx, hair, [[-32, -84], [-42, -128, 3, -128], [33, -130, 34, -90], [17, -99, 12, -114], [5, -99, -16, -92], [-13, -108], [-32, -84]]);
    insignia(ctx, 24, -110, 8, GOLD);
  } else {
    const crown = unit.id === 1 || unit.id === 4 || unit.id === 'banner';
    form(ctx, helmet, [[-34, -89], [-40, -118, -21, -127], [-14, -140, 0, -139], [16, -139, 24, -125], [39, -119, 34, -90], [17, -105, 1, -104], [-15, -105, -34, -89]]);
    if (crown) {
      form(ctx, GOLD, [[-17, -120], [-23, -145], [-8, -137], [0, -151], [10, -138], [23, -144], [17, -120], [0, -114]]);
    } else {
      form(ctx, unit.light, [[-12, -131], [-14, -146, 1, -154], [4, -147, 13, -140], [7, -130]]);
    }
    line(ctx, GOLD, 2.5, [[-32, -91], [0, -121, 32, -91]]);
    line(ctx, '#ffffff70', 2, [[-31, -113], [-22, -126, -14, -126]]);
    insignia(ctx, 0, -117, 7, crown ? unit.dark : CREAM);
  }
}

function warrior(ctx, unit, { x, y, scale = 1, flip = false, enemy = false, time = 0, moving = false }) {
  const swing = unit.swing > 0 ? Math.sin(Math.min(1, unit.swing / .33) * Math.PI) : 0;
  const lift = Math.sin(time * (moving ? 13 : 3.1) + (unit.slot ?? 0) * 1.6);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale * (flip ? -1 : 1), scale);
  oval(ctx, 0, 1, 43, 8, '#120e1c7a', false);
  const alive = unit.hp === undefined || unit.hp > 0;
  if (!alive) {
    ctx.globalAlpha *= Math.min(.7, unit.flash * 4);
    ctx.rotate(-.35);
  }
  ctx.translate(swing * 17, lift * (moving ? 4 : 1.6));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = INK;
  ctx.rotate(swing * .1);
  form(ctx, unit.dark, [[-15, -63], [-44, -58, -43 - lift * 4, -42], [-47, -30, -59, -20], [-27, -17], [5, -50]]);
  oval(ctx, -14 + lift * 3, -5, 14, 7, '#322838');
  oval(ctx, 15 - lift * 3, -5, 14, 7, '#322838');
  form(ctx, tone(ctx, unit.light, unit.dark, -62, -9), [[-22, -55], [0, -64], [24, -55], [28, -21], [13, -13, 0, -20], [-13, -13, -28, -21]]);
  form(ctx, unit.dark, [[-26, -33], [0, -27], [26, -33], [26, -23], [0, -17], [-25, -22]]);
  insignia(ctx, 0, -29, 6, GOLD);
  oval(ctx, -25, -49, 13, 9, unit.light);
  oval(ctx, 24, -49, 13, 9, unit.light);
  line(ctx, CREAM, 1.2, [[-33, -50], [-26, -55, -19, -51]]);
  ctx.save();
  ctx.translate(26, -42);
  ctx.rotate(swing * 1.12);
  ctx.translate(-26, 42);
  weapon(ctx, unit);
  oval(ctx, 39, -39, 7, 7, '#ffd3a1');
  ctx.restore();
  face(ctx, unit, enemy, time);
  if (unit.flash > 0 && alive) {
    ctx.globalAlpha = unit.flash * 1.3;
    oval(ctx, 0, -90, 32, 33, '#fff5d8', false);
  }
  ctx.restore();
}

export function paintPortrait(canvas, hero) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 96, 96);
  ctx.fillStyle = tone(ctx, hero.dark, '#221e30', 0, 96);
  ctx.fillRect(0, 0, 96, 96);
  oval(ctx, 48, 45, 33, 33, hero.light + '34', false);
  warrior(ctx, hero, { x: 46, y: 141, scale: .96 });
}

const floor = unit => WORLD.line + ((unit.slot ?? 0) % 2) * 18;
const sizeOf = unit => unit.id === 'banner' ? 1.38 : unit.id === 'brute' ? 1.17 : 1;
const motes = Array.from({ length: 43 }, (_, i) => ({
  x: (i * 389) % WIDTH, y: (i * 179) % 545, size: 1 + (i % 4) * .6, speed: 5 + i % 8,
}));

export function createRenderer(canvas, settings = {}) {
  const ctx = canvas.getContext('2d');
  const image = new Image();
  image.src = './assets/bg.jpg';
  let effects = [];
  let shake = 0;
  let elapsed = 0;

  function add(effect) {
    effects.push({ age: 0, ...effect });
    if (effects.length > 260) effects.shift();
  }

  function sparks(x, y, color, count, force) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = force * (.25 + Math.random() * .75);
      add({ kind: 'spark', x, y, color, vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity, life: .24 + Math.random() * .5, size: 1.5 + Math.random() * 3 });
    }
  }

  function consume(events) {
    for (const event of events) {
      if (event.type === 'hit') {
        const { target, source, special, friendly, value } = event;
        const y = floor(target) - 82 * sizeOf(target);
        if (!special) add({ kind: 'trace', x: source.x, y: floor(source) - 65, toX: target.x, toY: y, color: source.light, life: .22, ranged: source.art === 'bow' });
        sparks(target.x, y, friendly ? '#ff8769' : source.light, special ? 13 : 4, special ? 220 : 100);
        add({ kind: 'text', x: target.x, y: y - 23, color: friendly ? '#ffae96' : CREAM, text: value || 'BLOCK', size: special ? 28 : 17, life: .65 });
      } else if (event.type === 'loot') {
        const y = floor(event.target) - 24;
        sparks(event.target.x, y, GOLD, 19, 182);
        add({ kind: 'loot', x: event.target.x, y: y - 20, color: GOLD, text: '+' + event.value, size: 25, life: 1.16 });
      } else if (event.type === 'ultimate') {
        shake = 13;
        const { hero, chain } = event;
        add({ kind: hero.shape, x: hero.x, y: floor(hero) - 62, color: hero.light, life: .75 });
        add({ kind: 'text', x: 640, y: 216, color: hero.light, text: hero.skill.toUpperCase(), size: 39, life: .95 });
        if (chain > 1) add({ kind: 'combo', x: 640, y: 272, color: GOLD, text: chain + '× CHAIN', size: 33, life: 1.08 });
      } else if (event.type === 'wave' && event.value > 1) {
        add({ kind: 'text', x: 640, y: 213, text: 'WAVE ' + event.value, size: 30, color: CREAM, life: 1.1 });
      }
    }
  }

  function backdrop(state, title) {
    const background = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    background.addColorStop(0, '#1c203a');
    background.addColorStop(.56, '#31576b');
    background.addColorStop(1, '#171e27');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    const scroll = (state.camera / 6) % 85;
    if (image.naturalWidth) {
      const factor = Math.max((WIDTH + 100) / image.naturalWidth, HEIGHT / image.naturalHeight);
      const w = image.naturalWidth * factor;
      const h = image.naturalHeight * factor;
      ctx.drawImage(image, (WIDTH - w) / 2 + 42 - scroll, (HEIGHT - h) / 2, w, h);
    } else {
      oval(ctx, 932, 175, 149, 149, '#7fa9b442', false);
      for (let i = 0; i < 7; i++) {
        const x = i * 245 - scroll;
        form(ctx, i % 2 ? '#263e4b' : '#34535f', [[x - 160, 566], [x + 54, 135 + (i % 3) * 63], [x + 254, 566]], false);
      }
      ctx.fillStyle = tone(ctx, '#6b6253', '#272532', 541, HEIGHT);
      ctx.fillRect(0, 541, WIDTH, HEIGHT - 541);
      for (let x = -scroll; x < WIDTH; x += 85) line(ctx, '#322c38', 2, [[x, 542], [x - 24, HEIGHT]]);
    }
    if (!title && state.level) {
      ctx.fillStyle = STAGES[state.level].color + '17';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    const shade = ctx.createLinearGradient(0, 0, WIDTH, 0);
    shade.addColorStop(0, title && !settings.portrait ? '#10111be6' : '#12142030');
    shade.addColorStop(.52, title && !settings.portrait ? '#15141f6c' : '#151b2411');
    shade.addColorStop(1, '#10121c16');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = tone(ctx, '#11121c00', '#10111bdb', 523, HEIGHT);
    ctx.fillRect(0, 523, WIDTH, HEIGHT - 523);
    for (const mote of motes) {
      const opacity = .24 + Math.sin(elapsed * 1.8 + mote.x) * .18;
      ctx.globalAlpha = opacity;
      const x = (mote.x + elapsed * mote.speed) % WIDTH;
      const y = mote.y + Math.sin(elapsed * .7 + mote.y) * 17;
      oval(ctx, x, y, mote.size * 2.8, mote.size * 2.8, '#fbea7b45', false);
      oval(ctx, x, y, mote.size, mote.size, '#faef9f', false);
    }
    ctx.globalAlpha = 1;
  }

  function bar(unit, enemy = false) {
    const y = floor(unit) - 162 * sizeOf(unit);
    const x = unit.x;
    const w = enemy ? 61 : 59;
    ctx.fillStyle = '#151421c9';
    ctx.fillRect(x - w / 2 - 2, y - 2, w + 4, 9);
    ctx.fillStyle = enemy ? '#ff976a' : unit.light;
    ctx.fillRect(x - w / 2, y, w * unit.hp / unit.maxHp, 5);
    if (unit.id === 'banner') insignia(ctx, x, y - 11, 7, GOLD);
  }

  function showcase(heroes) {
    const slots = settings.portrait
      ? [{ x: 310, y: 533, scale: 2.2 }, { x: 640, y: 581, scale: 2.78 }, { x: 961, y: 540, scale: 2.18 }]
      : [{ x: 812, y: 535, scale: 1.71 }, { x: 985, y: 584, scale: 2.18 }, { x: 1127, y: 541, scale: 1.66 }];
    for (const i of [0, 2, 1]) {
      const { x, y, scale } = slots[i];
      const hero = { ...heroes[i], hp: 1, swing: 0, flash: 0 };
      oval(ctx, x, y, 65 * scale, 14 * scale, hero.light + '20', false);
      warrior(ctx, hero, { x, y, scale, time: elapsed, flip: i === 2 });
    }
  }

  function renderEffect(effect) {
    const { x, y, color, life, age, kind } = effect;
    const p = age / life;
    ctx.save();
    ctx.globalAlpha = Math.min(1, (1 - p) * 2);
    if (kind === 'spark') {
      const px = x + effect.vx * age;
      const py = y + effect.vy * age + age * age * 135;
      insignia(ctx, px, py, effect.size * (1 - p * .5), color);
    } else if (kind === 'trace') {
      const px = x + (effect.toX - x) * Math.min(1, p * 1.7);
      if (effect.ranged) line(ctx, color, 2.5, [[px - Math.sign(effect.toX - x) * 35, y], [px, effect.toY]]);
      else line(ctx, color, 3, [[px - 19, effect.toY + 24], [px + 28, effect.toY - 9, px + 8, effect.toY - 33]]);
    } else if (kind === 'guard') {
      const gradient = ctx.createRadialGradient(220, y, 20, 220, y, 183);
      gradient.addColorStop(0, color + '15'); gradient.addColorStop(1, color + '72');
      oval(ctx, 220, y - 4 - p * 11, 169 + p * 19, 99 + p * 16, gradient, false);
      for (let i = 0; i < 7; i++) insignia(ctx, 80 + i * 47, y + 34 - p * 127 + i % 2 * 8, 9, color);
    } else if (kind === 'pierce' || kind === 'volley') {
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 6; i++) {
        const from = x + p * (i * 23 + 495);
        const to = kind === 'pierce' ? 1090 + p * 300 : from + 267;
        const top = kind === 'pierce' ? y + 30 - i * 12 : y - 230 + i * 24;
        const bottom = kind === 'pierce' ? y + 11 - i * 8 : y + 55 - i * 13;
        line(ctx, color + '59', 16 - i, [[from, top], [(from + to) / 2, top - 30, to, bottom]]);
        line(ctx, i % 2 ? color : CREAM, 4, [[from, top], [(from + to) / 2, top - 30, to, bottom]]);
      }
    } else {
      const dy = y - (kind === 'combo' ? 24 : 50) * p;
      ctx.font = '900 ' + effect.size + 'px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = kind === 'text' && effect.size < 29 ? 3 : 6;
      ctx.strokeStyle = '#241829';
      ctx.strokeText(effect.text, x, dy);
      ctx.fillStyle = color;
      ctx.fillText(effect.text, x, dy);
      if (kind === 'loot') insignia(ctx, x - 31, dy - 8, 8, color);
    }
    ctx.restore();
  }

  function paint(state, dt) {
    const title = state.phase === 'title';
    if (state.phase !== 'paused') elapsed += dt;
    const scale = canvas.width / WIDTH;
    ctx.setTransform(scale, 0, 0, canvas.height / HEIGHT, 0, 0);
    ctx.save();
    if (shake > .4 && !settings.reducedMotion) {
      ctx.translate(Math.sin(elapsed * 91) * shake * .48, Math.cos(elapsed * 73) * shake * .3);
      ctx.translate(-10, -7);
      ctx.scale(1.017, 1.021);
    }
    shake *= Math.exp(-dt * 12);
    backdrop(state, title);
    if (title) showcase(state.heroes);
    else {
      if (state.shield > 0) oval(ctx, 213, WORLD.line - 63, 164, 79, '#a6b3ff25', false);
      const units = [
        ...state.heroes.map(unit => ({ unit, enemy: false })),
        ...state.foes.map(unit => ({ unit, enemy: true })),
      ];
      units.sort((a, b) => floor(a.unit) - floor(b.unit));
      for (const { unit, enemy } of units) {
        if (!unit.hp && !unit.flash) continue;
        warrior(ctx, unit, { x: unit.x, y: floor(unit), scale: sizeOf(unit), flip: enemy, enemy, time: elapsed, moving: state.travel > 0 });
        if (unit.hp) bar(unit, enemy);
      }
      if (state.travel > 0) {
        ctx.fillStyle = CREAM;
        ctx.font = '800 26px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('ONWARD', 640, 216);
        for (let i = 0; i < 3; i++) line(ctx, GOLD, 3, [[618 + i * 16, 233], [624 + i * 16, 239], [618 + i * 16, 245]]);
      }
      if (state.phase !== 'paused') {
        for (const effect of effects) effect.age += dt;
        effects = effects.filter(effect => effect.age < effect.life);
      }
      for (const effect of effects) renderEffect(effect);
    }
    ctx.restore();
  }

  return { paint, consume, reset() { effects = []; shake = 0; } };
}
