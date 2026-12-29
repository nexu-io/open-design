import { DIRECTIONS, PALETTE, RULES } from './config.js';

export function createRenderer(canvas, boardArea) {
  const ctx = canvas.getContext('2d');
  const backdrop = new Image();
  backdrop.src = './assets/bg.jpg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const popups = [];
  let poses = [];
  let shake = 0;
  let width = 0, height = 0, centerX = 0, centerY = 0, areaWidth = 0, areaHeight = 0;
  let time = 0;

  function resize() {
    const frame = canvas.getBoundingClientRect();
    const area = boardArea.getBoundingClientRect();
    const density = Math.min(2, window.devicePixelRatio || 1);
    ({ width, height } = frame);
    if (!width || !height) return;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    areaWidth = area.width;
    areaHeight = area.height;
    centerX = area.left - frame.left + areaWidth / 2;
    centerY = area.top - frame.top + areaHeight / 2;
  }

  function box(x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 0.015;
      ctx.stroke();
    }
  }

  function gradient(top, bottom, start = 0, end = 1) {
    const paint = ctx.createLinearGradient(0, start, 0, end);
    paint.addColorStop(0, top);
    paint.addColorStop(1, bottom);
    return paint;
  }

  function backdropLayer() {
    ctx.fillStyle = gradient('#264542', '#0b191a', 0, height);
    ctx.fillRect(0, 0, width, height);
    if (backdrop.naturalWidth) {
      const scale = Math.max(width / backdrop.naturalWidth, height / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale, h = backdrop.naturalHeight * scale;
      ctx.globalAlpha = 0.29;
      ctx.drawImage(backdrop, (width - w) / 2, (height - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    const haze = ctx.createRadialGradient(centerX, centerY, 6, centerX, centerY, Math.max(width, height) * .58);
    haze.addColorStop(0, '#2c675356');
    haze.addColorStop(.55, '#06262084');
    haze.addColorStop(1, '#030c0fee');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 0, width, height);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#dcf4cd0b';
    ctx.beginPath();
    for (let x = width / 2 % 24; x <= width; x += 24) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = centerY % 24; y <= height; y += 24) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();

    for (let i = 0; i < 24; i += 1) {
      const x = ((i * 73.29) + Math.sin(time * .31 + i * 1.9) * 9 + width) % width;
      const y = ((i * 117.37 - time * (3 + i % 4)) % height + height) % height;
      ctx.fillStyle = `rgba(228, 245, 171, ${.13 + Math.sin(time + i) * .09})`;
      ctx.fillRect(x, y, i % 5 === 0 ? 2 : 1, i % 5 === 0 ? 2 : 1);
    }
  }

  function tile(x, y) {
    box(.012, .012, .976, .976, .04, gradient(PALETTE.floor[(x + y) % 2], '#17292c'));
    ctx.fillStyle = '#86aba41f';
    ctx.fillRect(.09, .06, .82, .017);
    ctx.fillRect(.09, .80, .11, .019);
    ctx.fillRect(.10, .86, .052, .02);
  }

  function wall(x, y) {
    const [top, mid, bottom] = PALETTE.wall;
    box(-.026, .06, 1.052, .98, .095, '#060e11a0');
    box(.015, .015, .97, .97, .075, gradient(mid, bottom));
    box(.041, .033, .918, .758, .065, gradient(top, mid, 0, .76), '#96b3a65c');
    box(.131, .105, .738, .607, .04, gradient('#374e4e', '#55746c'), '#152c2d99');
    ctx.fillStyle = '#acd3b76d';
    for (const bolt of [.105, .895]) {
      ctx.beginPath();
      ctx.arc(bolt, .41, .023, 0, Math.PI * 2);
      ctx.fill();
    }
    if ((x * 3 + y * 5) % 11 === 0) {
      for (let i = 0; i < 4; i += 1) {
        ctx.fillStyle = '#d7a76586';
        ctx.fillRect(.24 + i * .14, .37, .071, .086);
      }
    }
  }

  function dock(occupied) {
    const glow = ctx.createRadialGradient(.5, .49, .08, .5, .49, .53);
    glow.addColorStop(0, '#b2f88382');
    glow.addColorStop(1, '#a8ee7900');
    ctx.globalAlpha = .72 + Math.sin(time * 3) * .17;
    box(0, 0, 1, 1, .04, glow);
    ctx.globalAlpha = 1;
    box(.16, .14, .68, .72, .14, '#122e28', '#a3d992a0');
    ctx.translate(.5, .5);
    ctx.rotate(Math.PI / 4);
    box(-.207, -.207, .414, .414, .055, occupied ? '#55794d' : '#214a36', PALETTE.mint);
    box(-.061, -.061, .122, .122, .022, PALETTE.mint);
  }

  function crate(placed) {
    const [light, mid, dark] = placed ? PALETTE.docked : PALETTE.wood;
    box(.06, .16, .88, .81, .12, '#050a0bc9');
    box(.10, .10, .80, .82, .086, gradient(mid, dark));
    box(.12, .075, .76, .72, .065, gradient(light, mid, .05, .75), light);
    for (let i = 0; i < 3; i += 1) {
      const y = .16 + .19 * i;
      box(.21, y, .58, .157, .014, gradient(mid, dark, y + .1, y + .19));
      box(.26, y + .028, .31 - .043 * i, .014, .005, '#ffffff59');
      box(.48 - .04 * i, y + .093, .21, .014, .005, '#33231355');
    }
    ctx.save();
    ctx.translate(.5, .43);
    ctx.rotate(-Math.PI / 4);
    box(-.415, -.054, .83, .108, .025, gradient(light, mid, -.05, .07), '#ffe4aa88');
    ctx.restore();
    for (const x of [.174, .826]) {
      for (const y of [.127, .741]) box(x - .02, y, .043, .043, .015, dark);
    }
    if (placed) box(.28, .82, .44, .04, .017, PALETTE.mint);
  }

  function worker(direction, idle) {
    ctx.save();
    ctx.translate(.5, .53);
    ctx.fillStyle = '#050c0dc2';
    ctx.beginPath();
    ctx.ellipse(0, .27, .34, .12, 0, 0, Math.PI * 2);
    ctx.fill();
    const [x, y] = DIRECTIONS[direction];
    ctx.translate(0, idle);
    ctx.rotate(Math.atan2(y, x) - Math.PI / 2);
    box(-.24, -.04, .17, .37, .06, '#101d24');
    box(.07, -.04, .17, .37, .06, '#101d24');
    box(-.35, -.17, .70, .40, .145, gradient('#e6ad5d', '#79442b', -.17, .22));
    box(-.27, -.205, .54, .40, .135, gradient('#ffe796', '#bf7238', -.21, .2), '#ffe8aa');
    box(-.215, -.235, .43, .325, .12, gradient('#ffffbe', '#eaaa4d', -.23, .11));
    box(-.165, -.205, .105, .034, .014, '#ffffffbd');
    box(-.19, .045, .38, .10, .043, '#3b533f');
    box(-.13, .058, .26, .035, .014, '#b1ffd7');
    ctx.restore();
  }

  function reset(game, clearEffects = true) {
    poses = [game.player, ...game.crates].map(cell => ({
      x: cell % game.width, y: Math.floor(cell / game.width),
    }));
    if (clearEffects) {
      particles.length = 0;
      popups.length = 0;
      shake = 0;
    }
  }

  function impact(event) {
    if (event.type === 'step') return;
    const docked = event.type === 'dock';
    const soft = reducedMotion.matches;
    if (docked) popups.push({ cell: event.cell, combo: event.combo, life: 1.15 });
    if (soft) return;
    shake = docked ? 4.2 : event.type === 'push' ? 1.5 : 2.1;
    if (event.type === 'bump') return;
    for (let i = 0; i < (docked ? 27 : 8); i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = .4 + Math.random() * 2.4;
      particles.push({
        cell: event.cell, x: 0, y: 0, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
        size: .025 + Math.random() * .053, life: .25 + Math.random() * .46,
        color: docked && i % 3 !== 0 ? PALETTE.mint : PALETTE.amber,
      });
    }
  }

  function draw(game, dt) {
    if (!width || !height) return;
    if (!reducedMotion.matches) time += dt;
    backdropLayer();
    const scale = Math.min(65, (areaWidth - 30) / game.width, (areaHeight - 30) / game.height);
    if (scale <= 0) return;
    shake *= Math.exp(-20 * dt);
    ctx.save();
    ctx.translate(centerX - scale * game.width / 2 + Math.sin(time * 133) * shake,
      centerY - scale * game.height / 2 + Math.cos(time * 167) * shake * .5);
    ctx.scale(scale, scale);
    function at(x, y, callback) {
      ctx.save();
      ctx.translate(x, y);
      callback();
      ctx.restore();
    }
    function atCell(cell, callback) {
      at(cell % game.width, Math.floor(cell / game.width), callback);
    }
    ctx.shadowColor = '#000a';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 9;
    box(-.095, -.08, game.width + .19, game.height + .20, .18, PALETTE.void, '#adc1a45e');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    for (const cell of game.floor) {
      atCell(cell, () => tile(cell % game.width, Math.floor(cell / game.width)));
    }
    for (const cell of game.walls) {
      atCell(cell, () => wall(cell % game.width, Math.floor(cell / game.width)));
    }
    for (const cell of game.goals) atCell(cell, () => dock(game.crates.includes(cell)));
    const cells = [game.player, ...game.crates];
    const follow = reducedMotion.matches ? 1 : 1 - Math.exp(-3 * dt / RULES.stepDuration);
    cells.forEach((cell, i) => {
      const x = cell % game.width, y = Math.floor(cell / game.width);
      const pose = poses[i] ??= { x, y };
      pose.x += (x - pose.x) * follow;
      pose.y += (y - pose.y) * follow;
    });
    cells.map((cell, i) => ({ cell, i, pose: poses[i] })).sort((a, b) => a.pose.y - b.pose.y)
      .forEach(({ cell, i, pose }) => at(pose.x, pose.y, () => {
        if (i) crate(game.goals.has(cell));
        else worker(game.facing, Math.sin(time * 3.4) * .025);
      }));

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const spark = particles[i];
      spark.life -= dt;
      if (spark.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      spark.x += spark.dx * dt;
      spark.y += spark.dy * dt;
      spark.dy += 1.9 * dt;
      atCell(spark.cell, () => {
        ctx.globalAlpha = Math.min(1, spark.life * 3);
        box(.5 + spark.x, .48 + spark.y, spark.size, spark.size, .012, spark.color);
      });
    }
    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const popup = popups[i];
      popup.life -= dt;
      if (popup.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      atCell(popup.cell, () => {
        ctx.globalAlpha = Math.min(1, popup.life * 3);
        ctx.textAlign = 'center';
        ctx.font = '900 .27px system-ui';
        ctx.lineWidth = .06;
        ctx.strokeStyle = '#0b191b';
        ctx.fillStyle = PALETTE.mint;
        const label = `+${RULES.placementPoints}${popup.combo > 1 ? `  ×${popup.combo}` : ''}`;
        const y = reducedMotion.matches ? -.12 : -.17 - (1.15 - popup.life) * .57;
        ctx.strokeText(label, .5, y);
        ctx.fillText(label, .5, y);
      });
    }
    ctx.restore();
  }

  new ResizeObserver(resize).observe(boardArea);
  window.addEventListener('resize', resize);
  return { draw, reset, resize, impact };
}
