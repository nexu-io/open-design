import { boardLayout, handLayout, PALETTE as p, VIEW } from './config.js';

const { width: W, height: H } = VIEW;
const gameFont = 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
const serif = '"Songti SC", STSong, SimSun, serif';
const mix = (start, end, by) => start + (end - start) * by;

export function createRenderer(canvas, game) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const labels = [];
  let cells = [];
  let byId = new Map();
  let scene = 0;
  let shake = 0;
  let flash = 0;
  let rejected = null;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    const width = Math.max(1, Math.round(bounds.width * dpr));
    const height = Math.max(1, Math.round(bounds.height * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  function linear(y, h, colors) {
    const gradient = ctx.createLinearGradient(0, y, 0, y + h);
    colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
    return gradient;
  }
  function rounded(x, y, w, h, radius, fill, stroke, line = 1) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = line; ctx.stroke(); }
  }
  function polygon(points, fill, stroke, line = 1) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = line; ctx.stroke(); }
  }
  function ellipse(x, y, rx, ry, fill, stroke, line = 1) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = line; ctx.stroke(); }
  }
  function text(value, x, y, font, color) {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  function backdrop(title) {
    ctx.fillStyle = linear(0, H, ['#22191b', '#67402b', '#30211b', '#171213']);
    ctx.fillRect(0, 0, W, H);
    if (background.naturalWidth) {
      const scale = Math.max(W / background.naturalWidth, H / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.drawImage(background, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.fillStyle = linear(0, H, title
      ? ['#1c131ad5', '#5223196b', '#5a2d1e8f', '#1b1212f5', '#180f10']
      : ['#1b1413f0', '#331e17ba', '#482c209e', '#201512eb', '#1b1212']);
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(195, 212, 20, 195, 232, 223);
    glow.addColorStop(0, title ? '#ee934647' : '#da944b20');
    glow.addColorStop(1, '#250a0b00');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    rounded(9.5, 10.5, 371, 759, 13, null, '#ecc38c3d');
    rounded(15.5, 16.5, 359, 747, 10, null, '#130b0b70');

    for (let i = 0; i < 33; i += 1) {
      const y = H + 10 - (i * 97 + scene * (14 + i % 5 * 3)) % (H + 20);
      const x = 12 + (i * 89 % 365) + Math.sin(i + scene * .7) * 8;
      const alpha = .12 + (Math.sin(i * 7 + scene * 2) + 1) * .13;
      ctx.globalAlpha = alpha;
      ellipse(x, y, 1 + i % 3 * .45, 1 + i % 3 * .45, '#ffd18d');
    }
    ctx.globalAlpha = 1;
  }

  function lantern(x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(scene * 1.8 + x) * .045);
    const glow = ctx.createRadialGradient(0, 15, 2, 0, 15, 54);
    glow.addColorStop(0, '#ffc66766');
    glow.addColorStop(1, '#ffa44200');
    ellipse(0, 15, 54, 54, glow);
    ctx.fillStyle = '#d2a472';
    ctx.fillRect(-.5, -38, 1, 37);
    ellipse(0, 15, 14, 19, linear(-4, 38, ['#ac3729', '#ffbf69', '#da6840', '#8e3725']), '#f0af6c');
    [-7, 0, 7].forEach(offset => ellipse(0, 15, 2 + Math.abs(offset), 18, null, '#98392285'));
    rounded(-9, -4, 18, 4, 1, '#7d3e26', '#dba45d');
    rounded(-8, 31, 16, 4, 1, '#7d3e26', '#dba45d');
    polygon([[-3, 36], [3, 36], [5, 49], [-5, 49]], '#d98f52', '#f3b77178');
    ctx.restore();
  }

  function roof() {
    polygon([[31, 156], [59, 148], [103, 121], [147, 120], [195, 89], [243, 120], [287, 121], [331, 148], [359, 156], [337, 163], [53, 163]],
      linear(89, 74, ['#94452d', '#3e261d', '#1d1616']), '#d0955b9c', 1.2);
    polygon([[67, 165], [323, 165], [316, 174], [74, 174]], '#231817', '#ac714871');
    for (let x = 69; x <= 330; x += 13) {
      const top = Math.min(150, (Math.abs(x - 195) * .49) + 114);
      polygon([[x - 3, top], [x + 1, top], [x + 6, 158], [x + 2, 158]], '#b073504d');
    }
    for (const x of [76, 113, 277, 314]) {
      rounded(x - 5, 173, 10, 138, 2, linear(173, 138, ['#864b33', '#28191a', '#21171700']));
      rounded(x - 8, 176, 16, 4, 1, '#af734d60');
    }
  }

  function medallion() {
    ctx.save();
    ctx.translate(195, 228);
    const halo = ctx.createRadialGradient(0, 0, 25, 0, 0, 130);
    halo.addColorStop(0, '#e4934a95');
    halo.addColorStop(.64, '#cf73384f');
    halo.addColorStop(1, '#f3bd6000');
    ellipse(0, 0, 130, 130, halo);
    ellipse(0, 4, 104, 98, '#1c1112a8');
    ellipse(0, 0, 104, 98, linear(-98, 196, ['#f5cb90', '#99532c', '#3e211b', '#c4864f']), '#f1bf7c');
    ellipse(0, 0, 94, 88, linear(-88, 176, ['#4a241e', '#8d3829', '#4d251e']), '#2b1917', 2);
    ellipse(0, 0, 85, 79, null, '#e2a46d94');
    ellipse(0, 0, 69, 64, null, '#f0b47856');
    for (let i = 0; i < 24; i += 1) {
      const angle = i / 24 * Math.PI * 2 + scene * .07;
      const x = Math.cos(angle) * 78;
      const y = Math.sin(angle) * 73;
      ellipse(x, y, i % 6 === 0 ? 2.5 : 1, i % 6 === 0 ? 2.5 : 1, '#f9c88eab');
    }
    for (const x of [-39, 39]) {
      ctx.beginPath();
      ctx.moveTo(x - 18, 27);
      ctx.bezierCurveTo(x - 8, 9, x + 18, 41, x + 24, 25);
      ctx.strokeStyle = '#e1a374a5';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.translate(0, Math.sin(scene * 1.4) * 3);
    ctx.rotate(-.18);
    ellipse(5, 23, 68, 16, '#190d0db0');
    polygon([[-62, -17], [46, -27], [66, -4], [-44, 8]], linear(-27, 35, ['#fdcb83', '#a86441', '#f7ad63']), '#ffcc86');
    polygon([[-44, 8], [66, -4], [66, 17], [-44, 31]], linear(-4, 35, ['#9f3529', '#64291f', '#391a16']), '#e39561');
    polygon([[-62, -17], [-44, 8], [-44, 31], [-62, 6]], '#602b21', '#d7834d');
    polygon([[-56, -16], [43, -24], [59, -7], [-45, 4]], null, '#6f3b28');
    polygon([[-40, 12], [62, 1], [62, 13], [-40, 27]], null, '#f8b879a0');
    text('明 镜 高 悬', 8, 13, `700 13px ${serif}`, '#ffe1a0');
    ctx.restore();
    lantern(44, 211);
    lantern(345, 211);
    text('醒 木', 195, 333, `700 10px ${gameFont}`, '#ffcf92');
  }

  function paper() {
    rounded(22, 70, 346, 96, 9, linear(70, 96, ['#563326', '#33201b']), '#b78655a0');
    rounded(22, 186, 346, 317, 11, '#140c0ba6');
    rounded(22, 183, 346, 320, 9, linear(183, 320, ['#d5a06d', '#f5ddb0', '#e8c18e', '#c58e5e']), '#f2c78b', 1.2);
    rounded(28, 189, 334, 308, 5, null, '#98643d85');
    for (let i = 0; i < 160; i += 1) {
      const x = 31 + i * 71 % 329;
      const y = 193 + i * 43 % 297;
      ctx.fillStyle = i % 2 ? '#80513316' : '#fff1d24c';
      ctx.fillRect(x, y, 3 + i % 6, .55);
    }
    ctx.fillStyle = '#81533365';
    ctx.fillRect(32, 215, 326, 1);
    ctx.fillRect(32, 483, 326, 1);
    for (const x of [25, 365]) {
      for (const y of [188, 498]) ellipse(x, y, 3.4, 3.4, '#815238', '#ffd296');
    }
    rounded(22, 514, 346, 157, 9, linear(514, 157, ['#513126', '#2c1c19']), '#96613f');
    rounded(27, 541, 336, 117, 6, '#211513a8');
    ctx.fillStyle = '#b681534d';
    ctx.fillRect(31, 537, 328, 1);
  }

  function board() {
    const { state } = game;
    for (const word of game.stage().words) {
      const a = byId.get(word.ids[0]);
      const b = byId.get(word.ids.at(-1));
      ctx.beginPath();
      ctx.moveTo(a.x + a.w / 2, a.y + a.h / 2);
      ctx.lineTo(b.x + b.w / 2, b.y + b.h / 2);
      ctx.strokeStyle = state.solved.has(word.text) ? '#4d8065' : '#8c614267';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    for (const cell of cells) {
      const { x, y, w, h, blank, glyph, id } = cell;
      const filled = state.filled.has(id);
      const active = state.active === id;
      const invalid = active && rejected?.id === id && rejected.life > 0;
      const colors = filled ? ['#c8e1b8', '#84a887', '#6e9578'] : blank
        ? (active ? ['#ffeac2', '#f2c77c', '#df9a50'] : ['#c79e74', '#e7c597'])
        : ['#fff0d5', '#efd8b4', '#d7ad7c'];
      if (active) {
        ctx.shadowColor = invalid ? '#ba322b' : '#a95e2b';
        ctx.shadowBlur = motion.matches ? 6 : 9 + Math.sin(scene * 5) * 3;
      }
      rounded(x, y + 2, w, h, 5, '#5d3c2d80');
      rounded(x, y, w, h, 5, invalid ? '#e48872' : linear(y, h, colors),
        active ? (invalid ? '#9f3126' : '#843d24') : filled ? '#3e715d' : '#a0714e', active ? 1.8 : 1);
      ctx.shadowBlur = 0;
      if (!blank || filled) {
        text(glyph, x + w / 2, y + h / 2 + 1, `800 ${h * .57}px ${gameFont}`, filled ? '#244a3b' : p.ink);
      } else {
        rounded(x + w * .31, y + h * .5, w * .38, active ? 2 : 1, 1, active ? '#9e492a' : '#9a724f8c');
      }
      if (cell.shared) ellipse(x + w - 6, y + 6, 2, 2, filled ? '#356a58' : '#a55333');
    }
  }

  function rack() {
    const { state } = game;
    state.hand.forEach((glyph, i) => {
      const { x, y, w, h } = handLayout(i);
      const bad = glyph && glyph === rejected?.glyph && rejected.life > 0;
      if (!glyph) {
        rounded(x, y, w, h, 6, '#1f1412', '#8f60424d');
        return;
      }
      rounded(x, y + 3, w, h, 6, '#160e0d');
      rounded(x, y, w, h, 6, linear(y, h, bad
        ? ['#f4aa8b', '#d57559', '#874530'] : ['#ffeac2', '#edc895', '#c99159']), bad ? '#f79573' : '#e7ae73');
      rounded(x + 4, y + 4, w - 8, h - 8, 3, null, '#8e553843');
      ctx.fillStyle = '#fff4d1a8';
      ctx.fillRect(x + 9, y + 1, w - 18, 1);
      text(glyph, x + w / 2, y + h / 2, `800 27px ${gameFont}`, p.ink);
      text(String(i + 1), x + w - 10, y + h - 9, `600 8px ${gameFont}`, '#754c33');
    });
  }

  function event(effect) {
    if (effect.type === 'open') {
      cells = boardLayout(game.stage());
      byId = new Map(cells.map(cell => [cell.id, cell]));
      particles.length = labels.length = 0;
      shake = flash = 0;
      rejected = null;
      return;
    }
    const cell = byId.get(effect.id);
    const x = cell ? cell.x + cell.w / 2 : W / 2;
    const y = cell ? cell.y + cell.h / 2 : 330;
    if (effect.type === 'wrong') {
      shake = .26;
      rejected = { ...effect, life: .4 };
      return;
    }
    if (!['correct', 'hint', 'word', 'win'].includes(effect.type)) return;
    const win = effect.type === 'win';
    const word = effect.type === 'word';
    if (win || word) flash = win ? .5 : .25;
    const count = win ? 66 : word ? 16 : 9;
    const colors = [p.gold, p.mint, '#fff1b5', word || win ? '#ea8a56' : '#69ac88'];
    if (!motion.matches) {
      for (let i = 0; i < count; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const speed = mix(25, win ? 190 : 95, Math.random());
        particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40,
          size: mix(1, 4, Math.random()), age: 0, life: mix(.34, win ? 1.45 : .8, Math.random()), color: colors[i % colors.length] });
      }
    }
    if (effect.type === 'correct' || effect.type === 'hint') {
      const combo = effect.combo > 1 ? ` · ${effect.combo} 连击` : '';
      labels.push({ x: Math.min(310, Math.max(80, x)), y, life: .85, text: effect.points >= 0 ? `+${effect.points}${combo}` : String(effect.points) });
    }
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const part = particles[i];
      part.age += dt;
      if (part.age >= part.life) { particles.splice(i, 1); continue; }
      part.x += part.vx * dt;
      part.y += part.vy * dt;
      part.vy += 135 * dt;
    }
    for (let i = labels.length - 1; i >= 0; i -= 1) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
    }
    for (const part of particles) {
      ctx.globalAlpha = Math.min(1, (1 - part.age / part.life) * 1.5);
      polygon([[part.x, part.y - part.size], [part.x + part.size, part.y], [part.x, part.y + part.size], [part.x - part.size, part.y]], part.color);
    }
    for (const label of labels) {
      const y = label.y - 14 - (motion.matches ? 0 : (.85 - label.life) * 36);
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.font = `850 14px ${gameFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = '#2e1c16';
      ctx.lineWidth = 3;
      ctx.strokeText(label.text, label.x, y);
      ctx.fillStyle = '#fff0ad';
      ctx.fillText(label.text, label.x, y);
    }
    ctx.globalAlpha = 1;
  }

  function frame(dt) {
    scene += motion.matches ? 0 : dt;
    shake = Math.max(0, shake - dt);
    flash = Math.max(0, flash - dt);
    if (rejected) rejected.life -= dt;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const title = game.state.phase === 'title';
    backdrop(title);
    if (title) {
      roof();
      medallion();
      return;
    }
    ctx.save();
    if (!motion.matches) ctx.translate(Math.sin(shake * 104) * shake * 18, 0);
    paper();
    board();
    rack();
    if (flash && !motion.matches) rounded(22, 183, 346, 320, 9, `rgba(255, 209, 106, ${flash * .40})`);
    effects(dt);
    ctx.restore();
  }

  return { frame, event };
}
