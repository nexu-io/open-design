import { COLORS, STAGES, VIEW } from './config.js';

const { width, height, floor } = VIEW;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  let clock = 0;
  let flash = 0;
  let shot = '';
  let shake = 0;

  function gradient(x, y, x2, y2, stops) {
    const paint = ctx.createLinearGradient(x, y, x2, y2);
    stops.forEach(([offset, color]) => paint.addColorStop(offset, color));
    return paint;
  }

  function shape(points, fill, stroke, line = 1) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = line;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function glow(x, y, radius, color) {
    const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
    paint.addColorStop(0, color);
    paint.addColorStop(1, 'transparent');
    ctx.fillStyle = paint;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function drawBackdrop(tint) {
    ctx.fillStyle = gradient(0, 0, 0, height, [[0, '#132333'], [0.57, '#9e604b'], [1, '#161c30']]);
    ctx.fillRect(0, 0, width, height);
    if (backdrop.naturalWidth) {
      const ratio = Math.max(width / backdrop.naturalWidth, height / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * ratio;
      const h = backdrop.naturalHeight * ratio;
      ctx.drawImage(backdrop, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.fillStyle = gradient(0, 0, 0, height, [[0, '#09111e9c'], [0.70, '#11182815'], [1, '#0a1018']]);
    ctx.fillRect(0, 0, width, height);
    glow(960, 442, 340, tint + '38');
    for (let i = 0; i < 38; i++) {
      const x = (i * 173.3 + clock * (10 + i % 13)) % 1330 - 25;
      const y = (i * 47.3 - clock * (8 + i % 8) + 720 * 1e6) % 720;
      ctx.globalAlpha = (Math.sin(i + clock * 1.8) + 1) * 0.22;
      ctx.fillStyle = i % 4 ? tint : COLORS.player;
      ctx.fillRect(x, y, i % 4 ? 2 : 3, i % 4 ? 2 : 3);
    }
    ctx.globalAlpha = 1;
  }

  function deck() {
    const steel = gradient(0, 480, 0, 665, [[0, '#242c36'], [0.45, '#121822'], [0.7, '#252b34'], [1, '#0b1018']]);
    shape([[0, 552], [225, 496], [1062, 496], [1280, 552], [1280, 720], [0, 720]], steel);
    shape([[0, 574], [240, 513], [1046, 513], [1280, 574], [1280, 587], [1038, 524], [245, 524], [0, 587]],
      '#2b313c', '#81838a', 1);
    for (let i = -4; i <= 10; i++) {
      ctx.strokeStyle = '#727c922a';
      ctx.beginPath();
      ctx.moveTo(640 + i * 71, 515);
      ctx.lineTo(640 + i * 141, 720);
      ctx.stroke();
    }
    [572, 608, 654, 705].forEach(y => {
      ctx.fillStyle = '#aabbcc24';
      ctx.fillRect(0, y, width, 1);
    });
    ctx.fillStyle = gradient(0, 623, 0, height, [[0, '#05091000'], [1, '#050910db']]);
    ctx.fillRect(0, 623, width, 97);

    for (const [x, color] of [[225, COLORS.player], [1055, COLORS.rival]]) {
      glow(x, 536, 108, color + '20');
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 11;
      ctx.fillRect(x - 31, 525, 62, 2);
      ctx.shadowBlur = 0;
    }

    for (let i = 0; i < 9; i++) {
      const x = 575 + i * 15;
      shape([[x, 613], [x + 8, 613], [x + 3, 621], [x - 5, 621]], '#d68a5140');
    }
  }

  function robot(x, y, size, direction, accent, recoil, guard) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size * direction, size);
    ctx.beginPath();
    ctx.ellipse(1, 2, 78, 14, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#05080ac7';
    ctx.fill();
    ctx.translate(-recoil * 7, Math.sin(clock * 2.6 + direction) * 2 - recoil * 4);
    const shell = gradient(-38, -205, 47, -58, [[0, '#b3c4ce'], [0.24, '#57677b'], [0.58, '#1c2738'], [1, '#435163']]);
    const black = gradient(0, -180, 0, 0, [[0, '#344253'], [0.56, '#141c2b'], [1, '#0a111c']]);
    const edge = '#7b8a9e';
    ctx.shadowColor = '#070911';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 5;
    shape([[-29, -113], [30, -114], [40, -74], [18, -59], [-26, -62], [-42, -78]], black, edge, 2);
    shape([[-32, -78], [-7, -74], [-9, -41], [-18, -12], [-13, -3], [-51, -3], [-51, -13], [-38, -23]], shell, edge, 2);
    shape([[14, -76], [38, -82], [44, -50], [47, -19], [62, -11], [61, -3], [23, -3], [14, -30], [22, -46]], shell, edge, 2);
    shape([[-48, -145], [-30, -159], [24, -162], [44, -144], [35, -106], [16, -86], [-20, -87], [-42, -102]], shell, edge, 2);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    shape([[-35, -138], [26, -145], [24, -115], [10, -104], [-23, -111]], black, '#9ba8b6', 1);
    shape([[-27, -131], [-15, -133], [4, -114], [-10, -116]], accent);
    shape([[-19, -156], [12, -157], [25, -151], [-24, -150]], '#cce5f291');
    shape([[13, -133], [19, -134], [17, -128], [11, -127]], '#d2e9f2b9');
    shape([[-32, -65], [-15, -64], [-16, -59], [-33, -60]], '#afc4d47d');
    shape([[25, -65], [39, -69], [40, -64], [25, -60]], '#afc4d47d');
    shape([[27, -29], [43, -32], [44, -25], [27, -23]], '#0d1825');
    shape([[-41, -10], [-20, -10], [-20, -6], [-43, -6]], accent + '85');
    shape([[-12, -174], [-22, -185], [-20, -207], [-3, -226], [29, -224], [45, -210], [46, -187], [31, -172]], shell, edge, 2);
    shape([[-16, -202], [36, -207], [47, -199], [43, -184], [13, -180], [-18, -186]], '#07101c', '#8d9aa9');
    ctx.shadowColor = accent;
    ctx.shadowBlur = 15;
    shape([[-10, -197], [40, -200], [39, -191], [5, -188], [-11, -192]], accent);
    ctx.shadowBlur = 0;
    shape([[-6, -219], [27, -220], [34, -216], [-10, -214]], '#e2f2fa9c');
    shape([[-50, -140], [-30, -148], [-24, -124], [-28, -105], [-49, -103], [-58, -117]], shell, edge, 2);
    shape([[-49, -104], [-32, -103], [-33, -79], [-45, -68], [-58, -76]], black, edge, 2);

    ctx.translate(27, -131);
    ctx.rotate(-guard * 0.42 - recoil * 0.18);
    shape([[-12, -11], [14, -16], [29, 1], [25, 14], [4, 17], [-13, 8]], shell, edge, 2);
    shape([[24, -8], [58, -9], [68, -3], [66, 12], [32, 16], [22, 9]], black, edge, 2);
    shape([[54, -18], [83, -23], [105, -17], [105, 1], [80, 8], [56, 5]], shell, edge, 2);
    shape([[66, -15], [81, -18], [96, -15], [96, -11], [67, -7]], accent);
    shape([[100, -17], [113, -13], [113, -3], [101, 1]], '#111b29', accent);
    ctx.restore();
  }

  function emit(type, state) {
    if (type === 'start' || type === 'menu') {
      particles.length = 0;
      shot = '';
      flash = shake = 0;
      return;
    }
    if (type !== 'hit' && type !== 'early' && type !== 'late') return;
    shot = type;
    flash = 1;
    shake = reduced.matches ? 0 : 1;
    const x = type === 'hit' ? 950 : type === 'late' ? state.x + 46 : state.x + 145;
    for (let i = 0; i < (reduced.matches ? 10 : 44); i++) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = 35 + Math.random() * 380;
      particles.push({
        x, y: floor - 151, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity,
        life: 0.16 + Math.random() * 0.62, size: 1 + Math.random() * 4,
      });
    }
  }

  function effects(dt, x) {
    const color = shot === 'hit' ? COLORS.player : COLORS.rival;
    if (flash > 0) {
      ctx.globalAlpha = flash;
      const from = shot === 'late' ? 830 : x + 146;
      const to = shot === 'hit' ? 950 : shot === 'late' ? x + 46 : from + 78;
      const y = floor - 149;
      glow(from, y, 76, color + 'af');
      glow(to, y, 65, color + 'a0');
      ctx.shadowColor = color;
      ctx.shadowBlur = 18;
      shape([[from, y - 4], [to, y - 2], [to, y + 3], [from, y + 4]], color);
      ctx.shadowBlur = 0;
      shape([[from, y - 1], [to, y], [to, y + 1], [from, y + 2]], '#fff7e6');
      ctx.globalAlpha = 1;
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 370 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 3);
      ctx.strokeStyle = i % 4 ? color : COLORS.hot;
      ctx.lineWidth = p.size;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.027, p.y - p.vy * 0.027);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function render(dt, state, titleScene) {
    const activeDelta = state.phase === 'paused' ? 0 : dt;
    if (!reduced.matches) clock += activeDelta;
    flash = Math.max(0, flash - activeDelta * 5.5);
    shake = Math.max(0, shake - activeDelta * 4);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    drawBackdrop(STAGES[state.level].tint);
    ctx.save();
    ctx.translate(Math.sin(clock * 160) * shake * 10, Math.cos(clock * 124) * shake * 5);
    deck();
    const ready = state.beat === 'draw' && state.phase === 'playing';
    const feint = state.beat === 'hold' && state.feint && state.elapsed > 0.59 && state.elapsed < 0.88;
    const playerX = titleScene ? 765 : state.x;
    const rivalX = titleScene ? 1119 : 970;
    const scale = titleScene ? 1.23 : 1.1;
    const enemyColor = STAGES[state.level].tint;
    glow(playerX, floor - 108, 146, COLORS.player + '23');
    glow(rivalX, floor - 113, 168, enemyColor + '33');
    if (ready || feint) glow(rivalX, floor - 155, 135, enemyColor + '44');
    robot(playerX, floor, scale, 1, COLORS.player, shot === 'hit' || shot === 'early' ? flash : 0, ready ? 0.22 : 0);
    robot(rivalX, floor + 1, scale * 1.08, -1, enemyColor, shot === 'late' ? flash : 0, ready || feint ? 1 : 0);
    effects(activeDelta, playerX);
    ctx.restore();
  }

  return { emit, render };
}
