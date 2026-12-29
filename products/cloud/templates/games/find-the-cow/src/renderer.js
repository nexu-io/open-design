import { FIELDS, SETTINGS } from './config.js';
import { COW, MARK } from './game.js';

const TAU = Math.PI * 2;
const oval = (ctx, x, y, rx, ry, fill, turn = 0) => {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, turn, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
};

function rounded(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, y, end, ...colors) {
  const paint = ctx.createLinearGradient(0, y, 0, end);
  colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
  return paint;
}

function path(ctx, shape, fill, outline, width = 1.4) {
  const line = new Path2D(shape);
  ctx.fillStyle = fill;
  ctx.fill(line);
  if (outline) {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = outline;
    ctx.lineWidth = width;
    ctx.stroke(line);
  }
}

function line(ctx, coords, stroke, width) {
  ctx.beginPath();
  ctx.moveTo(coords[0], coords[1]);
  for (let i = 2; i < coords.length; i += 2) ctx.lineTo(coords[i], coords[i + 1]);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  ctx.stroke();
}

function sprig(ctx, x, y, scale, color, lean) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(lean);
  ctx.scale(scale, scale);
  path(ctx, 'M-2 0 Q-7-23 -17-35 Q-3-32 1-13 Q1-32 8-48 Q13-34 5-13 Q15-30 23-30 Q16-13 5 0Z', color);
  ctx.restore();
}

function scenery(ctx, w, h, picture) {
  ctx.fillStyle = gradient(ctx, 0, h, '#769689', '#e4c48c', '#2b5b49');
  ctx.fillRect(0, 0, w, h);
  if (picture.naturalWidth) {
    const scale = Math.max(w / picture.naturalWidth, h / picture.naturalHeight);
    const iw = picture.naturalWidth * scale, ih = picture.naturalHeight * scale;
    ctx.globalAlpha = 0.55;
    ctx.drawImage(picture, (w - iw) / 2, (h - ih) / 2, iw, ih);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = gradient(ctx, 0, h * .71, '#34594a87', '#ffd58b4f', '#607e605c');
  ctx.fillRect(0, 0, w, h);
  const sunX = w * .57, sunY = h * .23, sunR = Math.min(w, h) * .18;
  const halo = ctx.createRadialGradient(sunX, sunY, sunR * .19, sunX, sunY, sunR * 2.5);
  halo.addColorStop(0, '#fff3bbdd');
  halo.addColorStop(1, '#ffe6ad00');
  oval(ctx, sunX, sunY, sunR * 2.5, sunR * 2.5, halo);
  oval(ctx, sunX, sunY, sunR * .62, sunR * .62, gradient(ctx, sunY - sunR, sunY + sunR, '#fff5c7', '#ffda8cb0'));
  for (let i = 0; i < 6; i++) {
    const x = ((i * .387 + .14) % 1) * w, y = h * (.15 + (i % 4) * .061);
    const span = Math.min(w, 700) * (.05 + .009 * i);
    oval(ctx, x, y, span, span * .11, '#fff2cc43');
    oval(ctx, x - span * .47, y + span * .07, span * .7, span * .065, '#fff2cc35');
  }
  const ridges = [
    [.50, .085, '#7c9780', '#799178'],
    [.56, .09, '#6d987b', '#5a8569'],
    [.65, .13, '#53866c', '#386c56'],
    [.75, .13, '#386e56', '#204d3e'],
    [.90, .16, '#245843', '#173c32'],
  ];
  ridges.forEach(([height, wave, light, dark], i) => {
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * height);
    for (let p = 0; p <= 30; p++) {
      const t = p / 30;
      const y = Math.sin(t * (6.8 + i * .47) + .4 + i * .9) * wave + Math.sin(t * 16 + i) * wave * .14;
      ctx.lineTo(t * w, (height + y) * h);
    }
    ctx.lineTo(w, h);
    ctx.fillStyle = gradient(ctx, h * (height - wave), h, light, dark);
    ctx.fill();
  });

  // A distant barn and fence sit on the left-hand ridge.
  const barnX = w * (w > 710 ? .25 : .15), barnY = h * .563, unit = Math.min(w, h) / 420;
  ctx.save();
  ctx.translate(barnX, barnY);
  ctx.scale(unit, unit);
  path(ctx, 'M-22 17V-5L0-21 23-5V17Z', '#9b6757');
  path(ctx, 'M-26-4L0-24 27-4 23-3 0-19 -22-2Z', '#594d45');
  rounded(ctx, -7, 2, 14, 15, 1, '#634c40');
  rounded(ctx, -3, -11, 6, 6, 1, '#edcc93');
  for (let i = 0; i < 5; i++) rounded(ctx, 34 + i * 15, 7 + i * 2, 2.2, 12, 1, '#d5b984b5');
  line(ctx, [34, 12, 95, 20], '#d5b984b5', 2);
  ctx.restore();

  for (let i = 0; i < 82; i++) {
    const phase = (i * .6180339) % 1, x = phase * w, y = (.65 + ((i * .1919) % 1) * .34) * h;
    const size = (.11 + ((i * .2246) % 1) * .58) * Math.min(1.25, unit);
    sprig(ctx, x, y, size, ['#183f32ad', '#80a26b57', '#c0c8844c'][i % 3], (phase - .5) * .8);
    if (i % 5 === 0) oval(ctx, x + 8, y - size * 27, size * 3.7, size * 2.8, i % 2 ? '#ffdda495' : '#efa8849b');
  }
  const shade = ctx.createRadialGradient(w * .5, h * .37, Math.min(w, h) * .27, w * .5, h * .5, Math.max(w, h) * .69);
  shade.addColorStop(0, '#16382d00');
  shade.addColorStop(1, '#0c2826c9');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
}

function cow(ctx, x, y, scale, mascot = false, blink = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const outline = '#523931';
  if (mascot) {
    oval(ctx, 0, 66, 66, 14, '#1f3e2c48');
    path(ctx, 'M-42 35 Q-65 49 -62 65 Q-42 78 42 75 Q67 68 57 51 Q50 41 35 37Z', gradient(ctx, 31, 76, '#ffefcc', '#d2aa82'), outline);
    path(ctx, 'M-35 38 Q0 53 42 36 L32 55 8 71 -17 56 -36 54Z', gradient(ctx, 36, 70, '#fabb66', '#bd583e'), '#8e513b');
    path(ctx, 'M32 50 Q50 44 51 56 Q51 61 35 60 Q51 63 46 69 Q40 70 30 58Z', '#cc684b', '#8e513b');
    path(ctx, 'M-8 55L8 62 22 53 8 69Z', '#ffdb91');
  }
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    path(ctx, 'M-26-35 Q-41-38 -39-57 Q-37-61 -34-53 Q-31-46 -22-44Z', gradient(ctx, -58, -35, '#fff1bd', '#d8a55e'), outline);
    path(ctx, 'M-33-20 Q-63-32 -65-17 Q-65 1 -39 5Z', gradient(ctx, -28, 6, '#9d694f', '#654338'), outline);
    path(ctx, 'M-41-17 Q-60-26 -59-16 Q-56-7 -43-4Z', gradient(ctx, -21, -4, '#eda7a0', '#c57b76'));
    ctx.restore();
  }
  path(ctx, 'M-49-13 Q-49-37 -30-41 Q-9-49 19-43 Q45-41 49-20 L50 13 Q48 39 23 48 Q0 54 -24 48 Q-51 36 -51 14Z',
    gradient(ctx, -47, 50, '#fff9e8', '#fdefd4', '#d9b08f'), outline, 1.8);
  path(ctx, 'M-46-30 Q-32-48 -12-42 Q-6-31 -15-24 Q-24-18 -22-11 Q-21 4 -37 4 Q-44 5 -50-1L-49-14Z',
    gradient(ctx, -45, 5, '#987059', '#674537'));
  path(ctx, 'M-10-41 Q-12-47 -17-51 Q-8-54 0-47 Q5-54 16-51 L12-45 Q25-47 27-40 Q9-36 -10-41Z',
    gradient(ctx, -54, -36, '#fff9e4', '#f5dfb4'), '#8b664e', 1.15);
  oval(ctx, -34, 11, 8.5, 4.8, '#eeaa9ba8', .1);
  oval(ctx, 34, 11, 8.5, 4.8, '#eeaa9bb8', -.1);
  for (const eye of [-22, 22]) {
    if (blink) {
      line(ctx, [eye - 5, -4, eye, -2, eye + 5, -4], outline, 2.5);
    } else {
      oval(ctx, eye, -5, 5.8, 8, '#37292b', .05);
      oval(ctx, eye - 1.7, -8.1, 2.0, 2.45, '#fffdf2');
    }
  }
  ctx.beginPath();
  ctx.ellipse(0, 23, 35, 20, 0, 0, TAU);
  ctx.fillStyle = gradient(ctx, 3, 44, '#ffd9c4', '#e6a19c', '#ca787e');
  ctx.fill();
  ctx.strokeStyle = '#aa6965';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  oval(ctx, -12, 12, 10, 2.6, '#fff5dd92', -.13);
  oval(ctx, -13, 21, 3.9, 2.8, '#9c5d5f', .22);
  oval(ctx, 13, 21, 3.9, 2.8, '#9c5d5f', -.22);
  ctx.beginPath();
  ctx.moveTo(-7, 29);
  ctx.quadraticCurveTo(0, 35, 7, 29);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#894e56';
  ctx.lineWidth = 1.7;
  ctx.stroke();
  ctx.restore();
}

function watermark(ctx, x, y, s, region, ink) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(region * .32);
  ctx.globalAlpha = .20;
  const petals = 2 + (region % 4);
  for (let n = 0; n < petals; n++) {
    ctx.rotate(TAU / petals);
    oval(ctx, 0, -s * .58, s * (.18 + region * .012), s * .49, ink, region * .1);
  }
  ctx.restore();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const back = backdrop.getContext('2d');
  const picture = new Image();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const popups = [];
  let width = 1, height = 1, scale = 1, age = 0, rumble = 0, flash = null, dirty = true;
  let board = null;
  picture.onload = () => { dirty = true; };
  picture.src = SETTINGS.background;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    scale = Math.min(SETTINGS.maxPixelRatio, window.devicePixelRatio || 1);
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    canvas.width = backdrop.width = Math.round(width * scale);
    canvas.height = backdrop.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    dirty = true;
  }

  function layout(rect, size) {
    const inset = rect.width < 200 ? 6 : 9;
    board = { x: rect.left + inset, y: rect.top + inset, unit: (rect.width - inset * 2) / size, size, inset };
  }

  function hit(x, y) {
    if (!board) return -1;
    const row = Math.floor((y - board.y) / board.unit);
    const col = Math.floor((x - board.x) / board.unit);
    return row >= 0 && col >= 0 && row < board.size && col < board.size ? row * board.size + col : -1;
  }

  function point(cell) {
    return { x: board.x + (cell % board.size + .5) * board.unit, y: board.y + (Math.floor(cell / board.size) + .5) * board.unit };
  }

  function drawBoard(run, keyboard) {
    const { x, y, unit, size, inset } = board;
    const span = unit * size;
    const radius = Math.min(10, unit * .23);
    ctx.save();
    ctx.translate(reducedMotion.matches ? 0 : Math.sin(age * 150) * rumble, 0);
    ctx.shadowColor = '#102820b0';
    ctx.shadowBlur = 19;
    ctx.shadowOffsetY = 7;
    rounded(ctx, x - inset, y - inset, span + inset * 2, span + inset * 2, radius + inset, '#422f23');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    rounded(ctx, x - inset + 1, y - inset + 1, span + inset * 2 - 2, span + inset * 2 - 2, radius + inset - 1,
      gradient(ctx, y - inset, y + span + inset, '#e7b67b', '#8d5436', '#754332'));
    rounded(ctx, x - 2, y - 2, span + 4, span + 4, radius + 2, '#513b34');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, span, span, radius);
    ctx.clip();
    const regions = run.level.regions;
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const i = row * size + col, region = regions[i];
        const [light, dark, ink] = FIELDS[region];
        const left = x + col * unit, top = y + row * unit;
        const center = point(i);
        ctx.fillStyle = gradient(ctx, top, top + unit, light, dark);
        ctx.fillRect(left, top, unit + .5, unit + .5);
        ctx.fillStyle = '#ffffff59';
        ctx.fillRect(left + 1, top + 1, unit - 2, 1);
        ctx.fillStyle = '#463c3026';
        ctx.fillRect(left, top + unit - 1, unit, 1);
        ctx.fillRect(left + unit - 1, top, 1, unit);
        watermark(ctx, center.x, center.y, unit * .19, region, ink);

        if (flash?.cell === i && flash.life > 0) {
          ctx.globalAlpha = Math.min(.55, flash.life);
          ctx.fillStyle = flash.color;
          ctx.fillRect(left, top, unit, unit);
          ctx.globalAlpha = 1;
        }
        if (run.report.conflicts.has(i)) {
          rounded(ctx, left + 3, top + 3, unit - 6, unit - 6, unit * .16, '#a92e3a75');
          ctx.strokeStyle = '#9d2339';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        if (run.cells[i] === MARK) {
          ctx.lineCap = 'round';
          const d = unit * .105;
          line(ctx, [center.x - d, center.y - d, center.x + d, center.y + d], ink, Math.max(2, unit * .044));
          line(ctx, [center.x - d, center.y + d, center.x + d, center.y - d], ink, Math.max(2, unit * .044));
        } else if (run.cells[i] === COW) {
          const rise = !reducedMotion.matches && flash?.cell === i ? Math.sin(flash.life * 15) * flash.life * unit * .11 : 0;
          oval(ctx, center.x, center.y + unit * .27, unit * .31, unit * .089, '#382c2c4a');
          cow(ctx, center.x, center.y - unit * .015 - rise, unit * .0061);
        }
        if (keyboard && i === run.cursor) {
          ctx.beginPath();
          ctx.roundRect(left + 3, top + 3, unit - 6, unit - 6, unit * .12);
          ctx.strokeStyle = '#2d3f35';
          ctx.lineWidth = 4;
          ctx.stroke();
          ctx.strokeStyle = '#fff6d6';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
    }
    ctx.beginPath();
    for (let i = 0; i < regions.length; i++) {
      const col = i % size, row = Math.floor(i / size);
      const left = x + col * unit, top = y + row * unit;
      if (col > 0 && regions[i] !== regions[i - 1]) {
        ctx.moveTo(left, top);
        ctx.lineTo(left, top + unit);
      }
      if (row > 0 && regions[i] !== regions[i - size]) {
        ctx.moveTo(left, top);
        ctx.lineTo(left + unit, top);
      }
    }
    ctx.lineCap = 'square';
    ctx.strokeStyle = '#493b37';
    ctx.lineWidth = unit > 45 ? 2.4 : 1.7;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  function drawMascot(rect) {
    if (!rect.width || rect.height < 10) return;
    const motion = reducedMotion.matches ? 0 : Math.sin(age * 2.2);
    const size = Math.min(rect.height * .53, rect.width * .57, 270);
    const x = rect.left + rect.width / 2, y = rect.bottom - Math.min(rect.height * .45, size * .62);
    const halo = ctx.createRadialGradient(x, y, size * .14, x, y, size * .74);
    halo.addColorStop(0, '#ffdf9960');
    halo.addColorStop(1, '#ffdf9900');
    oval(ctx, x, y, size * .74, size * .74, halo);
    oval(ctx, x, y + size * .60, size * .69, size * .105, '#173e3373');
    for (let i = 0; i < 14; i++) {
      const side = i % 2 ? 1 : -1;
      const offset = .29 + i * .016;
      sprig(ctx, x + side * size * offset, y + size * (.58 + (i % 3) * .017),
        size * (.004 + (i % 4) * .0015), i % 3 ? '#417557' : '#91aa65', side * (.35 + motion * .03));
    }
    cow(ctx, x, y + motion * size * .012, size / 120, true, !reducedMotion.matches && age % 4.4 > 4.23);
    for (let i = 0; i < 11; i++) {
      const phase = i * 2.4, drift = reducedMotion.matches ? 1 : Math.sin(phase + age * 1.4);
      const dotX = x + Math.cos(phase) * size * (.56 + i * .012);
      const dotY = y + Math.sin(phase) * size * .48 + drift * 8;
      oval(ctx, dotX, dotY, 1.4 + (i % 3) * .54, 1.4 + (i % 3) * .54, i % 3 ? '#fff0b997' : '#ffcb75');
    }
  }

  function respond(event, run) {
    if (event.kind === 'start' || run.phase === 'title') {
      particles.length = popups.length = 0;
      flash = null;
      rumble = 0;
    }
    if (!board || event.cell === undefined || event.kind === 'cursor') return;
    const impact = event.kind === 'conflict';
    const celebration = run.phase === 'victory';
    const color = impact ? '#ff725f' : '#fff1aa';
    flash = { cell: event.cell, color, life: .52 };
    if (event.points && !celebration) {
      popups.push({ cell: event.cell, life: .86,
        text: run.streak > 1 ? `+${event.points}  ·  ×${run.streak}` : `+${event.points}` });
    }
    if (reducedMotion.matches) return;
    if (impact || celebration) rumble = impact ? 3.7 : 2.6;
    const origin = point(event.cell);
    const count = celebration ? 45 : event.kind === 'mark' ? 4 : 12;
    for (let i = 0; i < count; i++) {
      const turn = i * 2.399, speed = 20 + Math.random() * (celebration ? 155 : 63);
      const palette = ['#ffe8a0', '#ffb273', '#e2ffb3', '#70c6b1', '#efafb9'];
      particles.push({ x: origin.x, y: origin.y, dx: Math.cos(turn) * speed, dy: Math.sin(turn) * speed - 40,
        size: 1.5 + Math.random() * 4, angle: turn, color: impact ? color : palette[i % palette.length],
        life: .37 + Math.random() * (celebration ? .85 : .32) });
    }
    if (particles.length > 115) particles.splice(0, particles.length - 115);
  }

  function drawEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.dx * dt;
      p.y += p.dy * dt;
      p.dy += 175 * dt;
      p.angle += dt * 5;
      ctx.save();
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      rounded(ctx, -p.size / 2, -p.size / 2, p.size, p.size * .7, 1, p.color);
      ctx.restore();
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) { popups.splice(i, 1); continue; }
      const spot = point(p.cell);
      const x = Math.max(55, Math.min(width - 55, spot.x));
      const y = spot.y - board.unit * .31 - (reducedMotion.matches ? 0 : (.86 - p.life) * 32);
      ctx.save();
      ctx.globalAlpha = Math.min(1, p.life * 5);
      ctx.font = '800 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#203a30';
      ctx.strokeText(p.text, x, y);
      ctx.fillStyle = '#fff0a8';
      ctx.fillText(p.text, x, y);
      ctx.restore();
    }
  }

  function render(run, dt, mascotRect, keyboard) {
    age += dt;
    if (dirty) {
      back.setTransform(scale, 0, 0, scale, 0, 0);
      scenery(back, width, height, picture);
      dirty = false;
    }
    ctx.drawImage(backdrop, 0, 0, width, height);
    if (run.phase === 'title') {
      drawMascot(mascotRect);
      return;
    }
    ctx.fillStyle = gradient(ctx, 0, height, '#102c28c9', '#15382eba', '#132c26f5');
    ctx.fillRect(0, 0, width, height);
    if (!board) return;
    if (flash) flash.life = Math.max(0, flash.life - dt * 1.7);
    rumble = Math.max(0, rumble - dt * 17);
    drawBoard(run, keyboard);
    drawEffects(dt);
  }

  return { resize, layout, hit, respond, render };
}
