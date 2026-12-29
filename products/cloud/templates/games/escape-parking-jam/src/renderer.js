import { BOARD, ESCAPE_PAINT, EXIT_ROW, GRID, PAINT } from './config.js';

const WIDTH = 390;
const { x: LEFT, size: SIZE, cell: CELL } = BOARD;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const tau = Math.PI * 2;
const stars = Array.from({ length: 18 }, (_, i) => ({
  x: (i * 137 + 21) % WIDTH, y: (i * 71 + 83) % 863, phase: i * 1.6,
}));

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';

  let scale = 1;
  let height = 800;
  let top = 270;
  let clock = 0;
  let shake = 0;
  const animating = new Map();
  const motes = [];
  const popups = [];

  function fit() {
    const { width, height: pixelsHigh } = canvas.getBoundingClientRect();
    if (!width || !pixelsHigh) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(pixelsHigh * dpr);
    scale = canvas.width / WIDTH;
    height = canvas.height / scale;
    top = Math.max(203, height * .5 - 131);
  }

  function point(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return { x: (clientX - rect.left) * WIDTH / rect.width, y: (clientY - rect.top) * height / rect.height };
  }

  function rounded(x, y, w, h, radius, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  function gradient(x1, y1, x2, y2, colors) {
    const paint = ctx.createLinearGradient(x1, y1, x2, y2);
    colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
    return paint;
  }

  function line(x1, y1, x2, y2, color, width = 1) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function label(text, x, y, size, color, align = 'left', weight = 800) {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(text, x, y);
  }

  function backdrop(phase) {
    ctx.fillStyle = gradient(0, 0, WIDTH, height, ['#1c3943', '#203039', '#10202d']);
    ctx.fillRect(0, 0, WIDTH, height);
    if (background.complete && background.naturalWidth) {
      const ratio = Math.max(WIDTH / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * ratio;
      const h = background.naturalHeight * ratio;
      ctx.drawImage(background, (WIDTH - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(0, 0, 0, height, [
      '#071922e8', '#0a232aba', '#13303377', '#10232a9b', '#06151de7',
    ]);
    ctx.fillRect(0, 0, WIDTH, height);
    const vignette = ctx.createRadialGradient(WIDTH / 2, height * .54, 86, WIDTH / 2, height * .54, height * .57);
    vignette.addColorStop(0, '#080d1000');
    vignette.addColorStop(1, '#020b13ca');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, WIDTH, height);
    if (phase !== 'title') return;
    for (const star of stars) {
      ctx.globalAlpha = .17 + .15 * Math.sin(clock * 1.8 + star.phase);
      ctx.fillStyle = '#d7fff4';
      ctx.fillRect(star.x, star.y % height, 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  function board(open, phase, stage, levelCount) {
    const gutter = LEFT + SIZE;
    const exitY = top + EXIT_ROW * CELL;
    ctx.save();
    ctx.shadowColor = '#020a11ed';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 13;
    rounded(LEFT - 9, top - 9, SIZE + 18, SIZE + 18, 17, '#09171f');
    ctx.restore();
    rounded(LEFT - 9, top - 9, SIZE + 18, SIZE + 18, 17,
      gradient(LEFT, top - 8, gutter, top + SIZE, ['#567078', '#223b43', '#102730']), '#68888c');
    rounded(LEFT, top, SIZE, SIZE, 9, gradient(LEFT, top, gutter, top + SIZE, ['#263b44', '#1f303b', '#182c34']), '#070e16');

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(LEFT, top, SIZE, SIZE, 9);
    ctx.clip();
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const left = LEFT + x * CELL;
        const upper = top + y * CELL;
        if ((x + y) % 2 === 0) {
          ctx.fillStyle = '#b1d8e508';
          ctx.fillRect(left, upper, CELL, CELL);
        }
        if (x) line(left, upper + 2, left, upper + CELL - 2, '#a6c5c424');
        if (y) line(left + 2, upper, left + CELL - 2, upper, '#a6c5c424');
        rounded(left + 5, upper + 5, 2, 2, 1, '#bad3ce45');
        for (let dot = 0; dot < 3; dot++) {
          ctx.fillStyle = '#d1ebe310';
          ctx.fillRect(left + 8 + (dot * 13 + y * 3) % 35, upper + 11 + (dot * 17 + x * 7) % 31, 1, 1);
        }
      }
    }
    ctx.fillStyle = gradient(LEFT, exitY, gutter, exitY, ['#ffb83a04', open ? '#fff0a953' : '#ffbd4626']);
    ctx.fillRect(LEFT, exitY + 1, SIZE, CELL - 2);
    ctx.setLineDash([5, 6]);
    line(LEFT, exitY + 3, gutter, exitY + 3, '#ffcb6457');
    line(LEFT, exitY + CELL - 3, gutter, exitY + CELL - 3, '#ffcb6457');
    ctx.restore();

    rounded(gutter - 5, exitY + 2, 42, CELL - 4, 5, '#2b332e', '#ffcf7bac');
    for (const dy of [4, CELL - 8]) {
      for (let i = 0; i < 5; i++) {
        line(gutter - 1 + i * 7, exitY + dy + 3, gutter + 2 + i * 7, exitY + dy, '#e5ac55', 2);
      }
    }
    label('EXIT', gutter + 16, exitY + 17, 8, '#ffe19b', 'center', 900);
    ctx.save();
    ctx.translate(gutter + (open ? Math.sin(clock * 6) * 3 : 0) + 16, exitY + 31);
    ctx.shadowColor = '#ffda76';
    ctx.shadowBlur = open ? 12 : 3;
    line(-7, 0, 6, 0, '#ffdb7d', 2);
    line(2, -4, 6, 0, '#ffdb7d', 2);
    line(2, 4, 6, 0, '#ffdb7d', 2);
    ctx.restore();

    const signY = top - 40;
    if (phase === 'title') {
      rounded(LEFT, signY, 85, 20, 4, '#0f282ff0', '#85d7ce57');
      label('METRO LOT', LEFT + 42, signY + 13, 9, '#b1e9dd', 'center');
      label(String(levelCount).padStart(2, '0') + ' STAGES', gutter, signY + 13, 9, '#e2eee8', 'right');
    } else {
      label('LOT ' + String(stage + 1).padStart(2, '0'), LEFT, signY + 13, 10, '#b1e9dd');
      label(open ? 'EXIT LANE OPEN' : 'EXIT LANE BLOCKED', gutter, signY + 13, 9, open ? '#ffe491' : '#d5e3df', 'right');
    }

    for (const x of [LEFT - 3, gutter + 3]) for (const y of [top - 3, top + SIZE + 3]) {
      rounded(x - 2, y - 2, 4, 4, 2, '#77979a');
      line(x - 1, y, x + 1, y, '#253941');
    }
    const plateY = top + SIZE + 26;
    line(LEFT, plateY - 2, LEFT + 45, plateY - 2, '#c3ebdf50');
    line(gutter - 45, plateY - 2, gutter, plateY - 2, '#c3ebdf50');
    label('E A S T   G A T E', (LEFT + gutter) / 2, plateY + 1, 9, '#d2e5de', 'center');
  }

  function vehicle(car, index, position, selected) {
    const target = car.id === 'X';
    const truck = car.length === 3;
    const [light, mid, dark] = target ? ESCAPE_PAINT : PAINT[index % PAINT.length];
    const len = car.length * CELL - 10;
    const a = -len / 2;
    const b = len / 2;
    const cy = car.axis === 'y' ? position + car.length / 2 : car.y + .5;
    const cx = car.axis === 'x' ? position + car.length / 2 : car.x + .5;
    ctx.save();
    ctx.translate(LEFT + cx * CELL, top + cy * CELL);
    if (car.axis === 'y') ctx.rotate(Math.PI / 2);

    if (selected || target) {
      ctx.save();
      ctx.shadowColor = selected ? '#9cffeb' : '#ffd06d';
      ctx.shadowBlur = selected ? 15 : 8;
      rounded(a - 2, -20, len + 4, 40, 12, null, selected ? '#b8fff1' : '#ffcc67aa');
      ctx.restore();
    }
    ctx.save();
    ctx.shadowColor = '#000b';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 4;
    rounded(a + 2, -15, len - 3, 34, 10, '#101920');
    ctx.restore();

    const wheels = truck ? [a + 7, a + 22, b - 22] : [a + 10, b - 22];
    for (const x of wheels) {
      rounded(x, -19, 12, 6, 2, '#111920', '#4d5358');
      rounded(x, 13, 12, 6, 2, '#111920', '#4d5358');
    }
    const finish = gradient(0, -17, 0, 17, [light, mid, mid, dark]);
    rounded(a, -16.5, len, 33, truck ? 7 : 10, finish, dark);
    line(a + 9, -15, b - 8, -15, '#ffffff75');
    line(a + 8, 15, b - 9, 15, '#070e255d');
    const glass = gradient(0, -11, 0, 11, ['#a1dde1', '#305569', '#142b3b', '#1b3543']);
    if (truck) {
      const cab = b - 37;
      rounded(a + 4, -13, cab - a - 7, 26, 4, gradient(0, -13, 0, 13, [dark, mid, dark]), light);
      for (let x = a + 10; x < cab - 6; x += 7) {
        line(x, -10, x, 10, '#10273760');
        line(x + 1, -10, x + 1, 10, '#e4fff339');
      }
      rounded(cab + 2, -11, 27, 22, 5, glass, dark);
      rounded(cab + 3, -8, 12, 16, 3, mid);
      line(cab + 6, -6, cab + 13, -6, light);
    } else {
      const back = a + 18;
      const front = b - 19;
      ctx.beginPath();
      ctx.moveTo(back, -10);
      ctx.lineTo(back + 5, -12);
      ctx.lineTo(front - 5, -12);
      ctx.lineTo(front + 2, -8);
      ctx.lineTo(front + 2, 8);
      ctx.lineTo(front - 5, 12);
      ctx.lineTo(back + 5, 12);
      ctx.lineTo(back, 10);
      ctx.closePath();
      ctx.fillStyle = glass;
      ctx.fill();
      ctx.strokeStyle = dark;
      ctx.stroke();
      rounded(back + 10, -8, front - back - 21, 16, 3, finish);
      line(back + 13, -6, front - 14, -6, '#ffffff81');
      line(front + 7, -9, b - 4, -6, '#fff9da68');
      line(front + 7, 9, b - 4, 6, '#19253255');
      if (target) {
        rounded(a + 3, -2, 12, 4, 1, '#fff0b4');
        rounded(b - 13, -2, 11, 4, 1, '#fff0b4');
        label('P', (back + front) / 2, 3.5, 10, '#643714', 'center', 950);
      }
    }

    for (const y of [-10, 8]) {
      rounded(a + 2, y, 4, 3.5, 1, '#ed516c');
      rounded(b - 6, y, 4, 3.5, 1, '#fffbdf');
    }
    ctx.restore();
  }

  function positionFor(car) {
    const animation = animating.get(car.id);
    if (!animation) return car[car.axis];
    const progress = Math.min(1, animation.age / animation.duration);
    const position = animation.to + (animation.from - animation.to) * (1 - progress) ** 3;
    if (progress === 1) animating.delete(car.id);
    return position;
  }

  function burst(x, y, count, color) {
    if (reducedMotion.matches) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * tau;
      const speed = 28 + Math.random() * 145;
      motes.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40,
        life: .3 + Math.random() * .59, size: 1.2 + Math.random() * 3.5, color });
    }
  }

  function animateMove(car, from, won = false) {
    if (!reducedMotion.matches) animating.set(car.id, { from, to: won ? GRID + 1 : car[car.axis], age: 0, duration: won ? .45 : .17 });
    const x = LEFT + (car.x + (car.axis === 'x' ? car.length / 2 : .5)) * CELL;
    const y = top + (car.y + (car.axis === 'y' ? car.length / 2 : .5)) * CELL;
    burst(Math.min(x, WIDTH - 20), y, won ? 46 : 7, won ? '#ffd474' : '#a3e8da');
    if (won) shake = .34;
  }

  function showPopup(text, color = '#ffe19b') {
    popups.push({ text, color, age: 0 });
  }

  function bump() { shake = Math.max(shake, .13); }

  function clear() {
    animating.clear();
    motes.length = 0;
    popups.length = 0;
    shake = 0;
  }

  function paint(state, dt, { drag, focus, open, levelCount }) {
    if (!reducedMotion.matches) clock += dt;
    shake = Math.max(0, shake - dt);
    for (const animation of animating.values()) animation.age += dt;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    backdrop(state.phase);
    ctx.save();
    if (shake && !reducedMotion.matches) ctx.translate(Math.sin(clock * 147) * shake * 15, Math.cos(clock * 113) * shake * 9);
    board(open, state.phase, state.level, levelCount);
    if (open && state.phase !== 'title') {
      const glow = ctx.createRadialGradient(356, top + 127, 2, 356, top + 127, 43);
      glow.addColorStop(0, '#ffe3933b');
      glow.addColorStop(1, '#ffe39300');
      ctx.fillStyle = glow;
      ctx.fillRect(311, top + 82, 79, 90);
    }

    for (const [index, car] of state.cars.entries()) {
      if (drag?.car === car) continue;
      if (car.id === 'X' && state.phase === 'victory' && !animating.has(car.id)) continue;
      vehicle(car, index, positionFor(car), car.id === focus);
    }
    if (drag) vehicle(drag.car, state.cars.indexOf(drag.car), drag.position, true);

    for (let i = motes.length - 1; i >= 0; i--) {
      const particle = motes[i];
      particle.life -= dt;
      if (particle.life <= 0) { motes.splice(i, 1); continue; }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 85 * dt;
      ctx.globalAlpha = Math.min(1, particle.life * 2.6);
      rounded(particle.x, particle.y, particle.size, particle.size * .65, 1, particle.color);
    }
    ctx.globalAlpha = 1;
    for (let i = popups.length - 1; i >= 0; i--) {
      const popup = popups[i];
      popup.age += dt;
      if (popup.age > 1.8) { popups.splice(i, 1); continue; }
      const rise = reducedMotion.matches ? 0 : Math.min(18, popup.age * 22);
      const y = top + 56 - rise + i * 26;
      ctx.globalAlpha = Math.min(1, (1.8 - popup.age) * 3);
      rounded(LEFT + 48, y - 19, SIZE - 96, 26, 8, '#102b32f2', '#8de5d66a');
      label(popup.text, LEFT + SIZE / 2, y - 2, 12, popup.color, 'center', 900);
    }
    ctx.restore();
  }

  return {
    fit, point, paint, clear, animateMove, bump, showPopup,
    get boardTop() { return top; },
    settle(car, position) {
      const fixed = car[car.axis];
      if (position !== fixed && !reducedMotion.matches) animating.set(car.id, { from: position, to: fixed, age: 0, duration: .13 });
    },
    freeze(car) { animating.delete(car.id); },
  };
}
