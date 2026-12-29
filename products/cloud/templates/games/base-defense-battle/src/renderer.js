import { FIELD, PALETTE, SUPPORT, TURRETS, laneX } from './config.js';

const { width: W, height: H, gate, coreX, coreY } = FIELD;
const TAU = Math.PI * 2;

function poly(ctx, points, fill, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function box(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function ellipse(ctx, x, y, rx, ry, color, stroke) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  if (color) { ctx.fillStyle = color; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function shade(ctx, x, y, endY, ...colors) {
  const gradient = ctx.createLinearGradient(x, y, x, endY);
  colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
  return gradient;
}

function metal(ctx, x, y, w, h, r, top = '#71828a', mid = '#36464e', low = '#17242e', edge = '#85979a') {
  box(ctx, x + 2, y + 5, w, h, r, '#070c14b8');
  box(ctx, x, y, w, h, r, shade(ctx, x, y, y + h, top, mid, low), edge);
  box(ctx, x + 3, y + 2, w - 6, 1, .5, '#ffffff55');
}

function line(ctx, x, y, toX, toY, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.stroke();
  ctx.lineWidth = 1;
}

function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, color.slice(0, 7) + '00');
  ellipse(ctx, x, y, radius, radius, gradient);
}

function random(seed) {
  const n = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return n - Math.floor(n);
}

function track(ctx, lane, offset = 0) {
  const points = [];
  for (let y = 128; y <= gate; y += 11) points.push([laneX(lane, y) + offset * (.35 + .65 * y / gate), y]);
  points.push([laneX(lane, gate) + offset, gate]);
  return points;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.terrain = document.createElement('canvas');
    this.terrain.width = W * 2;
    this.terrain.height = H * 2;
    this.background = new Image();
    this.background.onload = () => { this.terrainColor = null; };
    this.background.src = './assets/bg.jpg';
    this.fx = [];
    this.shake = 0;
    this.clock = 0;
    this.motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(bounds.width * scale));
    this.canvas.height = Math.max(1, Math.round(bounds.height * scale));
  }

  paintTerrain(color) {
    this.terrainColor = color;
    const ctx = this.terrain.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = shade(ctx, 0, 0, H, '#18293a', '#955238', PALETTE.night);
    ctx.fillRect(0, 0, W, H);
    if (this.background.naturalWidth) {
      const scale = Math.max(W / this.background.naturalWidth, H / this.background.naturalHeight);
      const w = this.background.naturalWidth * scale;
      const h = this.background.naturalHeight * scale;
      ctx.drawImage(this.background, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.fillStyle = shade(ctx, 0, 0, H, '#07141ca8', '#111c2244', '#080e16');
    ctx.fillRect(0, 0, W, H);
    if (this.background.naturalWidth) {
      const horizon = 221;
      const scale = Math.max(W / this.background.naturalWidth, horizon / this.background.naturalHeight);
      const w = this.background.naturalWidth * scale;
      const h = this.background.naturalHeight * scale;
      ctx.drawImage(this.background, (W - w) / 2, horizon - h, w, h);
      ctx.fillStyle = shade(ctx, 0, 0, horizon, '#101d2999', '#202b3230', '#343132b0', '#363230');
      ctx.fillRect(0, 0, W, horizon);
    }
    glow(ctx, 245, 157, 155, color + '43');

    const ground = shade(ctx, 0, 164, H, '#40363100', '#303034', '#111d26', '#080e16');
    poly(ctx, [[0, 172], [99, 155], [182, 164], [275, 151], [390, 165], [390, H], [0, H]], ground);
    for (let i = 0; i < 820; i++) {
      const x = random(i * 5) * W;
      const y = 156 + random(i * 5 + 1) * (H - 156);
      const size = .4 + random(i * 5 + 2) * 2.7;
      box(ctx, x, y, size * 1.7, size, size / 3, i % 3 ? '#d9a68318' : '#03080b72');
    }
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side === 1 ? W : 0, 0);
      ctx.scale(-side, 1);
      poly(ctx, [[0, 202], [55, 226], [76, 341], [73, 510], [92, 553], [0, 590]],
        shade(ctx, 0, 214, 563, '#3b3a35', '#1e2326', '#141e24'), '#8a695351');
      line(ctx, 7, 226, 63, 354, '#9a766150', 2);
      line(ctx, 63, 354, 60, 507, '#9a766150', 2);
      for (let i = 0; i < 7; i++) {
        const y = 260 + i * 42;
        poly(ctx, [[0, y], [19, y + 8], [22, y + 28], [0, y + 18]], '#101920', '#554f45');
        line(ctx, 0, y + 1, 19, y + 9, '#b28d5368', 2);
      }
      ctx.restore();
    }
    for (let lane = 0; lane < 3; lane++) {
      poly(ctx, [...track(ctx, lane, -32), ...track(ctx, lane, 32).reverse()],
        shade(ctx, 0, 130, gate, '#2a303200', '#2d3438c0', PALETTE.road, '#1c2d35'), '#b195665e');
      for (let y = 180; y < gate - 8; y += 21) {
        const x = laneX(lane, y);
        const span = 11 + y / 40;
        line(ctx, x - span, y, x + span, y, '#0c16194d');
        line(ctx, x - span, y + 1, x + span, y + 1, '#d7c6a219');
        if (y % 2 === 0) line(ctx, x, y + 4, x, y + 12, '#d4b6916b', 1.5);
        ellipse(ctx, x - span - 3, y + 9, 1.4, 1.4, color + '8a');
        ellipse(ctx, x + span + 3, y + 9, 1.4, 1.4, color + '8a');
      }
      const x = laneX(lane, 518);
      poly(ctx, [[x - 8, 525], [x, 516], [x + 8, 525], [x, 521]], '#ebae626e');
    }
    metal(ctx, -8, gate - 5, W + 16, 17, 5, '#786a54', '#3d3932', '#16212a', '#c9a37584');
    for (let x = 4; x < W; x += 18) line(ctx, x, gate + 6, x + 6, gate - 2, '#f4b45a7d', 3);
    ctx.fillStyle = shade(ctx, 0, 628, H, '#0b151900', '#080e16');
    ctx.fillRect(0, 628, W, H - 628);
  }

  drawBase(hp, time) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(coreX, coreY);
    const accent = hp > 35 ? PALETTE.cyan : PALETTE.red;
    ellipse(ctx, 0, 17, 122, 48, '#03080bb0');
    poly(ctx, [[-110, 1], [-75, -31], [76, -31], [111, 1], [111, 22], [74, 48], [-74, 48], [-110, 22]],
      shade(ctx, 0, -31, 48, '#4e5755', '#27343b', '#121b25'), '#777d75');
    poly(ctx, [[-103, 5], [-72, -23], [72, -23], [103, 5], [72, 33], [-72, 33]], '#23353d', '#52686a');
    for (const side of [-1, 1]) {
      const x = side * 75;
      metal(ctx, x - 18, -13, 36, 36, 5);
      box(ctx, x - 12, -7, 24, 19, 3, '#14232a', '#7e9a97');
      for (let i = -8; i <= 8; i += 4) line(ctx, x + i, -3, x + i, 7, '#6c8483', 1.4);
      glow(ctx, x + side * 7, 18, 13, accent + '69');
      box(ctx, x - 10, 17, 20, 2, 1, accent);
    }
    metal(ctx, -43, -29, 86, 63, 12, '#818d8b', '#3b5359', '#1a2933', '#839697');
    poly(ctx, [[-37, -17], [-25, -25], [25, -25], [37, -17], [37, 14], [25, 25], [-25, 25], [-37, 14]], '#142830', '#a1a99d');
    const pulse = .55 + Math.sin(time * 3.5) * .12;
    ctx.globalAlpha = pulse;
    glow(ctx, 0, -1, 47, accent + 'cf');
    ctx.globalAlpha = 1;
    ellipse(ctx, 0, -1, 23, 20, '#17474b', accent);
    ellipse(ctx, 0, -1, 15, 13, shade(ctx, 0, -15, 13, '#effff3', accent, '#22766d'));
    ellipse(ctx, -5, -7, 5, 2, '#ffffffbb');
    for (let i = -1; i <= 1; i++) line(ctx, i * 9, 20, i * 9 + 5, 20, accent, 2);
    ctx.restore();
  }

  drawPad(pad, time) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(pad.x, pad.y);
    const tint = TURRETS[pad.type].color;
    ellipse(ctx, 2, 6, 27, 23, '#080c12bd');
    ellipse(ctx, 0, 0, 27, 23, shade(ctx, 0, -23, 23, '#687777', '#263740'), '#8e9a92');
    ellipse(ctx, 0, 0, 21, 18, '#14242d', pad.rank ? tint : '#748a86');
    for (let i = 0; i < 4; i++) {
      const angle = i * TAU / 4 + Math.PI / 4;
      ellipse(ctx, Math.cos(angle) * 24, Math.sin(angle) * 20, 1.7, 1.7, pad.rank ? tint : '#96a29b');
    }
    if (pad.rank) {
      glow(ctx, 0, 0, 31, tint + '67');
      ctx.rotate(pad.angle);
      metal(ctx, -14, -11, 27, 22, 5, '#95a5a7', '#476068', '#162832');
      if (pad.type === 'rocket') {
        metal(ctx, -1, -9, 23, 7, 2, '#af9172', '#64543b', '#252c2e');
        metal(ctx, -1, 2, 23, 7, 2, '#af9172', '#64543b', '#252c2e');
        for (const y of [-5.5, 5.5]) ellipse(ctx, 21, y, 2, 2, tint);
      } else {
        metal(ctx, -1, -4, 23, 8, 2);
        box(ctx, 15, -5, 7, 10, 2, tint);
      }
      ellipse(ctx, -6, 0, 4.7, 4.7, tint, '#ecfff6');
      ctx.rotate(-pad.angle);
      for (let rank = 0; rank < pad.rank; rank++) {
        box(ctx, (rank - (pad.rank - 1) / 2) * 7 - 2, 16, 4, 2, 1, tint);
      }
    } else {
      ctx.globalAlpha = .64 + Math.sin(time * 2 + pad.y) * .17;
      ctx.setLineDash([3, 4]);
      ellipse(ctx, 0, 0, 15, 13, null, tint);
      ctx.setLineDash([]);
      line(ctx, -5, 0, 5, 0, tint, 1.5);
      line(ctx, 0, -5, 0, 5, tint, 1.5);
    }
    ctx.restore();
  }

  drawEnemy(enemy, time, emp = false, showHealth = true) {
    const ctx = this.ctx;
    const { x, y, type, color, flash, hp, maxHp } = enemy;
    const boss = type === 'boss';
    const r = enemy.size;
    const perspective = .62 + .38 * Math.max(0, Math.min(1, y / gate));
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, (y - FIELD.approach + 15) / 33));
    ctx.translate(x, y);
    ctx.scale(perspective, perspective);
    ellipse(ctx, 3, 8, r * 1.35, r * .92, '#080b12ad');
    for (const side of [-1, 1]) {
      const sx = side * r * .8;
      box(ctx, sx - r * .26, -r, r * .52, r * 2.04, 3, '#1b181c', '#797070');
      for (let i = 0; i < 6; i++) {
        const tread = -r + ((i * r / 3 + time * (emp ? 6 : 36)) % (2 * r));
        line(ctx, sx - r * .2, tread, sx + r * .2, tread, '#817471', 1.3);
      }
    }
    poly(ctx, [[-r * .63, -r], [r * .63, -r], [r * .8, r * .57], [r * .47, r], [-r * .47, r], [-r * .8, r * .57]],
      shade(ctx, 0, -r, r, flash ? '#fff3d9' : '#b49a8a', color, '#482b33'), '#261d25');
    box(ctx, -r * .47, -r * .68, r * .94, r * 1.16, 4,
      shade(ctx, 0, -r, r, '#e3b398', '#815553', '#35242d'), '#e8a18b');
    if (boss || type === 'carrier') {
      for (const side of [-1, 1]) {
        metal(ctx, side * r * .43 - r * .12, -r * .4, r * .24, r * 1.48, 3, '#c5b4a3', '#7d5250', '#34282a', '#cb9a8e');
      }
    } else {
      metal(ctx, -r * .15, -r * .22, r * .3, r * 1.23, 2, '#b8a395', '#6a4b4b', '#29232a', '#bb8a7a');
    }
    glow(ctx, 0, r * .23, r, emp ? '#84eaff94' : color + 'aa');
    for (const side of [-1, 1]) ellipse(ctx, side * r * .43, r * .58, r * .1, r * .09, emp ? '#adf9ff' : '#ffe3b1');
    if (showHealth && (hp < maxHp || boss)) {
      box(ctx, -r, -r - 8, r * 2, 4, 1, '#0d151c', '#9c7169');
      box(ctx, -r + 1, -r - 7, (r * 2 - 2) * Math.max(0, hp / maxHp), 2, 1, color);
    }
    ctx.restore();
  }

  addEffects(events) {
    for (const event of events) {
      const { kind, x, y } = event;
      if (kind === 'shot') {
        this.fx.push({ ...event, life: 1, decay: event.type === 'rocket' ? 4 : 11 });
        continue;
      }
      const rings = {
        build: [PALETTE.cyan, 40], breach: [PALETTE.red, 54],
        kill: [event.color, event.heavy ? 81 : 29],
        strike: [PALETTE.gold, SUPPORT.airstrike.radius], emp: [PALETTE.cyan, 575],
      };
      if (rings[kind]) {
        const [color, radius] = rings[kind];
        this.fx.push({ kind: 'ring', x, y, color, radius, life: 1, decay: kind === 'emp' ? .9 : 2.7 });
        if (this.motion && (kind === 'strike' || kind === 'breach' || event.heavy)) this.shake = kind === 'strike' ? 10 : 6;
        const count = this.motion ? (kind === 'strike' || event.heavy ? 38 : 12) : 4;
        for (let i = 0; i < count; i++) {
          const angle = Math.random() * TAU;
          const speed = 20 + Math.random() * radius * 2.2;
          this.fx.push({ kind: 'spark', x, y, color, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
            size: 1 + Math.random() * 3, life: 1, decay: 1.5 + Math.random() * 2 });
        }
      }
      if (kind === 'hit' || kind === 'strike') this.fx.push({ kind: 'flash', x, y, color: event.color || PALETTE.gold,
        radius: kind === 'strike' ? 125 : 17, life: 1, decay: kind === 'strike' ? 3.5 : 8 });
      const text = kind === 'kill' ? '+' + event.points + (event.combo >= 4 ? '  /  ' + event.combo + ' CHAIN' : '') : event.text;
      if (text) this.fx.push({ kind: 'text', x, y: y - 14, text, color: kind === 'notice' ? PALETTE.gold : '#f5fff4', life: 1, decay: 1 });
    }
    if (this.fx.length > 420) this.fx.splice(0, this.fx.length - 420);
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    for (const effect of this.fx) {
      const { kind, x, y, color, life } = effect;
      ctx.globalAlpha = life;
      if (kind === 'shot') {
        const fromX = x + (effect.toX - x) * (1 - life) * .8;
        const fromY = y + (effect.toY - y) * (1 - life) * .8;
        line(ctx, fromX, fromY, effect.toX, effect.toY, color + '60', 5);
        line(ctx, fromX, fromY, effect.toX, effect.toY, color, 1.5);
        glow(ctx, x, y, 16, color + 'b8');
      } else if (kind === 'ring') {
        const radius = 5 + (1 - life) * effect.radius;
        ellipse(ctx, x, y, radius, radius * .77, null, color);
      } else if (kind === 'spark') {
        line(ctx, x, y, x - effect.dx * .035, y - effect.dy * .035, color, effect.size);
        effect.x += effect.dx * dt;
        effect.y += effect.dy * dt;
        effect.dy += 60 * dt;
      } else if (kind === 'flash') {
        glow(ctx, x, y, effect.radius, color + 'ae');
      } else {
        ctx.textAlign = 'center';
        ctx.font = '800 11px system-ui';
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#101923';
        ctx.strokeText(effect.text, x, y);
        ctx.fillStyle = color;
        ctx.fillText(effect.text, x, y);
        ctx.lineWidth = 1;
        effect.y -= dt * 30;
      }
      effect.life -= dt * effect.decay;
    }
    ctx.globalAlpha = 1;
    this.fx = this.fx.filter(effect => effect.life > 0);
  }

  draw(battle, dt) {
    const ctx = this.ctx;
    if (this.terrainColor !== battle.mission.color) this.paintTerrain(battle.mission.color);
    this.clock += dt;
    const idle = battle.phase === 'title';
    const time = idle ? this.clock : battle.time;
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.drawImage(this.terrain, 0, 0, W, H);
    ctx.save();
    if (this.shake) {
      ctx.translate(Math.sin(this.clock * 137) * this.shake, Math.cos(this.clock * 112) * this.shake * .55);
      this.shake = Math.max(0, this.shake - dt * 41);
    }
    for (let i = 0; i < 31; i++) {
      const x = (random(i * 7) * W + time * (i % 3 + 2)) % W;
      const y = 142 + ((random(i * 11) * 410 - time * (i % 5 + 4)) % 410 + 410) % 410;
      ctx.globalAlpha = .2 + .36 * Math.abs(Math.sin(time * 1.5 + i));
      ellipse(ctx, x, y, i % 4 ? .65 : 1.4, i % 4 ? .65 : 1.4, battle.mission.color);
    }
    ctx.globalAlpha = 1;
    this.drawBase(battle.hp, time);
    for (const [i, pad] of battle.pads.entries()) this.drawPad(idle && i < 6 ? { ...pad, rank: 2, angle: -Math.PI / 2 + Math.sin(time + i) * .19 } : pad, time);
    if (idle) {
      for (let i = 0; i < 9; i++) {
        const lane = i % 3;
        const y = 136 + ((i * 47 + time * (this.motion ? 21 : 0)) % 270);
        const type = i === 4 ? 'boss' : i % 2 ? 'armor' : 'scout';
        this.drawEnemy({ x: laneX(lane, y), y, type, size: i === 4 ? 28 : 14, color: '#df795c' }, time, false, false);
      }
      if (this.motion) {
        const pulse = (time * .93) % 1;
        const side = Math.floor(time * .93) % 2;
        const { x, y } = battle.pads[side];
        const impactX = laneX(side * 2, 186);
        if (pulse < .18) {
          ctx.globalAlpha = 1 - pulse / .18;
          line(ctx, x, y, impactX, 186, '#8df9dfb0', 1.4);
          glow(ctx, x, y, 24, '#a0ffe3be');
          glow(ctx, impactX, 186, 19, '#ffd093c9');
          ctx.globalAlpha = 1;
        }
      }
    }
    for (const enemy of battle.enemies) this.drawEnemy(enemy, time, battle.emp > 0);
    if (battle.strike) {
      const { x, y } = battle.strike;
      ctx.setLineDash([5, 6]);
      ellipse(ctx, x, y, SUPPORT.airstrike.radius, SUPPORT.airstrike.radius * .77, null, '#ffd28b');
      ctx.setLineDash([]);
      line(ctx, x - 12, y, x + 12, y, '#f9d2a0', 2);
      line(ctx, x, y - 12, x, y + 12, '#f9d2a0', 2);
      line(ctx, x + 95, y - 161, x, y, '#ffe0a7b7', 3);
    }
    this.drawEffects(battle.phase === 'paused' ? 0 : dt);
    ctx.restore();
  }
}
