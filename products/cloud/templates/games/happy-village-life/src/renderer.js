import { FRAME, PALETTE, ITEMS, LEVELS, STATIONS } from './config.js';

const { width: W, height: H } = FRAME;
const TAU = Math.PI * 2;
const scatter = Array.from({ length: 155 }, (_, i) => [
  ((i * 157 + 51) % 991) / 991, ((i * 313 + 72) % 983) / 983, (i * 29 % 67) / 67,
]);

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const sky = new Image();
  sky.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let effects = [];
  let shake = 0;

  function gradient(x, y, x2, y2, ...colors) {
    const fill = ctx.createLinearGradient(x, y, x2, y2);
    colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
    return fill;
  }

  function rect(x, y, w, h, r, fill) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function oval(x, y, rx, ry, fill, angle = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function polygon(points, fill) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function line(points, stroke, width) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  function label(text, x, y, size, color, weight = 800) {
    ctx.font = weight + ' ' + size + 'px system-ui, sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
  }

  function tree(x, y, scale, t, autumn) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    oval(3, 1, 23, 7, '#24472953');
    rect(-4, -34, 8, 35, 3, '#805535');
    rect(-3, -32, 2, 27, 1, '#b98353');
    const sway = Math.sin(t * 1.4 + x) * 1.5;
    const leaves = gradient(0, -72, 0, -17, ...(autumn ? ['#f7cb70', '#b6663c'] : ['#b9d479', '#4b793d']));
    oval(-12 + sway, -40, 17, 17, leaves);
    oval(13 + sway, -42, 17, 18, leaves);
    oval(sway, -47, 24, 23, leaves);
    oval(-6 + sway, -59, 10, 5, '#fff1ae62', -.37);
    oval(13 + sway, -48, 6, 2, '#fff1ae48', -.53);
    ctx.restore();
  }

  function flower(x, y, scale, color, t) {
    const sway = Math.sin(t * 1.6 + x) * scale;
    line([[x, y + 4 * scale], [x + sway, y]], '#456c41', 1.35 * scale);
    oval(x - 1.5 * scale, y + 2.6 * scale, 2.2 * scale, .9 * scale, '#659456', .55);
    for (let i = 0; i < 5; i += 1) {
      const angle = i * TAU / 5;
      oval(x + sway + Math.cos(angle) * 2.2 * scale, y + Math.sin(angle) * 2.2 * scale, 1.65 * scale, 1.55 * scale, color);
    }
    oval(x + sway, y, 1.45 * scale, 1.4 * scale, '#ffdc73');
  }

  function scenery(t, title, level) {
    const fallback = gradient(0, 0, 0, H, '#8fcadb', '#d7eed0', '#f9eeb2', '#87ac57');
    ctx.fillStyle = fallback;
    ctx.fillRect(0, 0, W, H);
    if (sky.naturalWidth && sky.naturalHeight) {
      const cover = Math.max(W / sky.naturalWidth, H / sky.naturalHeight);
      const w = sky.naturalWidth * cover;
      const h = sky.naturalHeight * cover;
      ctx.drawImage(sky, (W - w) / 2, (H - h) / 2, w, h);
    }

    const rise = title ? 415 : 203;
    const autumn = level >= 6;
    ctx.save();
    ctx.translate(0, rise);
    for (let i = 0; i < 4; i += 1) {
      const x = ((t * (9 + i) + i * 107) % 445) - 25;
      const y = -38 - (i % 3) * 11 + Math.sin(t * 2 + i) * 4;
      line([[x - 5, y - 1], [x, y + 2], [x + 5, y - 1]], '#466f666e', 1.25);
    }
    ctx.beginPath();
    ctx.moveTo(-10, 21);
    ctx.bezierCurveTo(67, -41, 118, 7, 188, 3);
    ctx.bezierCurveTo(266, -2, 298, -47, 406, 7);
    ctx.lineTo(406, H);
    ctx.lineTo(-10, H);
    ctx.closePath();
    ctx.fillStyle = gradient(0, -21, 0, 94, '#c8db83', '#92ba62', '#73974f');
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(-10, 67);
    ctx.bezierCurveTo(95, 14, 131, 52, 211, 33);
    ctx.bezierCurveTo(290, 14, 341, 24, 404, 51);
    ctx.lineTo(405, H);
    ctx.lineTo(-10, H);
    ctx.fillStyle = gradient(0, 22, 0, title ? 267 : 494, '#b3cc70', '#89ae60', '#4e794b');
    ctx.fill();

    for (let i = 0; i < 13; i += 1) {
      const x = i * 33 - 7;
      tree(x, 30 + Math.sin(i * .76) * 12, .31 + scatter[i][2] * .17, t, autumn);
    }
    ctx.beginPath();
    ctx.moveTo(201, 12);
    ctx.bezierCurveTo(229, 74, 161, 121, 185, 177);
    ctx.bezierCurveTo(226, 239, 141, 281, 166, 348);
    ctx.bezierCurveTo(180, 394, 210, 451, 177, 505);
    ctx.strokeStyle = '#577c474f';
    ctx.lineWidth = 49;
    ctx.stroke();
    ctx.strokeStyle = gradient(0, 12, 0, 480, '#e4d398', '#e0c58a', '#b79863');
    ctx.lineWidth = 38;
    ctx.stroke();
    ctx.strokeStyle = '#f5e3ab74';
    ctx.lineWidth = 23;
    ctx.stroke();

    for (const [a, b, c] of scatter) {
      const x = a * W;
      const y = 21 + b * (title ? 275 : 459);
      if (x > 151 && x < 229) continue;
      if (c > .84) flower(x, y, .55 + c * .65, c > .92 ? '#fff4bd' : '#f6b7a7', t);
      else line([[x - 2, y], [x, y - 2 - c * 3], [x + 2, y]], c > .45 ? '#dbe89975' : '#4d804653', .9 + c);
    }
    tree(17, 88, .81, t, autumn);
    tree(378, 97, .91, t, autumn);
    tree(18, 257, .77, t, autumn);
    tree(374, 250, .75, t, autumn);
    ctx.restore();
  }

  function fence(x, y, length) {
    rect(x, y + 6, length, 9, 3, '#41683b55');
    rect(x, y - 8, length, 4, 2, '#f3d59c');
    rect(x, y, length, 4, 2, '#d7a971');
    for (let offset = 0; offset <= length; offset += 13) {
      const post = x + offset;
      polygon([[post - 2.6, y + 8], [post - 2.6, y - 12], [post, y - 15], [post + 3, y - 12], [post + 3, y + 8]], '#ba854e');
      rect(post - 1.5, y - 10, 1.8, 15, 1, '#f4d699');
    }
  }

  function crop(x, y, berry, size, t) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    const sway = Math.sin(t * 2.25 + x * .1) * .16;
    ctx.rotate(sway);
    const foliage = gradient(0, -18, 0, 1, '#a8ce67', '#3d783d');
    oval(0, 5, 8, 2.7, '#422d286c');
    if (berry) {
      oval(-4, -5, 5.8, 8, foliage, -.45);
      oval(4, -7, 6.1, 8, foliage, .55);
      oval(0, -10, 5.9, 7, foliage);
      for (const [bx, by] of [[-5, -6], [3, -9], [5, -2]]) {
        oval(bx, by, 3.4, 3.4, '#a43c68');
        oval(bx - .7, by - 1, 1.3, 1, '#f9acb1');
      }
    } else {
      oval(0, 0, 6.4, 6.1, gradient(0, -7, 2, 6, '#fff1cf', '#e9a2a4', '#ad637e'));
      line([[1, 4], [0, 8]], '#eeb8a4', 1);
      oval(-3, -10, 3.5, 7, foliage, -.65);
      oval(4, -10, 3, 6.4, foliage, .56);
      oval(0, -14, 2.8, 6.4, foliage, -.1);
      oval(-2, -1, 2.2, 1.1, '#fffbea91', -.25);
    }
    ctx.restore();
  }

  function field(x, y, berry, readiness, t) {
    ctx.save();
    ctx.translate(x, y);
    oval(3, 23, 67, 16, '#365c3e53');
    rect(-64, -48, 128, 77, 16, gradient(0, -48, 0, 29, '#dcba7a', '#91603c'));
    rect(-59, -43, 118, 64, 12, gradient(0, -43, 0, 21, '#975c3c', '#c38256'));
    for (let row = 0; row < 3; row += 1) {
      const bed = -29 + row * 19;
      rect(-54, bed, 108, 12, 5, gradient(0, bed, 0, bed + 12, '#8e5239', '#693c2e', '#a36545'));
      for (let col = 0; col < 4; col += 1) {
        const cx = -38 + col * 25 + (row % 2) * 3;
        crop(cx, bed + 5, berry, .35 + readiness * (.55 + (col % 3) * .08), t);
      }
    }
    fence(-67, -45, 130);
    fence(-67, 24, 130);
    ctx.restore();
  }

  function windowFrame(x, y) {
    rect(x - 11, y - 10, 22, 21, 5, '#85553f');
    rect(x - 8.5, y - 7.5, 17, 15, 3, gradient(0, y - 8, 0, y + 8, '#609584', '#b0ceb0'));
    polygon([[x - 6, y - 7], [x + 1, y - 7], [x - 5, y + 5], [x - 8, y + 5]], '#e8f1bc8f');
    line([[x, y - 7], [x, y + 7]], '#fff0b7', 1.5);
    rect(x - 12, y + 8, 24, 4, 2, '#f8d18a');
  }

  function workshop(x, y, jam, t, working) {
    const roof = jam ? ['#acd490', '#507e59', '#285651'] : ['#f8ae80', '#bc654e', '#773f42'];
    ctx.save();
    ctx.translate(x, y);
    oval(2, 36, 62, 11, '#294e3555');
    rect(-50, -29, 100, 63, 9, gradient(0, -29, 0, 34, '#fff0bd', '#e8bb7f'));
    rect(36, -29, 14, 63, [0, 6, 8, 0], '#b58258');
    for (const wall of [27, 33]) rect(-50, wall, 100, 2, 1, '#a3724845');
    rect(21, -63, 13, 30, 2, '#9c634b');
    rect(19, -65, 17, 6, 2, '#e8ae83');
    if (working) {
      for (let i = 0; i < 4; i += 1) {
        const p = (t * .58 + i * .25) % 1;
        oval(27 + p * 19, -65 - p * 31, 2 + p * 5, 2 + p * 3, 'rgba(255,248,220,' + (1 - p) * .64 + ')');
      }
    }
    polygon([[-61, -22], [-43, -51], [0, -65], [43, -51], [61, -22]], gradient(0, -65, 0, -21, ...roof));
    polygon([[-44, -51], [0, -65], [43, -51], [45, -47], [0, -59], [-48, -44]], '#fff2bf67');
    for (let row = 0; row < 3; row += 1) {
      const py = -49 + row * 8;
      const half = 35 + row * 7;
      line([[-half, py], [0, py - 7], [half, py]], '#402d3740', 1.3);
      for (let j = -2; j <= 2; j += 1) {
        const px = j * 15 + row * 3;
        const seam = py - 7 + Math.abs(px) * 7 / half;
        line([[px, seam], [px + 2, seam + 7]], '#402d3740', 1.1);
      }
    }
    rect(-61, -25, 122, 6, 3, roof[2]);
    rect(-12, -3, 24, 38, [8, 8, 2, 2], jam ? '#45715b' : '#9d593f');
    rect(-8, 1, 16, 31, [5, 5, 1, 1], jam ? '#6e9972' : '#c57b57');
    oval(5, 18, 1.8, 1.8, '#f8cb78');
    windowFrame(-31, 3);
    windowFrame(31, 3);
    rect(-19, 32, 38, 5, 2, '#e6d2a9');
    rect(-14, -23, 28, 12, 3, '#ffe7a8');
    label(jam ? 'JAM' : 'PIE', 0, -17, 7, '#695543', 900);
    for (const side of [-1, 1]) {
      rect(side * 43 - 6, 23, 12, 9, 2, '#a86b4a');
      flower(side * 43, 22, .82, jam ? '#ffdc90' : '#ef9093', t);
    }
    ctx.restore();
  }

  function buildingSite(x, y, active) {
    oval(x, y + 25, 56, 13, '#41623a69');
    oval(x, y + 13, 56, 17, active ? '#c8aa73' : '#9ab463');
    fence(x - 55, y + 12, 104);
    for (const side of [-1, 1]) {
      const corner = x + side * 43;
      rect(corner - 8, y + 18, 16, 12, 2, '#976840');
      rect(corner - 8, y + 18, 16, 3, 1, '#e3b777');
      line([[corner - 4, y + 21], [corner + 3, y + 27]], '#c39052', 1.4);
    }
    rect(x - 2, y - 21, 4, 42, 1, '#8b6842');
    rect(x - 26, y - 28, 52, 25, 4, gradient(0, y - 28, 0, y - 3, '#f1d99b', '#d2aa68'));
    if (active) {
      line([[x - 5, y - 15], [x + 5, y - 15]], PALETTE.ink, 1.8);
      line([[x, y - 20], [x, y - 10]], PALETTE.ink, 1.8);
    } else {
      ctx.beginPath();
      ctx.arc(x, y - 17, 4, Math.PI, 0);
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      rect(x - 5, y - 17, 10, 7, 2, PALETTE.ink);
    }
  }

  function stationBoard(id, spec, state, t) {
    const plot = state.stations[id];
    const isWorkshop = Boolean(spec.input);
    const progress = plot.ready ? 1 : plot.duration ? 1 - plot.remaining / plot.duration : 0;
    if (plot.rank && isWorkshop) workshop(spec.x, spec.y - 8, id === 'pantry', t, plot.remaining > 0);
    else if (isWorkshop) buildingSite(spec.x, spec.y, LEVELS[state.level].buildings.includes(id));
    else field(spec.x, spec.y, id === 'orchard', progress, t);
    const y = spec.y + 39;
    const fill = plot.ready ? gradient(0, y, 0, y + 29, '#fff3ab', '#ecc475') : '#fff1d1';
    rect(spec.x - 66, y + 2, 132, 28, 9, '#36523889');
    rect(spec.x - 66, y, 132, 28, 9, fill);
    label(spec.name, spec.x, y + 8, 11.5, PALETTE.ink, 900);
    const action = plotAction(id, state);
    label(action, spec.x, y + 20, 9.8, '#4a5d42', 750);
    if (plot.remaining > 0) {
      rect(spec.x - 47, y + 25, 94, 2, 1, '#d1c39c');
      rect(spec.x - 47, y + 25, Math.max(1, 94 * progress), 2, 1, '#64934d');
    }
    if (plot.ready) {
      const lift = Math.sin(t * 4 + spec.x) * 3;
      const top = spec.y - (isWorkshop ? 84 : 57) + lift;
      oval(spec.x + 47, top, 10, 10, '#fff1b6');
      polygon([[spec.x + 47, top - 6], [spec.x + 49, top - 2], [spec.x + 53, top], [spec.x + 49, top + 2], [spec.x + 47, top + 6], [spec.x + 45, top + 2], [spec.x + 41, top], [spec.x + 45, top - 2]], '#bd792c');
    }
  }

  function character(x, y, t) {
    const sway = Math.sin(t * 3) * 1.1;
    oval(x, y, 15, 5, '#24462b65');
    rect(x - 7, y - 8, 5, 10, 2, '#483d35');
    rect(x + 2, y - 8, 5, 10, 2, '#483d35');
    oval(x, y - 11, 11, 10, gradient(x, y - 20, x, y, '#67958a', '#386b63'));
    oval(x, y - 24 + sway, 8.5, 9, '#e5ae7b');
    oval(x - 2.4, y - 23 + sway, 1, 1.1, '#433227');
    oval(x + 2.4, y - 23 + sway, 1, 1.1, '#433227');
    oval(x, y - 19.5 + sway, 3.1, 1.2, '#fff1cd');
    oval(x, y - 30 + sway, 13.1, 3.9, '#ca8d4e', -.08);
    oval(x, y - 32 + sway, 8, 4.2, '#e6b367');
    oval(x - 2, y - 34 + sway, 4.3, 1.3, '#ffe2a5');
  }

  function titleVillage(t) {
    field(83, 568, false, 1, t);
    workshop(274, 506, false, t, true);
    workshop(122, 477, true, t, false);
    field(306, 618, true, 1, t);
    character(193, 568, t);
    fence(8, 646, 104);
    fence(273, 668, 104);
    for (let i = 0; i < 11; i += 1) {
      const [x, y, p] = scatter[i + 22];
      flower(x * W, 615 + 69 * y, 1 + p * .55, i % 2 ? '#ffd3c3' : '#fff6c7', t);
    }
  }

  function add(event) {
    if (event.message) effects.push({ ...event, life: 1.1, maxLife: 1.1, popup: true });
    const count = event.kind === 'win' ? 42 : event.kind === 'order' ? 25 : 12;
    if (['plant', 'loss'].includes(event.kind) || reduced.matches) return;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const speed = 21 + Math.random() * 91;
      const life = .38 + Math.random() * .62;
      effects.push({
        x: event.x, y: event.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
        life, maxLife: life, color: [event.color ?? PALETTE.gold, '#fff8cf', '#f3ac50'][i % 3],
      });
    }
    if (['harvest', 'craft', 'build', 'order', 'win'].includes(event.kind)) shake = event.kind === 'order' ? 3.8 : 1.8;
  }

  function drawEffects(dt) {
    for (const effect of effects) {
      effect.life -= dt;
      if (effect.life <= 0) continue;
      ctx.globalAlpha = Math.min(1, effect.life * 3);
      if (effect.popup) {
        if (!reduced.matches) effect.y -= dt * 32;
        ctx.font = '900 16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = '#25412f';
        ctx.lineWidth = 4;
        ctx.strokeText(effect.message, effect.x, effect.y - 17);
        ctx.fillStyle = '#fff1b1';
        ctx.fillText(effect.message, effect.x, effect.y - 17);
      } else {
        effect.x += effect.vx * dt;
        effect.y += effect.vy * dt;
        effect.vy += 170 * dt;
        const size = 1 + effect.life * 3;
        rect(effect.x, effect.y, size, size, 1, effect.color);
      }
    }
    ctx.globalAlpha = 1;
    effects = effects.filter(effect => effect.life > 0);
  }

  function render(state, t, dt) {
    const title = state.phase === 'title';
    const motionTime = reduced.matches ? 0 : t;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    scenery(motionTime, title, state.level);
    ctx.save();
    if (!reduced.matches && shake > .05) ctx.translate(Math.sin(t * 75) * shake, Math.cos(t * 61) * shake * .48);
    shake *= Math.max(0, 1 - 13 * dt);
    if (title) titleVillage(motionTime);
    else {
      for (const [id, spec] of Object.entries(STATIONS)) stationBoard(id, spec, state, motionTime);
      character(state.x, state.z, motionTime);
    }
    drawEffects(dt);
    ctx.restore();
  }

  return { render, add, clear() { effects = []; shake = 0; } };
}

export function plotAction(id, state) {
  const spec = STATIONS[id];
  const plot = state.stations[id];
  if (!plot.rank) return LEVELS[state.level].buildings.includes(id) ? 'Open for ' + spec.cost + ' coins' : 'Later chapter';
  if (plot.ready) return spec.input ? 'Collect batch' : 'Harvest';
  if (plot.remaining > 0) return (spec.input ? 'Making' : 'Growing') + ' · ' + Math.ceil(plot.remaining) + 's';
  const ingredient = plot.rank === 1 ? ITEMS[spec.input].name : ITEMS[spec.input].plural;
  return 'Make · ' + plot.rank + ' ' + ingredient.toLowerCase();
}
