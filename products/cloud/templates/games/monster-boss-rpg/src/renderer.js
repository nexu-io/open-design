import { FIELD, MONSTERS, STAGES } from './config.js';

function polygon(ctx, points, fill, edge = '#110e20') {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.15;
    ctx.stroke();
  }
}

function vertical(ctx, y, height, ...colors) {
  const grad = ctx.createLinearGradient(0, y, 0, y + Math.max(1, height));
  colors.forEach((color, i) => grad.addColorStop(i / Math.max(1, colors.length - 1), color));
  return grad;
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function glow(ctx, x, y, radius, color) {
  const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
  grad.addColorStop(0, color);
  grad.addColorStop(1, 'transparent');
  ellipse(ctx, x, y, radius, radius, grad);
}

function glint(ctx, points, color) {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function sword(ctx, x, y, angle) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  polygon(ctx, [-4, 11, 4, 11, 4, -4, -4, -4], '#765048');
  polygon(ctx, [-12, 1, -8, -5, 9, -5, 15, 0, 7, 3, -7, 3], '#f8d990');
  polygon(ctx, [-6, -5, 7, -5, 9, -57, 0, -77, -8, -58], vertical(ctx, -77, 72, '#ffffec', '#96ebff', '#4367aa'));
  polygon(ctx, [0, -76, 2, -8, 7, -6, 9, -57], '#edfdff', null);
  ctx.restore();
}

function hero(ctx, x, y, time, s, size) {
  const bob = Math.sin(time * 4) * 1.8;
  const strike = s?.strike || 0;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ellipse(ctx, 1, 0, 36, 6, '#0a0815b5');
  ctx.translate(0, -bob);
  ctx.rotate(strike ? .17 : -.03);
  const steel = vertical(ctx, -121, 116, '#d9ecf8', '#7a90b7', '#323d68');
  const frost = vertical(ctx, -100, 63, '#ecfdff', '#859bd1', '#3d4b7d');
  const cape = vertical(ctx, -105, 98, '#d794bb', '#813c79', '#291a46');
  polygon(ctx, [-14, -106, -31, -85, -43, -38, -58, -14 + bob, -29, -25, -13, -15, 4, -42, 15, -91], cape);
  polygon(ctx, [-32, -73, -41, -39, -55, -17 + bob, -33, -25, -23, -64], '#b966945f', null);
  polygon(ctx, [-17, -59, 5, -61, 12, -25, 8, -5, 17, -1, -9, 0, -13, -23], steel);
  polygon(ctx, [2, -57, 25, -62, 27, -31, 35, -9, 45, -5, 27, -1, 16, -18, 9, -35], frost);
  polygon(ctx, [-11, -22, 6, -26, 9, -16, -6, -11], '#c0d6eb');
  polygon(ctx, [25, -31, 32, -19, 27, -10, 18, -25], '#91a8cf');
  polygon(ctx, [-20, -91, 0, -104, 24, -94, 25, -67, 15, -54, -12, -57, -22, -72], frost);
  polygon(ctx, [-9, -83, 7, -75, 22, -83, 16, -72, 6, -66, -7, -72], '#deebfd', null);
  polygon(ctx, [-17, -63, 14, -65, 25, -59, 19, -53, -14, -53], '#423652');
  polygon(ctx, [2, -63, 11, -63, 13, -56, 5, -54], '#f3ce80');
  polygon(ctx, [-26, -102, -11, -106, 1, -93, -8, -82, -29, -86, -35, -94], steel);
  polygon(ctx, [-29, -96, -17, -102, -7, -95, -18, -92], '#e2ecf7', null);
  polygon(ctx, [5, -115, -12, -116, -16, -132, -4, -145, 14, -142, 29, -129, 26, -115, 15, -104, 0, -105], frost);
  polygon(ctx, [-11, -134, -4, -143, 14, -140, 26, -129, 2, -131], '#e5e9f1', null);
  polygon(ctx, [0, -129, 25, -128, 28, -122, 14, -118, 3, -120], '#24213f');
  polygon(ctx, [9, -126, 25, -126, 22, -123, 10, -122], '#b6faff', null);
  polygon(ctx, [-6, -141, -14, -153, -28, -148, -38, -151, -34, -140, -20, -137], '#b66d9f');
  polygon(ctx, [19, -94, 27, -91, strike ? 52 : 42, strike ? -90 : -71, strike ? 53 : 37, strike ? -82 : -64, 20, -74, 12, -86], frost);
  sword(ctx, strike ? 50 : 37, strike ? -86 : -68, strike ? 1.23 : .55 + Math.sin(time * 3) * .045);
  glint(ctx, [-26, -97, -13, -103, -6, -96], '#fffbefcf');
  glint(ctx, [-6, -141, 12, -140, 23, -131], '#fffbefbd');
  glint(ctx, [-11, -85, 7, -77, 20, -83], '#f2faffc2');
  if (s?.ward) {
    ctx.strokeStyle = '#c8a6f0b0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(4, -70, 46, 75, 0, -.9, 1.95);
    ctx.stroke();
  }
  ctx.restore();
}

function monster(ctx, x, y, time, e, stage, size) {
  const boss = e.boss;
  const swing = e.swing ? Math.sin(e.swing / .28 * Math.PI) * 36 : 0;
  const bob = Math.sin(time * 3.4) * (e.kind === 'wraith' && !boss ? 6 : 2);
  const { light, mid, dark, eye } = MONSTERS[e.kind];
  ctx.save();
  ctx.translate(x - swing + (e.hit ? 8 * e.hit / .18 : 0), y);
  ctx.scale(size, size);
  ellipse(ctx, 0, 1, 40, 7, '#090610c9');
  ctx.translate(0, -bob);
  ctx.rotate(e.tell ? .11 : -.025);
  if (e.hit) ctx.filter = 'brightness(1.5)';
  const armor = vertical(ctx, -141, 141, boss ? stage.aura : light, mid, dark);
  const coat = vertical(ctx, -111, 105, mid, dark);
  if (boss) {
    glow(ctx, 0, -87, 88, stage.aura + '63');
    polygon(ctx, [-24, -103, -44, -115, -65, -109, -53, -84, -72, -53, -47, -59, -54, -12, -16, -34, 16, -32, 60, -10, 49, -58, 70, -55, 54, -84, 66, -117, 40, -110, 21, -99], coat);
    polygon(ctx, [-61, -107, -43, -99, -38, -82, -52, -85], mid);
    polygon(ctx, [61, -112, 43, -97, 36, -76, 53, -85], mid);
  }
  if (e.kind === 'wraith' && !boss) {
    polygon(ctx, [-26, -84, 16, -93, 34, -67, 37, -29, 53, -17, 21, -24, 27, -4, 1, -22, -15, -13, -12, -33, -44, -24, -35, -63], coat);
    polygon(ctx, [-30, -72, -39, -60, -57, -48, -52, -39, -28, -49, -17, -66], armor);
    polygon(ctx, [-25, -90, -8, -122, 10, -134, 26, -113, 31, -90, 10, -100, 4, -76], armor);
  } else {
    polygon(ctx, [-20, -59, 3, -60, 6, -28, -3, -6, -21, -1, -32, -5, -23, -18], coat);
    polygon(ctx, [6, -56, 27, -60, 35, -33, 28, -12, 38, -4, 13, -1, 8, -12, 15, -34], armor);
    polygon(ctx, [-27, -105, -3, -112, 26, -105, 32, -78, 23, -56, 1, -49, -23, -57, -30, -78], armor);
    polygon(ctx, [-25, -92, -4, -78, 18, -77, 29, -88, 19, -63, 1, -53, -18, -63], coat);
    polygon(ctx, [-43, -105, -25, -114, -15, -94, -27, -81, -45, -87, -51, -94], armor);
    polygon(ctx, [-44, -90, -27, -85, -37, -69, -49, -61, -47, -54, -60, -55, -63, -65], coat);
    polygon(ctx, [23, -108, 41, -104, 51, -90, 42, -80, 24, -82, 18, -96], armor);
    polygon(ctx, [43, -90, 51, -79, 54, -56, 47, -49, 39, -55, 42, -72, 35, -83], coat);
    if (boss || e.kind === 'beast') {
      polygon(ctx, [-18, -117, -29, -131, -36, -158, -25, -147, -16, -141, -9, -126], armor);
      polygon(ctx, [13, -121, 26, -141, 29, -160, 35, -153, 37, -134, 25, -115], armor);
    }
    if (boss) polygon(ctx, [-12, -131, -11, -152, -4, -145, 3, -163, 10, -145, 18, -155, 18, -128], '#ddbb87');
    polygon(ctx, [-25, -126, -10, -138, 11, -137, 26, -125, 25, -104, 9, -92, -8, -94, -25, -105], armor);
  }
  polygon(ctx, [-22, -122, -8, -126, 16, -121, 18, -108, 3, -97, -12, -101, -23, -111], dark);
  glow(ctx, -8, -114, 20, eye + '58');
  polygon(ctx, [-20, -118, -8, -116, -6, -111, -16, -112], eye, null);
  polygon(ctx, [-1, -116, 11, -119, 9, -113, 0, -111], eye, null);
  if (boss) {
    polygon(ctx, [-10, -78, 1, -90, 13, -78, 0, -63], '#291e38');
    polygon(ctx, [-6, -78, 1, -84, 9, -78, 0, -69], stage.aura, null);
    polygon(ctx, [47, -64, 54, -62, 62, -26, 55, -22], '#e3c187');
    polygon(ctx, [55, -29, 66, -33, 78, -4, 72, 19, 59, 8, 57, -12, 48, -24], vertical(ctx, -34, 54, eye, mid, dark));
    glint(ctx, [-60, -109, -45, -111, -33, -105], '#f7ddf59a');
    glint(ctx, [20, -99, 42, -102, 48, -94], '#f7ddf59a');
    glint(ctx, [-23, -93, -10, -83, -2, -82], '#f7ddf59a');
    glint(ctx, [52, -23, 65, -30, 75, -5], '#fff1cfad');
    ctx.globalCompositeOperation = 'screen';
    glow(ctx, 0, -78, 16, stage.aura + '7d');
  }
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.bg = new Image();
    this.bg.src = './assets/bg.jpg';
    this.fx = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const density = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(w * density);
    this.canvas.height = Math.round(h * density);
    this.height = h * FIELD.width / w;
    this.scale = this.canvas.width / FIELD.width;
  }

  reset() {
    this.fx.length = 0;
    this.shake = 0;
  }

  cue(event, stage) {
    const { type, x, damage, gold, critical, combo } = event;
    if (!['slash', 'skill', 'kill', 'hurt', 'interrupt'].includes(type)) return;
    const heavy = type === 'skill' || type === 'kill';
    const color = type === 'hurt' ? '#ff8b8e' : type === 'kill' ? '#ffd792' : type === 'skill' ? stage.aura : '#d5edff';
    if (!this.reduced) this.shake = Math.max(this.shake, heavy ? 7 : 3);
    const label = type === 'interrupt' ? 'INTERRUPTED' : gold ? '+' + gold + ' gold' : (critical ? 'CRIT ' : '') + (type === 'hurt' ? '−' : '') + damage;
    const offset = gold ? 24 : combo % 2 ? -13 : 12;
    this.fx.push({
      kind: 'label', x: Math.min(347, x + offset), y: gold ? -87 : type === 'interrupt' ? -162 : -111,
      color, label, life: .68, max: .68, heavy,
    });
    if (type === 'slash' || type === 'skill') this.fx.push({ kind: 'arc', x, y: -67, color, life: .32, max: .32, heavy, flip: combo % 2 });
    for (let i = 0; i < (this.reduced ? 3 : heavy ? 20 : 8); i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 30 + Math.random() * 150;
      const life = .28 + Math.random() * .32;
      this.fx.push({ kind: 'spark', x, y: -64, color, life, max: life, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed, size: 1 + Math.random() * 3 });
    }
    if (combo > 1 && combo % 5 === 0) {
      this.fx.push({ kind: 'label', x: 195, y: -174, color: '#ffd28c', label: combo + ' HIT COMBO', life: .95, max: .95, heavy: true });
    }
    if (this.fx.length > 170) this.fx.splice(0, this.fx.length - 170);
  }

  scenery(ctx, h, floor, t, stage) {
    const w = FIELD.width;
    ctx.fillStyle = vertical(ctx, 0, h, '#23183a', '#494063', '#1c2538', '#110d1d');
    ctx.fillRect(0, 0, w, h);
    if (this.bg.naturalWidth) {
      const scale = Math.max(w / this.bg.naturalWidth, h / this.bg.naturalHeight);
      const bw = this.bg.naturalWidth * scale;
      const bh = this.bg.naturalHeight * scale;
      ctx.drawImage(this.bg, (w - bw) * .59, (h - bh) * .79, bw, bh);
    }
    ctx.fillStyle = vertical(ctx, 0, h, '#21142b80', '#23163948', '#24132c56', '#150d20af');
    ctx.fillRect(0, 0, w, h);
    glow(ctx, 274, floor - 108, 180, stage.aura + '47');
    glow(ctx, 77, floor - 36, 100, '#f8ad6a34');
    const shade = ctx.createRadialGradient(194, h * .53, 60, 194, h * .53, Math.max(266, h * .59));
    shade.addColorStop(0, 'transparent');
    shade.addColorStop(1, '#0c091be8');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);
    ellipse(ctx, 194, floor + 2, 185, 18, '#100c1a8c');
    const rim = ctx.createLinearGradient(15, 0, 375, 0);
    rim.addColorStop(0, 'transparent');
    rim.addColorStop(.48, '#d6a8d16b');
    rim.addColorStop(1, 'transparent');
    ctx.fillStyle = rim;
    ctx.fillRect(15, floor + 5, 360, 1);
    for (let i = 0; i < 27; i++) {
      const x = (i * 83 + Math.sin(t * .7 + i) * 16 + 400) % 390;
      const y = h * .28 + ((i * 59 - t * (6 + i % 8)) % (h * .57) + h * .57) % (h * .57);
      const alpha = .25 + (Math.sin(t * 2 + i) + 1) * .24;
      ctx.globalAlpha = alpha;
      if (i % 4 === 0) glow(ctx, x, y, 8, '#e8b9ffba');
      ellipse(ctx, x, y, i % 4 === 0 ? 1.6 : .95, 1.2, i % 3 ? '#f6cf9c' : '#ded0ff');
    }
    ctx.globalAlpha = 1;
  }

  effects(ctx, floor, dt) {
    for (const fx of this.fx) {
      fx.life -= dt;
      const alpha = Math.max(0, fx.life / fx.max);
      if (!alpha) continue;
      ctx.globalAlpha = alpha;
      if (fx.kind === 'spark') {
        fx.x += fx.dx * dt;
        fx.y += fx.dy * dt;
        fx.dy += 140 * dt;
        glow(ctx, fx.x, floor + fx.y, 8, fx.color + '85');
        ellipse(ctx, fx.x, floor + fx.y, fx.size, fx.size * .72, fx.color);
      } else if (fx.kind === 'label') {
        fx.y -= dt * 37;
        ctx.font = (fx.heavy ? 'bold 20px' : 'bold 15px') + ' system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#211226';
        ctx.lineWidth = 4;
        ctx.strokeText(fx.label, fx.x, floor + fx.y);
        ctx.fillStyle = fx.color;
        ctx.fillText(fx.label, fx.x, floor + fx.y);
      } else {
        ctx.save();
        ctx.translate(fx.x - 12, floor + fx.y);
        ctx.rotate(fx.flip ? -.6 : .57);
        for (const [color, weight] of [[fx.color, 8], ['#fff9e8', 2]]) {
          ctx.strokeStyle = color;
          ctx.shadowColor = fx.color;
          ctx.shadowBlur = 12;
          ctx.lineWidth = weight * alpha;
          ctx.beginPath();
          ctx.ellipse(0, 0, fx.heavy ? 83 : 54, fx.heavy ? 28 : 15, 0, Math.PI, 5.9);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    this.fx = this.fx.filter(fx => fx.life > 0);
  }

  draw(s, time, dt, selection) {
    if (!this.height) return;
    const { ctx, height: h, scale } = this;
    const title = s.phase === 'title';
    const stage = STAGES[title ? selection : s.stage];
    const floor = title ? h * .685 : Math.min(h * .665, h - 219);
    const actorSize = Math.min(1, h / 710);
    const t = this.reduced ? 0 : time;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.scenery(ctx, h, floor, t, stage);
    this.shake = Math.max(0, this.shake - dt * 28);
    ctx.save();
    ctx.translate(Math.sin(t * 125) * this.shake, Math.cos(t * 98) * this.shake * .35);
    const enemy = title ? { boss: true, x: 278, kind: stage.order.at(-1) } : s.enemy;
    if (enemy?.boss) {
      const auraX = Math.min(enemy.x, 301);
      const auraY = floor - 108 * actorSize;
      ctx.save();
      ctx.translate(auraX, auraY);
      ctx.rotate(t * .07);
      ctx.strokeStyle = stage.aura + '59';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, 99 * actorSize, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.setLineDash([2, 8]);
      ctx.strokeStyle = stage.aura + '8f';
      ctx.beginPath();
      ctx.arc(0, 0, 105 * actorSize, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.restore();
    }
    if (enemy && enemy.tell) {
      const pulse = .22 + Math.sin(t * 25) ** 2 * .36;
      ctx.globalAlpha = pulse;
      ellipse(ctx, enemy.x, floor + 2, enemy.boss ? 72 : 44, 11, '#f47b61');
      ctx.globalAlpha = 1;
    }
    if (enemy) monster(ctx, enemy.x, floor, t, enemy, stage, actorSize * (enemy.boss ? 1.35 : .79));
    hero(ctx, title ? 104 : s.x, floor, t, title ? null : s, actorSize * 1.01);
    if (s.hurt) glow(ctx, s.x - 4, floor - 66, 61, '#fd657e42');
    this.effects(ctx, floor, dt);
    ctx.restore();
  }
}
