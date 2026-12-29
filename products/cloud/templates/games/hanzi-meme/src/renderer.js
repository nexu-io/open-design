import { PALETTE as ink, VIEW, slotLayout, tileLayout } from './config.js';

const { width: W, height: H } = VIEW;
const serif = 'ui-serif, "Songti SC", "Noto Serif CJK SC", serif';
const sans = 'system-ui, sans-serif';
const motes = Array.from({ length: 32 }, (_, i) => ({
  x: (i * 137.509) % W, y: (i * 67.93) % H, size: 0.6 + (i % 4) * 0.42,
}));

export function createRenderer(canvas, game) {
  const ctx = canvas.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const particles = [];
  const captions = [];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let time = 0;
  let shake = 0;
  let flash = 0;
  let missId;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(bounds.width * scale));
    canvas.height = Math.max(1, Math.round(bounds.height * scale));
  }

  function box(x, y, w, h, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function gradient(x, y, x2, y2, stops) {
    const band = ctx.createLinearGradient(x, y, x2, y2);
    stops.forEach(([offset, color]) => band.addColorStop(offset, color));
    return band;
  }

  function label(value, x, y, size, color, font = sans, weight = 600) {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  function circle(x, y, radius, fill, stroke) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function line(points, color, width = 1) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  function background(title) {
    ctx.fillStyle = gradient(0, 0, W, H, [[0, ink.jade], [0.59, ink.pine], [1, ink.ink]]);
    ctx.fillRect(0, 0, W, H);
    if (backdrop.naturalWidth) {
      const scale = Math.max(W / backdrop.naturalWidth, H / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale;
      const h = backdrop.naturalHeight * scale;
      ctx.drawImage(backdrop, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(0, 0, 80, H, [
      [0, '#102a20e8'], [0.37, title ? '#16433298' : '#193d34b2'], [0.73, '#102b21da'], [1, '#0d231bed'],
    ]);
    ctx.fillRect(0, 0, W, H);
    box(13.5, 13.5, 423, 773, 16, null, '#e8cc843f');
    box(20.5, 20.5, 409, 759, 12, null, '#e8cc8423');
    for (const [x, y, dx, dy] of [[14, 14, 1, 1], [436, 14, -1, 1], [14, 786, 1, -1], [436, 786, -1, -1]]) {
      line([[x, y + 25 * dy], [x, y], [x + 25 * dx, y]], '#e8cc8480');
      line([[x + 6 * dx, y + 17 * dy], [x + 6 * dx, y + 6 * dy], [x + 17 * dx, y + 6 * dy]], '#e8cc8450');
    }
    for (const mote of motes) {
      const x = mote.x + Math.sin(time * 0.42 + mote.x) * 10;
      const y = ((mote.y - time * (2 + mote.size)) % H + H) % H;
      ctx.globalAlpha = 0.15 + (Math.sin(time + mote.y) + 1) * 0.15;
      circle(x, y, mote.size, ink.gold);
    }
    ctx.globalAlpha = 1;
  }

  function ridge(points, bottom, color) {
    ctx.beginPath();
    points.forEach(([x, y], i) => {
      if (!i) ctx.moveTo(x, y);
      else {
        const [px, py] = points[i - 1];
        ctx.bezierCurveTo((px + x) / 2, py, (px + x) / 2, y, x, y);
      }
    });
    ctx.lineTo(points.at(-1)[0], bottom);
    ctx.lineTo(points[0][0], bottom);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function bamboo(x, y, direction, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(direction * size, size);
    ctx.rotate(Math.sin(time * 0.8 + x) * 0.06);
    line([[0, 0], [12, -47], [22, -90], [29, -130]], '#142c23', 4);
    for (let i = 0; i < 7; i++) {
      const left = i % 2 ? 1 : -1;
      const rootX = 7 + i * 3;
      const rootY = -23 - i * 14;
      ctx.beginPath();
      ctx.moveTo(rootX, rootY);
      ctx.quadraticCurveTo(rootX + left * 17, rootY - 13, rootX + left * (29 + i), rootY - 11);
      ctx.quadraticCurveTo(rootX + left * 17, rootY + 1, rootX, rootY);
      ctx.fillStyle = i % 3 ? '#274b3a' : '#46694c';
      ctx.fill();
    }
    ctx.restore();
  }

  function titleArt() {
    const x = 225;
    const y = 273;
    const aura = ctx.createRadialGradient(x, y, 76, x, y, 185);
    aura.addColorStop(0, '#edca7c50');
    aura.addColorStop(1, '#edca7c00');
    circle(x, y, 185, aura);
    circle(x, y, 136, null, '#e3c27a55');
    circle(x, y, 129, null, '#e3c27aaa');
    ctx.save();
    circle(x, y, 122, gradient(130, 125, 310, 416, [[0, '#fff1bf'], [0.65, '#d9b678'], [1, '#a66e42']]));
    ctx.clip();
    circle(275, 213, 35, '#fff4cbad');
    for (let i = 0; i < 400; i++) {
      ctx.globalAlpha = 0.035 + (i % 4) * 0.014;
      circle(102 + (i * 31.31) % 246, 150 + (i * 46.709) % 245, 0.7 + (i % 5) * 0.3, i % 2 ? ink.ink : ink.cream);
    }
    ctx.globalAlpha = 1;
    ridge([[90, 328], [140, 280], [170, 306], [206, 278], [259, 318], [307, 270], [366, 326]], 402, '#79846b');
    ridge([[90, 338], [139, 320], [183, 345], [237, 313], [282, 344], [320, 304], [370, 324]], 402, '#526e5b');
    ridge([[90, 362], [148, 342], [214, 366], [274, 338], [302, 353], [369, 334]], 402, '#2f5748');
    ridge([[90, 378], [142, 377], [201, 357], [250, 382], [294, 368], [360, 384]], 402, ink.pine);
    for (let i = 0; i < 9; i++) {
      const xPos = 92 + i * 27 + Math.sin(time * 0.7 + i) * 9;
      const yPos = 303 + (i % 4) * 15;
      line([[xPos, yPos], [xPos + 16 + i, yPos]], '#f8e1a45c');
    }
    bamboo(112, 389, 1, 1.18);
    bamboo(341, 369, -1, 0.91);
    ctx.restore();
    ctx.save();
    ctx.shadowColor = '#ffdf9db0';
    ctx.shadowBlur = 12;
    label('墨', 219, 254, 106, '#243225', serif, 800);
    ctx.restore();
    ctx.save();
    ctx.translate(277, 299);
    ctx.rotate(-0.14);
    box(-17, -19, 34, 38, 5, '#984333', '#f1c382');
    label('谜', 0, 1, 22, ink.cream, serif);
    ctx.restore();
    for (const xPos of [74, 376]) {
      line([[xPos, 248], [xPos, 298]], '#e8cc845e');
      circle(xPos, 273, 3, ink.gold);
    }
  }

  function scroll(round) {
    ctx.save();
    ctx.shadowColor = '#081b1680';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 8;
    box(47, 310, 356, 380, 15, gradient(38, 310, 403, 689, [[0, '#f7e7bf'], [0.45, '#e8cf9e'], [1, '#ceac77']]));
    ctx.restore();
    box(57.5, 320.5, 335, 359, 10, null, '#8d5c424d');
    box(62.5, 325.5, 325, 349, 8, null, '#fff5d46f');
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(48, 310, 355, 380, 15);
    ctx.clip();
    for (let i = 0; i < 150; i++) {
      const x = 49 + (i * 43.37) % 351;
      const y = 313 + (i * 71.17) % 374;
      line([[x, y], [x + (i % 5) + 2, y]], i % 2 ? '#75472526' : '#fff4cb69');
    }
    ctx.restore();
    for (const y of [306, 682]) {
      box(39, y, 372, 11, 5, gradient(0, y, 0, y + 11, [[0, '#f4d298'], [0.45, '#bd8c54'], [1, '#784e38']]), '#6d46396e');
      for (const x of [38, 412]) {
        box(x - 8, y - 2, 16, 15, 5, gradient(0, y - 2, 0, y + 13, [[0, '#e8bb75'], [0.43, '#965638'], [1, '#502e26']]));
      }
    }
    label(round.prompt, 225, 344, 13, ink.pine);
    line([[92, 344], [112, 344]], '#80654365');
    line([[338, 344], [358, 344]], '#80654365');
    if (round.type === 'place') line([[96, 562], [354, 562]], '#88624350');
    if (round.type === 'choose') {
      line([[164, 630], [286, 630]], '#89634460');
      label('择 一 而 解', 225, 649, 12, '#645036', serif);
    }
  }

  function objectArt(type, x, y) {
    ctx.save();
    ctx.translate(x, y);
    const bronze = gradient(-24, -25, 25, 25, [[0, '#efc983'], [0.54, '#937748'], [1, '#3b4933']]);
    const lacquer = gradient(-22, -25, 20, 25, [[0, '#e99b69'], [0.55, '#ab503c'], [1, '#6e3230']]);
    ctx.beginPath();
    if (type === 'bell') {
      box(-6, -27, 12, 12, 4, null, '#735132');
      ctx.beginPath();
      ctx.moveTo(-12, -17);
      ctx.bezierCurveTo(-21, -14, -15, 6, -25, 12);
      ctx.lineTo(25, 12);
      ctx.bezierCurveTo(15, 6, 21, -14, 12, -17);
      ctx.closePath();
      ctx.fillStyle = bronze;
      ctx.fill();
      box(-26, 10, 52, 7, 3, '#5d5036', '#c09359');
      circle(0, 19, 3, ink.copper);
      line([[-11, -11], [-13, 4]], '#ffe2a597', 2);
    } else if (type === 'fan') {
      ctx.moveTo(0, 21);
      ctx.arc(0, 21, 47, -2.36, -0.78);
      ctx.closePath();
      ctx.fillStyle = lacquer;
      ctx.fill();
      for (let i = -3; i <= 3; i++) line([[0, 21], [i * 9, -23 + i * i * 1.2]], '#ebc28b8c');
      circle(0, 21, 3, ink.gold);
    } else if (type === 'bowl') {
      ctx.moveTo(-27, -4);
      ctx.quadraticCurveTo(-23, 22, 0, 21);
      ctx.quadraticCurveTo(23, 22, 27, -4);
      ctx.fillStyle = gradient(-27, -8, 27, 22, [[0, '#8eaf88'], [1, ink.pine]]);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(0, -5, 27, 8, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#2c5c49';
      ctx.fill();
      ctx.strokeStyle = '#b6c69b';
      ctx.stroke();
      line([[-9, 22], [9, 22]], ink.pine, 3);
    } else if (type === 'lantern') {
      line([[0, -28], [0, -20]], '#5d5036', 2);
      ctx.ellipse(0, -2, 25, 19, 0, 0, Math.PI * 2);
      ctx.fillStyle = lacquer;
      ctx.fill();
      for (const radius of [9, 17]) {
        ctx.beginPath();
        ctx.ellipse(0, -2, radius, 19, 0, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffd08c85';
        ctx.stroke();
      }
      box(-12, -23, 24, 5, 2, '#623c2d');
      box(-11, 14, 22, 5, 2, '#623c2d');
      line([[0, 18], [0, 26]], ink.cinnabar, 2);
    }
    ctx.restore();
  }

  function drawTile(tile, active, small) {
    const { x, y, w, h } = tile;
    ctx.save();
    ctx.shadowColor = '#523b2b70';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 4;
    box(x, y + 4, w, h, 12, active ? '#846041' : '#a98055');
    ctx.restore();
    box(x, y, w, h, 12, gradient(x, y, x + w, y + h, [
      [0, '#fff5da'], [0.47, active ? '#ffe6a9' : '#f3e2b6'], [1, active ? '#e2b66f' : '#d6b585'],
    ]), active ? '#986034' : '#a88458');
    box(x + 4, y + 4, w - 8, h - 8, 9, null, '#fff7dcbb');
    line([[x + 15, y + 8], [x + w * 0.59, y + 8]], '#fff9e1dc', 2);
    if (tile.art) objectArt(tile.art, x + w / 2, y + 39);
    else label(tile.glyph, x + w / 2, y + h * 0.43, small ? 37 : 48, ink.ink, serif, 700);
    label(tile.label, x + w / 2, y + h * 0.79, small ? 12 : 13, '#624b32');
    if (flash && missId === tile.id) {
      ctx.globalAlpha = flash * 0.65;
      box(x, y, w, h, 12, '#e76f514a', ink.cinnabar);
    }
  }

  function board(drag, focused) {
    const { state } = game;
    const round = game.round();
    const slots = slotLayout(round);
    ctx.save();
    if (shake && !reduced.matches) ctx.translate(Math.sin(shake * 84) * shake * 15, 0);
    scroll(round);
    if (round.base) label(round.base, 225, 446, round.base === '门' ? 178 : 167, '#50705c82', serif, 700);
    if (round.type === 'place') {
      slots.forEach((slot, index) => {
        const { x, y, w, h } = slot;
        const filled = round.tiles.find(tile => tile.id === state.filled[index]);
        const active = drag?.slot === index || focused === `slot-${index}`;
        ctx.setLineDash(filled ? [] : [4, 5]);
        box(x, y, w, h, 10, filled ? '#f8e8b9dc' : active ? '#fff5dacc' : '#854f2f13', active ? ink.cinnabar : '#8258389c');
        ctx.setLineDash([]);
        if (filled) label(filled.glyph, x + w / 2, y + h / 2, 43, ink.ink, serif);
        else label(slot.label, x + w / 2, y + h / 2, 13, '#624b32');
      });
      if (state.transition) {
        box(117, 450, 216, 54, 11, ink.pine, ink.gold);
        label(`合成「${round.answer}」`, 225, 478, 22, ink.cream, serif);
      }
    }
    for (const tile of tileLayout(round)) {
      if (state.filled.includes(tile.id) || (drag?.id === tile.id && drag.moved)) {
        box(tile.x, tile.y, tile.w, tile.h, 12, '#79543125', '#89603f3d');
        continue;
      }
      drawTile(tile, state.selected === tile.id || focused === tile.id, round.type === 'place');
    }
    if (drag?.moved) {
      const tile = tileLayout(round).find(entry => entry.id === drag.id);
      if (tile) drawTile({ ...tile, x: drag.x - tile.w / 2, y: drag.y - tile.h / 2 }, true, round.type === 'place');
    }
    ctx.restore();
  }

  function event(effect) {
    if (!['good', 'miss'].includes(effect.type)) return;
    const tiles = tileLayout(game.round());
    const target = slotLayout(game.round())[effect.slotIndex] ?? tiles.find(tile => tile.id === effect.id);
    if (!target) return;
    const x = target.x + target.w / 2;
    const y = target.y + target.h / 2;
    const good = effect.type === 'good';
    if (good) captions.push({ x, y, life: 0.95, text: `+${effect.gain}${effect.combo > 1 ? `  ·  ${effect.combo} 连笔` : ''}` });
    else {
      missId = effect.id;
      flash = 1;
      shake = 0.42;
    }
    const count = reduced.matches ? 0 : good ? 26 : 11;
    for (let i = 0; i < count; i++) {
      const direction = Math.random() * Math.PI * 2;
      const speed = 32 + Math.random() * 134;
      particles.push({
        x, y, vx: Math.cos(direction) * speed, vy: Math.sin(direction) * speed,
        life: 0.38 + Math.random() * 0.44, size: 1.3 + Math.random() * 3.5,
        color: good ? [ink.gold, ink.pine, ink.cream, ink.copper][i % 4] : ink.cinnabar,
      });
    }
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const particle = particles[i];
      particle.life -= dt;
      if (particle.life <= 0) { particles.splice(i, 1); continue; }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += dt * 160;
      ctx.globalAlpha = Math.min(1, particle.life * 2.6);
      circle(particle.x, particle.y, particle.size, particle.color);
    }
    for (let i = captions.length - 1; i >= 0; i--) {
      const caption = captions[i];
      caption.life -= dt;
      if (caption.life <= 0) { captions.splice(i, 1); continue; }
      if (!reduced.matches) caption.y -= dt * 65;
      ctx.globalAlpha = Math.min(1, caption.life * 3.5);
      box(caption.x - 65, caption.y - 17, 130, 32, 16, ink.pine, ink.gold);
      label(caption.text, caption.x, caption.y, 15, ink.cream);
    }
    ctx.globalAlpha = 1;
  }

  function draw(dt, drag, focused) {
    if (!reduced.matches) time += dt;
    flash = Math.max(0, flash - dt * 2.7);
    shake = Math.max(0, shake - dt);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const title = game.state.phase === 'title';
    background(title);
    if (title) titleArt();
    else board(drag, focused);
    effects(dt);
  }

  function clear() {
    particles.length = captions.length = 0;
    flash = shake = 0;
  }

  return { resize, draw, event, clear };
}
