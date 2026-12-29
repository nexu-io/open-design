import { WORLD, HERO, RULES, STAGES } from './config.js';

const { width: W, height: H } = WORLD;
const INK = '#392722';
const GOLD = '#ffda80';

export function createRenderer(canvas, reducedMotion = false) {
  const ctx = canvas.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const particles = [];
  const captions = [];
  let shake = 0;
  let flash = 0;
  let time = 0;
  let heroHit = 0;
  let rivalSwing = 0;

  function oval(x, y, rx, ry, fill, stroke, width = 2.5, angle = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }

  function shape(draw, fill, stroke, width = 3) {
    ctx.beginPath();
    draw(ctx);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }

  function line(points, paint, width) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.strokeStyle = paint;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function vertical(top, bottom, colors) {
    const gradient = ctx.createLinearGradient(0, top, 0, bottom);
    colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
    return gradient;
  }

  function background(stage, title) {
    ctx.fillStyle = vertical(0, H, ['#a5dce1', '#f8d9a3', '#416a50']);
    ctx.fillRect(0, 0, W, H);
    if (backdrop.naturalWidth) {
      const scale = Math.max(canvas.width / backdrop.naturalWidth, canvas.height / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale * W / canvas.width;
      const h = backdrop.naturalHeight * scale * H / canvas.height;
      ctx.drawImage(backdrop, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.globalAlpha = 0.20;
    ctx.fillStyle = stage.tint;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.fillStyle = vertical(0, H, title
      ? ['#0c291d00', '#112e2010', '#112e20b8', '#102a22']
      : ['#122a2788', '#193a3010', '#12292120', '#102a22']);
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 20; i++) {
      const x = (i * 97.21 + time * (4 + i % 3)) % W;
      const y = 151 + i * 21 + Math.sin(time * 1.6 + i) * 8;
      ctx.globalAlpha = 0.25 + Math.sin(time + i) * 0.16;
      oval(x, y, 1.3 + i % 3 * 0.45, 1.3 + i % 3 * 0.45, '#fff8c2');
    }
    ctx.globalAlpha = 1;
  }

  function pennants(title) {
    const y = title ? 270 : 195;
    ctx.beginPath();
    ctx.moveTo(-20, y - 17);
    ctx.quadraticCurveTo(210, y + 77, 440, y - 17);
    ctx.strokeStyle = '#60452d';
    ctx.lineWidth = 2;
    ctx.stroke();
    for (let i = 0; i < 11; i++) {
      const x = i * 43 - 9;
      const t = (x + 20) / 460;
      const top = y - 17 + 188 * t * (1 - t);
      const paint = ['#ef7857', '#ffce6d', '#42a794'][i % 3];
      shape(p => {
        p.moveTo(x - 10, top - 1);
        p.lineTo(x + 11, top + (0.5 - t) * 12);
        p.lineTo(x + (0.5 - t) * 10, top + 23);
      }, paint, '#694930', 1.3);
    }
  }

  function post(x, y, scale, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    shape(p => { p.roundRect(-9, -15, 18, 114, 6); },
      vertical(-15, 100, [color, '#453d41', '#211c29']), INK, 2);
    oval(0, -15, 10, 4, '#ffe5a6', INK, 2);
    for (const offset of [6, 35, 62]) {
      shape(p => { p.roundRect(-11, offset, 22, 11, 4); }, color, INK, 2);
      line([[-6, offset + 2], [5, offset + 2]], '#fff0bcaa', 1.5);
    }
    ctx.restore();
  }

  function ring(title) {
    const dy = title ? 14 : 0;
    ctx.save();
    ctx.translate(0, dy);
    shape(p => {
      p.moveTo(57, 354); p.lineTo(363, 354); p.lineTo(498, 566); p.lineTo(-78, 566);
    }, vertical(346, 575, ['#ffdc9e', '#dba777', '#996152']), '#573629', 6);
    ctx.save();
    ctx.globalAlpha = 0.23;
    for (let i = 0; i < 14; i++) {
      line([[62 + i * 23, 356], [-70 + i * 43, 563]], '#fff0bf', 1);
    }
    for (const y of [369, 390, 422, 460, 506, 560]) {
      line([[56 - (y - 354) * 0.63, y], [364 + (y - 354) * 0.63, y]], '#704a4a', 1.5);
    }
    ctx.restore();
    oval(210, 456, 94, 42, '#fff1bf36', '#fff1bf88', 2);
    oval(210, 456, 85, 35, '#fff1bf19', '#fff1bf66', 1);
    shape(p => {
      p.moveTo(210, 431); p.lineTo(256, 456); p.lineTo(210, 481); p.lineTo(164, 456);
    }, '#fff1bf65');
    for (const y of [298, 324, 350]) {
      line([[-19, y + 104], [51, y], [369, y], [439, y + 104]], '#533326', 7);
      line([[-19, y + 102], [51, y - 2], [369, y - 2], [439, y + 102]], y === 324 ? '#ffe2a0' : '#da7159', 4);
      line([[55, y - 3.5], [365, y - 3.5]], '#fff0c9aa', 1);
    }
    post(50, 292, 0.82, '#cf684f');
    post(370, 292, 0.82, '#4ca795');
    ctx.restore();
  }

  function glove(x, y, size, angle, colors) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(size, size);
    shape(p => { p.roundRect(-16, 12, 32, 22, 7); }, vertical(12, 36, [colors[1], colors[2]]), INK);
    shape(p => {
      p.moveTo(-18, 24); p.bezierCurveTo(-34, 12, -33, -15, -16, -23);
      p.bezierCurveTo(6, -33, 31, -20, 30, 1);
      p.bezierCurveTo(30, 15, 19, 27, 10, 28); p.bezierCurveTo(0, 30, -12, 28, -18, 24);
    }, vertical(-26, 29, colors), INK, 3.5);
    oval(18, 12, 10, 12, vertical(0, 24, [colors[0], colors[1]]), colors[2], 2, 0.34);
    oval(-9, -13, 12, 5, '#ffffff65', undefined, 0, -0.25);
    line([[-12, 31], [10, 31]], '#ffe5ae', 2.3);
    ctx.restore();
  }

  function bear(x, y, scale, direction, palette, pose) {
    const { fur, glove: gloves, muzzle = ['#fbeac1', '#d6a476'] } = palette;
    const { reach = 0, side = 0, lean = 0, blink = false, hurt = false } = pose;
    const pitch = y + (hurt ? 4 : 0);
    const verticalScale = scale * Math.min(1, H * canvas.width / (W * canvas.height));
    oval(x + 6, y + 108 * verticalScale, 71 * scale, 13 * verticalScale, '#33223150');
    ctx.save();
    ctx.translate(x, pitch);
    ctx.scale(scale * direction, verticalScale);
    ctx.rotate(lean);
    ctx.lineJoin = 'round';
    for (const foot of [-1, 1]) {
      oval(foot * 26 - 8, 96, 25, 14, vertical(78, 107, fur), INK, 3);
      oval(foot * 26 - 15, 94, 7, 3, '#fbd29572');
    }
    shape(p => {
      p.moveTo(-44, 34); p.bezierCurveTo(-62, 55, -55, 81, -44, 89);
      p.quadraticCurveTo(0, 103, 43, 89); p.bezierCurveTo(63, 65, 53, 39, 39, 29);
    }, vertical(20, 92, fur), INK);
    oval(-1, 59, 32, 25, vertical(38, 86, muzzle));
    shape(p => {
      p.moveTo(-49, 69); p.quadraticCurveTo(0, 83, 49, 67);
      p.lineTo(45, 91); p.quadraticCurveTo(0, 106, -47, 91);
    }, vertical(67, 100, [gloves[0], gloves[1], gloves[2]]), INK);
    line([[-40, 75], [-19, 81], [17, 81], [40, 75]], '#ffe1a4', 2);
    shape(p => { p.roundRect(-9, 76, 20, 13, 4); }, GOLD, '#745035', 1.5);

    oval(48 + reach * 12, 22 - reach * 10, 19, 28, vertical(0, 59, fur), INK, 3, -0.62);
    glove(59 + (side > 0 ? 43 * reach : 0), 18 - (side > 0 ? 27 * reach : 0), 0.91, -0.36, gloves);

    for (const ear of [-1, 1]) {
      oval(ear * 44, -43, 22, 23, vertical(-66, -17, fur), INK, 3.4);
      oval(ear * 45 + 1, -43, 13, 14, vertical(-58, -30, [muzzle[1], '#975f58']));
      oval(ear * 45 - 4, -51, 6, 3, '#ffffff45');
    }
    shape(p => {
      p.moveTo(-56, -28); p.bezierCurveTo(-48, -49, -25, -58, -9, -54);
      p.quadraticCurveTo(-10, -61, -17, -66); p.quadraticCurveTo(-4, -66, 7, -56);
      p.quadraticCurveTo(12, -63, 19, -63); p.lineTo(18, -55);
      p.bezierCurveTo(44, -54, 64, -34, 64, -6);
      p.bezierCurveTo(66, 22, 45, 40, 12, 44);
      p.bezierCurveTo(-20, 48, -47, 36, -56, 20);
      p.bezierCurveTo(-63, 6, -64, -8, -56, -28);
    }, vertical(-54, 48, fur), INK, 3.6);
    oval(-29, -37, 16, 5, '#ffffff25', undefined, 0, -0.36);
    oval(-36, 12, 11, 5, '#f2937778');
    oval(46, 9, 9, 5, '#f2937778');
    oval(12, 19, 36, 23, vertical(-5, 43, muzzle), '#71472e', 1.6);
    for (const eye of [-16, 32]) {
      line([[eye - 10, -27], [eye - 4, -30], [eye + 8, -27 + (eye < 0 ? 4 : 0)]], INK, 4.2);
      if (blink || hurt) {
        line([[eye - 7, -12], [eye, -9], [eye + 7, -13]], INK, 3);
      } else {
        oval(eye, -13, 10, 12, '#fff7db');
        oval(eye + 3, -12, 6, 9, '#362826');
        oval(eye + 4, -16, 2.1, 2.6, '#fff9ed');
      }
    }
    shape(p => {
      p.moveTo(4, 6); p.quadraticCurveTo(15, 1, 24, 5); p.quadraticCurveTo(30, 8, 22, 15);
      p.quadraticCurveTo(16, 21, 11, 16); p.quadraticCurveTo(3, 13, 4, 6);
    }, vertical(2, 17, ['#6d4d42', '#2e2223']));
    oval(13, 7, 4, 1.6, '#fff3d48a');
    shape(p => {
      p.moveTo(5, 25); p.quadraticCurveTo(18, 28, 32, 21);
      p.quadraticCurveTo(27, 39, 15, 34); p.quadraticCurveTo(8, 31, 5, 25);
    }, INK);
    line([[14, 28], [21, 28], [26, 26]], '#fff3cb', 2.4);
    oval(-42 + reach * 10, 47, 22, 26, vertical(22, 76, fur), INK, 3, -0.52);
    glove(-39 + (side < 0 ? 77 * reach : 0), 42 - (side < 0 ? 38 * reach : 0), 1.08 + reach * 0.14, 0.22 - reach * 0.5, gloves);
    ctx.restore();
  }

  function fighters(s, title) {
    const bob = reducedMotion ? 0 : Math.sin(time * 4) * 3.5;
    const palette = STAGES[s.level].palette;
    if (title) {
      bear(292, 363 - bob, 1.21, -1, palette, { lean: 0.11, blink: time % 4.6 > 4.48 });
      bear(126, 380 + bob, 1.39, 1, HERO, { lean: -0.12, blink: time % 3.9 > 3.8 });
      return;
    }
    const windup = s.beat === 'windup';
    const tell = windup ? 1 - s.beatTime / STAGES[s.level].windup : 0;
    const falling = s.phase === 'victory';
    const follow = Math.min(1, rivalSwing / 0.18);
    const rivalX = 264 - follow * 26 + s.side * tell * 15 + s.recoil * 80 + (falling ? 31 : 0);
    const rivalY = 318 + follow * 21 - bob - tell * 16 + (falling ? 40 : 0);
    if (windup) {
      const alpha = 0.36 + tell * 0.48;
      ctx.globalAlpha = alpha;
      oval(rivalX + s.side * 48, rivalY + 17, 38 + 8 * tell, 37 + 8 * tell, '#f564493d', '#ffe587', 2.5);
      ctx.globalAlpha = 1;
    }
    bear(rivalX, rivalY, 1.04, -1, palette, {
      lean: s.side * (tell * 0.21 - follow * 0.3) - s.recoil * 0.8 + (falling ? 0.62 : 0),
      reach: Math.max(tell * 0.38, follow), side: -s.side, hurt: s.recoil > 0 || falling,
      blink: time % 4.6 > 4.48
    });
    const swing = s.move === 'jab' ? Math.min(1, s.moveTime / RULES.jabDelay * 1.35) : 0;
    const combo = s.comboTime ? 0.46 + Math.sin(s.comboTime * 27) ** 2 * 0.54 : 0;
    bear(143 + s.x * 43 + combo * 23, 449 + bob + (s.move === 'weave' ? s.moveTime * 55 : 0), 1.22, 1, HERO, {
      lean: s.x * 0.28 + combo * 0.23 - heroHit * 1.1, reach: Math.max(swing, combo),
      side: combo ? (s.comboHits % 2 ? 1 : -1) : Math.sign(s.x),
      hurt: heroHit > 0 || s.phase === 'gameover', blink: time % 3.9 > 3.8
    });
  }

  function onEvent(event) {
    if (event.type === 'bell' || event.type === 'title') {
      particles.length = 0;
      captions.length = 0;
      shake = flash = heroHit = rivalSwing = 0;
    }
    const { type, points, streak } = event;
    const label = {
      hurt: 'OUCH', dodge: 'CLEAN WEAVE  +100', counter: 'COUNTER',
      charge: 'KO COMBO', uppercut: 'UPPERCUT', jab: streak > 1 ? streak + ' HIT STREAK' : '', combo: ''
    }[type];
    if (label === undefined) return;
    const atHero = type === 'hurt' || type === 'dodge';
    const accent = type === 'hurt' ? '#ff8e7d' : type === 'dodge' ? '#a0ffdd' : GOLD;
    const x = atHero ? 145 : 264;
    const y = atHero ? 435 : 322;
    if (label || points) {
      for (const caption of captions) {
        if (Math.abs(caption.x - x) < 30 && caption.age < 0.35) caption.y -= 17;
      }
      captions.push({ x, y: y - 31, age: 0, label: [label, points ? '+' + points : ''].filter(Boolean).join('  '), accent });
    }
    if (type === 'hurt') heroHit = 0.25;
    if (atHero) rivalSwing = 0.18;
    shake = reducedMotion ? 0 : type === 'uppercut' ? 10 : type === 'hurt' ? 7 : 3.5;
    flash = reducedMotion ? 0 : type === 'uppercut' ? 0.22 : 0;
    const amount = reducedMotion ? 5 : type === 'uppercut' ? 34 : 15;
    for (let i = 0; i < amount && particles.length < RULES.maxParticles; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 37 + Math.random() * 155;
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40,
        life: 0.24 + Math.random() * 0.43, size: 1.5 + Math.random() * 4, accent, angle
      });
    }
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 260 * dt;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle + p.life * 4);
      ctx.globalAlpha = Math.min(1, p.life * 4);
      ctx.fillStyle = p.accent;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size * 1.8, p.size);
      ctx.restore();
    }
    for (let i = captions.length - 1; i >= 0; i--) {
      const caption = captions[i];
      caption.age += dt;
      if (caption.age >= 0.85) { captions.splice(i, 1); continue; }
      const y = caption.y - caption.age * (reducedMotion ? 10 : 53);
      ctx.globalAlpha = Math.min(1, (0.85 - caption.age) * 4);
      ctx.font = '900 17px system-ui';
      ctx.textAlign = 'center';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.strokeText(caption.label, caption.x, y);
      ctx.fillStyle = caption.accent;
      ctx.fillText(caption.label, caption.x, y);
      ctx.globalAlpha = 1;
    }
  }

  function draw(state, dt) {
    time += dt;
    heroHit = Math.max(0, heroHit - dt);
    rivalSwing = Math.max(0, rivalSwing - dt);
    shake = Math.max(0, shake - dt * 32);
    flash = Math.max(0, flash - dt);
    const title = state.phase === 'title';
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.lineCap = ctx.lineJoin = 'round';
    background(STAGES[state.level], title);
    ctx.save();
    if (shake) ctx.translate(Math.sin(time * 102) * shake, Math.cos(time * 113) * shake * 0.6);
    pennants(title);
    ring(title);
    fighters(state, title);
    effects(dt);
    ctx.restore();
    if (flash) {
      ctx.globalAlpha = flash * 0.72;
      ctx.fillStyle = GOLD;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }

  return { draw, onEvent };
}
