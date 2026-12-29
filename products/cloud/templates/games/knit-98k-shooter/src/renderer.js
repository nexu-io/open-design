import { COLORS, GRID, HEIGHT, LEVELS, PARTS, WIDTH, YARNS } from './config.js';
import { targetPosition, tilePosition } from './game.js';

const TAU = Math.PI * 2;
const LABELS = ['YARN', 'CORD', 'BRAID', 'WEAVE', 'MASTER'];
const FONT = 'system-ui, sans-serif';

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const backdrop = document.createElement('canvas');
  backdrop.width = WIDTH * 2;
  backdrop.height = HEIGHT * 2;
  const particles = [];
  const popups = [];
  const ripples = [];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let shake = 0;
  let clock = 0;

  function rect(c, x, y, width, height, radius, fill, stroke) {
    c.beginPath();
    c.roundRect(x, y, width, height, radius);
    c.fillStyle = fill;
    c.fill();
    if (stroke) {
      c.strokeStyle = stroke;
      c.lineWidth = 1;
      c.stroke();
    }
  }

  function circle(c, x, y, radius, color) {
    c.beginPath();
    c.arc(x, y, radius, 0, TAU);
    c.fillStyle = color;
    c.fill();
  }

  function path(c, points, color, width) {
    c.beginPath();
    c.moveTo(...points[0]);
    for (const point of points.slice(1)) c.lineTo(...point);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }

  function label(value, x, y, size, color, align = 'left', weight = 750) {
    ctx.font = weight + ' ' + size + 'px ' + FONT;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  function paintBackdrop() {
    const c = backdrop.getContext('2d');
    c.setTransform(2, 0, 0, 2, 0, 0);
    const base = c.createLinearGradient(0, 0, 0, HEIGHT);
    base.addColorStop(0, '#1e303c');
    base.addColorStop(.57, '#91614b');
    base.addColorStop(1, '#17191e');
    c.fillStyle = base;
    c.fillRect(0, 0, WIDTH, HEIGHT);
    if (background.naturalWidth) {
      const scale = Math.max(WIDTH / background.naturalWidth, HEIGHT / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      c.drawImage(background, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
    }
    const tint = c.createLinearGradient(0, 0, 0, HEIGHT);
    tint.addColorStop(0, '#111820b5');
    tint.addColorStop(.32, '#17212a95');
    tint.addColorStop(.57, '#30212336');
    tint.addColorStop(.79, '#15171de0');
    tint.addColorStop(1, COLORS.dark);
    c.fillStyle = tint;
    c.fillRect(0, 0, WIDTH, HEIGHT);
    const vignette = c.createRadialGradient(195, 365, 70, 195, 365, 310);
    vignette.addColorStop(0, '#11151b00');
    vignette.addColorStop(1, '#0b111785');
    c.fillStyle = vignette;
    c.fillRect(0, 0, WIDTH, HEIGHT);
    for (let y = 0; y < HEIGHT; y += 4) {
      for (let x = y % 8; x < WIDTH; x += 7) {
        c.fillStyle = (x * 13 + y * 17) % 11 < 5 ? '#ffe4bb10' : '#12151b22';
        c.fillRect(x, y, 1, 1);
      }
    }
  }

  function yarnSprite(colors) {
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 192;
    const c = sprite.getContext('2d');
    c.scale(2, 2);
    const shade = c.createRadialGradient(33, 24, 4, 48, 47, 43);
    shade.addColorStop(0, colors[0]);
    shade.addColorStop(.45, colors[1]);
    shade.addColorStop(1, colors[2]);
    c.shadowColor = '#130e12b9';
    c.shadowBlur = 10;
    c.shadowOffsetY = 5;
    circle(c, 48, 46, 40, shade);
    c.shadowBlur = c.shadowOffsetY = 0;
    c.save();
    c.clip();
    for (const [angle, from, to] of [[.55, -58, 53], [-.83, -11, 57], [.32, 17, 55]]) {
      c.save();
      c.translate(48, 46);
      c.rotate(angle);
      for (let i = from; i < to; i += 5) {
        c.beginPath();
        c.moveTo(-54, i - 9);
        c.quadraticCurveTo(-3, i + 12, 54, i - 8);
        c.lineWidth = 5.8;
        c.strokeStyle = colors[2];
        c.stroke();
        c.translate(0, -1);
        c.lineWidth = 3.1;
        c.strokeStyle = colors[1];
        c.stroke();
        c.lineWidth = .8;
        c.strokeStyle = colors[0] + 'bb';
        c.stroke();
        c.translate(0, 1);
      }
      c.restore();
    }
    const gloss = c.createRadialGradient(30, 18, 3, 56, 54, 52);
    gloss.addColorStop(0, '#fff0d996');
    gloss.addColorStop(.48, '#fff0d900');
    gloss.addColorStop(1, '#231422b6');
    circle(c, 48, 46, 40, gloss);
    c.restore();
    return sprite;
  }

  const yarns = YARNS.map(yarnSprite);
  paintBackdrop();
  background.addEventListener('load', paintBackdrop);
  if (background.complete && background.naturalWidth) paintBackdrop();

  function yarn(tier, x, y, size) {
    ctx.drawImage(yarns[tier - 1], x - size / 2, y - size / 2, size, size);
  }

  function cord(points, width, colors) {
    path(ctx, points, '#241b23', width + 5);
    path(ctx, points, colors[2], width);
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1];
      const [endX, endY] = points[i];
      const length = Math.hypot(endX - x, endY - y);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(endY - y, endX - x));
      for (let s = 2; s < length; s += width * .21) {
        path(ctx, [[s - width * .18, -width * .4], [s + width * .18, width * .4]], colors[1], width * .18);
        path(ctx, [[s - width * .19, -width * .37], [s - width * .01, width * .1]], colors[0], width * .055);
      }
      ctx.restore();
    }
  }

  function hero() {
    const hover = Math.sin(clock * 1.5) * 4;
    const glow = ctx.createRadialGradient(191, 345, 8, 191, 345, 155);
    glow.addColorStop(0, '#f6b2725e');
    glow.addColorStop(1, '#f6b27200');
    circle(ctx, 191, 345, 155, glow);
    ctx.save();
    ctx.translate(195, 345);
    ctx.strokeStyle = '#f4d7a147';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 6]);
    ctx.beginPath();
    ctx.ellipse(0, 0, 139, 105, -.29, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(0, 0, 119, 87, -.29, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.translate(0, hover);
    ctx.rotate(-.66);
    ctx.shadowColor = '#110a10cb';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 13;
    path(ctx, [[-74, -68], [-55, -16], [0, 14], [54, -17], [73, -68]], '#302024', 28);
    path(ctx, [[0, 13], [0, 91]], '#302024', 29);
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    cord([[-73, -67], [-54, -17], [0, 15], [55, -17], [73, -67]], 24, YARNS[1]);
    cord([[0, 88], [0, 16]], 27, YARNS[0]);
    cord([[-74, -70], [-31, -41], [0, -33], [31, -41], [74, -70]], 8, YARNS[2]);
    yarn(3, 0, -34, 34);
    yarn(2, -73, -68, 27);
    yarn(2, 73, -68, 27);
    ctx.restore();
    ctx.save();
    ctx.translate(79, 408 - hover);
    ctx.rotate(-.29);
    yarn(3, 0, 0, 87);
    path(ctx, [[6, 28], [20, 42], [42, 45], [56, 39]], '#b9cb74', 2);
    ctx.restore();
    ctx.save();
    ctx.translate(306, 392 + hover);
    ctx.rotate(.48);
    yarn(1, 0, 0, 62);
    ctx.restore();
    for (const [x, y, size] of [[80, 270, 6], [302, 274, 8], [335, 327, 4], [111, 447, 4], [55, 347, 3]]) {
      ctx.globalAlpha = .65 + Math.sin(clock * 2 + x) * .23;
      path(ctx, [[x - size, y], [x + size, y]], COLORS.gold, 1);
      path(ctx, [[x, y - size], [x, y + size]], COLORS.gold, 1);
    }
    ctx.globalAlpha = 1;
  }

  function loom(state, ready) {
    const recipe = LEVELS[state.level].recipe;
    rect(ctx, 32, 228, 326, 55, 12, '#161a20d8', '#fff3d929');
    label('PATTERN', 45, 252, 10, COLORS.lime);
    label(ready ? 'Ready to assemble' : recipe.map((tier) => PARTS[tier - 1]).join(' + '),
      45, 269, 11, COLORS.muted);
    const available = state.board.slice();
    recipe.forEach((tier, index) => {
      const x = 335 - (recipe.length - 1 - index) * 32;
      const position = available.indexOf(tier);
      ctx.globalAlpha = position < 0 ? .45 : 1;
      yarn(tier, x, 255, 32);
      if (position >= 0) {
        available[position] = 0;
        circle(ctx, x + 10, 265, 4, COLORS.lime);
      }
    });
    ctx.globalAlpha = 1;
    state.board.forEach((tier, index) => {
      const { x, y } = tilePosition(index);
      const selected = index === state.selected;
      const tint = ctx.createLinearGradient(x, y, x, y + GRID.size);
      tint.addColorStop(0, selected ? '#596048' : '#303338');
      tint.addColorStop(1, selected ? '#323b31' : '#1a1e24');
      rect(ctx, x, y + 3, GRID.size, GRID.size, 12, '#101319');
      rect(ctx, x, y, GRID.size, GRID.size, 12, tint, selected ? COLORS.lime : '#fff3d929');
      ctx.save();
      ctx.setLineDash([2, 4]);
      rect(ctx, x + 5, y + 5, GRID.size - 10, GRID.size - 10, 9, '#0000', '#fff3d927');
      ctx.restore();
      if (tier) {
        yarn(tier, x + GRID.size / 2, y + 31, selected ? 55 : 51);
        label(LABELS[tier - 1], x + GRID.size / 2, y + 65, 9, YARNS[tier - 1][0], 'center');
      } else {
        path(ctx, [[x + 34, y + 38], [x + 42, y + 38]], '#91867580', 1);
        path(ctx, [[x + 38, y + 34], [x + 38, y + 42]], '#91867580', 1);
      }
    });
  }

  function range(state) {
    rect(ctx, 20, 228, 350, 330, 15, '#171b218f', '#fff3d931');
    ctx.save();
    ctx.setLineDash([2, 6]);
    for (let y = 248; y <= 537; y += 36) path(ctx, [[28, y], [362, y]], '#ffebcb27', 1);
    ctx.restore();
    for (const target of state.targets) {
      const { x, y } = targetPosition(target, state.time);
      const r = target.radius;
      if (!target.layers) continue;
      ctx.shadowColor = '#100d16d6';
      ctx.shadowOffsetY = 5;
      ctx.shadowBlur = 6;
      circle(ctx, x, y, r, '#352828');
      ctx.shadowBlur = ctx.shadowOffsetY = 0;
      const shade = ctx.createRadialGradient(x - r * .32, y - r * .42, 1, x, y, r);
      shade.addColorStop(0, target.layers > 1 ? '#dce7fa' : '#ffdeb1');
      shade.addColorStop(1, target.layers > 1 ? '#6688ac' : '#bc684f');
      circle(ctx, x, y, r - 2, shade);
      circle(ctx, x, y, r * .67, target.layers > 1 ? '#2f496a' : '#923d40');
      circle(ctx, x, y, r * .45, target.layers > 1 ? '#8da9c8' : '#ffc284');
      yarn(target.layers > 1 ? 4 : 2, x, y, r * .79);
      ctx.beginPath();
      ctx.arc(x, y, r * .81, 0, TAU);
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = '#fff3d9c7';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (state.aim) {
      const { x, y } = state.aim;
      for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI / 2;
        const dx = Math.cos(angle), dy = Math.sin(angle);
        path(ctx, [[x + dx * 9, y + dy * 9], [x + dx * 15, y + dy * 15]], COLORS.lime, 1.5);
      }
      circle(ctx, x, y, 1.5, COLORS.cream);
    }
    const level = state.level;
    const palette = YARNS[Math.floor(level / 2)];
    ctx.save();
    ctx.translate(195, 579);
    ctx.rotate(-.13);
    if (level === 0) {
      cord([[-24, -9], [-13, 1], [0, 2], [13, 1], [24, -9]], 7, palette);
      cord([[0, 2], [0, 15]], 7, YARNS[1]);
      path(ctx, [[-24, -9], [0, -4], [24, -9]], COLORS.lime, 1.7);
    } else {
      const reach = 21 + level * 2.7;
      cord([[-reach, 7], [-reach + 15, -2], [reach, -2]], 10, palette);
      cord([[-14, 0], [-20, 12]], 7, YARNS[(level + 1) % YARNS.length]);
      yarn(Math.floor(level / 2) + 1, reach - 8, -5, 20);
      if (level >= 5) cord([[-8, -12], [14, -12]], 6, YARNS[0]);
    }
    ctx.restore();
  }

  function fx(event) {
    const { kind, x, y, label: words, color } = event;
    if (words) popups.push({ x, y, words, color, life: .95 });
    if (['pick', 'weave', 'merge', 'hit', 'miss', 'assemble', 'win'].includes(kind)) {
      ripples.push({ x, y, color, life: .35, shot: kind === 'hit' || kind === 'miss' });
    }
    if (reduced.matches || !['merge', 'hit', 'assemble', 'win'].includes(kind)) return;
    shake = kind === 'hit' ? 4 : kind === 'merge' ? 2 : 6;
    const count = kind === 'win' ? 36 : 14;
    for (let i = 0; i < count; i++) {
      const angle = i / count * TAU;
      const speed = 35 + Math.random() * 125;
      particles.push({ x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
        life: .35 + Math.random() * .45, size: 2 + Math.random() * 4,
        color: [color, COLORS.gold, COLORS.coral, COLORS.cream][i % 4] });
    }
  }

  function render(state, ready, dt) {
    if (!reduced.matches) clock += dt;
    ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
    ctx.drawImage(backdrop, 0, 0, WIDTH, HEIGHT);
    ctx.save();
    if (shake > 0 && !reduced.matches) {
      ctx.translate(Math.sin(clock * 105) * shake, Math.cos(clock * 122) * shake * .6);
      shake = Math.max(0, shake - dt * 24);
    }
    if (state.phase === 'title') hero();
    else if (state.mode === 'loom') loom(state, ready);
    else range(state);
    for (const list of [particles, ripples, popups]) {
      for (let i = list.length - 1; i >= 0; i--) {
        const item = list[i];
        item.life -= dt;
        if (item.life <= 0) {
          list.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = Math.min(1, item.life * 3);
        if (list === popups) {
          const y = item.y - 18 - (reduced.matches ? 0 : (.95 - item.life) * 30);
          rect(ctx, item.x - 45, y - 15, 90, 21, 9, '#17191eee');
          label(item.words, item.x, y, 12, item.color, 'center', 900);
        } else if (list === ripples) {
          if (item.shot && item.life > .25) {
            path(ctx, [[195, 563], [item.x, item.y]], item.color, 1.5);
          }
          ctx.beginPath();
          ctx.arc(item.x, item.y, 9 + (.35 - item.life) * 55, 0, TAU);
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = item.color;
          ctx.stroke();
        } else {
          item.x += item.dx * dt;
          item.y += item.dy * dt;
          item.dy += 105 * dt;
          path(ctx, [[item.x, item.y], [item.x - item.dx * .035, item.y - item.dy * .035]], item.color, item.size);
        }
      }
    }
    ctx.restore();
  }

  function resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const frame = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(frame.width * ratio));
    canvas.height = Math.max(1, Math.round(frame.height * ratio));
  }

  function clear() {
    particles.length = popups.length = ripples.length = 0;
    shake = 0;
  }

  return { render, fx, resize, clear };
}
