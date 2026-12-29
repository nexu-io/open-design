import { BOARD, GUIDE, PALETTES, makeRandom } from './config.js';

const { width, height } = BOARD;
const tau = Math.PI * 2;
const mix = (a, b, t) => {
  const channel = offset => Math.round(parseInt(a.slice(offset, offset + 2), 16) * (1 - t) + parseInt(b.slice(offset, offset + 2), 16) * t);
  return `rgb(${channel(1)} ${channel(3)} ${channel(5)})`;
};

function gradient(ctx, top, bottom, y1, y2) {
  const fill = ctx.createLinearGradient(0, y1, 0, y2);
  fill.addColorStop(0, top);
  fill.addColorStop(1, bottom);
  return fill;
}

function oval(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, tau);
  ctx.fillStyle = fill;
  ctx.fill();
}

function box(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function stroke(ctx, fill, lineWidth, path) {
  ctx.beginPath();
  path(ctx);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = fill;
  ctx.stroke();
}

function shape(ctx, fill, path) {
  ctx.beginPath();
  path(ctx);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

export function drawCow(ctx, x, y, scale, flip, colors = GUIDE) {
  const { coat, spot, nose, ink } = colors;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale * flip, scale);
  oval(ctx, 0, 21, 25, 6, '#24382544');
  const fur = gradient(ctx, '#fff8dc', coat, -38, -10);
  for (const side of [-1, 1]) {
    shape(ctx, fur, path => {
      path.moveTo(side * 9, -17);
      path.quadraticCurveTo(side * 10, -33, side * 20, -32);
      path.quadraticCurveTo(side * 17, -25, side * 20, -18);
    });
    oval(ctx, side * 20, -13, 10, 5, coat, side * .27);
    oval(ctx, side * 23, -12, 5.4, 2.4, nose, side * .27);
    box(ctx, side * 10 - 4, 12, 8, 10, 3, ink);
  }
  const body = gradient(ctx, coat, spot, 6, 48);
  oval(ctx, 0, 9, 19, 14, body);
  oval(ctx, 10, 14, 6, 5, spot, .28);
  box(ctx, -20, -22, 40, 37, 14, gradient(ctx, coat, spot, -20, 43));
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-20, -22, 40, 37, 14);
  ctx.clip();
  oval(ctx, -14, -16, 12, 11, spot, .35);
  oval(ctx, 18, -9, 6, 8, spot, -.4);
  ctx.restore();
  stroke(ctx, '#fff9d673', 1.8, path => {
    path.moveTo(-6, -19);
    path.quadraticCurveTo(2, -22, 11, -17);
  });
  for (const side of [-1, 1]) {
    oval(ctx, side * 9, -7, 2.65, 3.2, ink);
    oval(ctx, side * 9 - .55, -8, .85, .9, '#fff7d9');
  }
  box(ctx, -16, -2, 32, 16, 8, gradient(ctx, nose, coat, 10, 38));
  oval(ctx, -6, 5, 2, 1.25, ink, -.25);
  oval(ctx, 6, 5, 2, 1.25, ink, .25);
  stroke(ctx, ink, 1, path => {
    path.moveTo(-2.6, 9);
    path.quadraticCurveTo(0, 11, 2.6, 9);
  });
  ctx.restore();
}

function drawProp(ctx, kind, palette, shade) {
  const [, , , ground, leaf, , ...goods] = palette;
  const color = goods[shade];
  const light = mix(color, '#fff9d6', .55);
  const dark = mix(color, '#594330', .57);
  const green = mix(leaf, '#f4f8a2', .42);
  const glaze = gradient(ctx, light, dark, -30, 22);
  oval(ctx, 0, 17, 24, 6, '#213e3a37');
  if (kind === 'tree' || kind === 'bush') {
    const lift = kind === 'tree' ? 13 : 0;
    if (lift) box(ctx, -4, -5, 8, 25, 3, dark);
    ctx.translate(0, -lift);
    const foliage = gradient(ctx, green, leaf, -26, 16);
    oval(ctx, -11, 1, 14, 12, foliage);
    oval(ctx, 12, 2, 13, 13, foliage);
    oval(ctx, 0, -7, 17, 17, foliage);
    for (const [x, y] of [[-13, 0], [4, -14], [13, 4], [-2, 8]]) {
      oval(ctx, x, y, 3.5, 3.5, glaze);
      oval(ctx, x - .8, y - 1.1, 1, .85, light);
    }
  } else if (kind === 'flower' || kind === 'reed') {
    const reed = kind === 'reed';
    for (const [x, y, angle] of [[-13, -8, -.35], [0, -19, .02], [13, -9, .33]]) {
      stroke(ctx, leaf, 2.6, path => { path.moveTo(x, y); path.quadraticCurveTo(x * .5, 8, x * .7, 18); });
      oval(ctx, x - 4, y + 15, 6, 2.8, green, .55);
      if (reed) {
        oval(ctx, x, y, 3.2, 11, glaze, angle);
      } else {
        for (let i = 0; i < 5; i += 1) {
          const a = i * tau / 5;
          oval(ctx, x + Math.cos(a) * 5, y + Math.sin(a) * 5, 4.5, 3.5, glaze, a);
        }
        oval(ctx, x, y, 3.4, 3.4, '#ffe48c');
      }
    }
    box(ctx, -14, 12, 28, 7, 3, ground);
  } else if (kind === 'hay') {
    box(ctx, -23, -16, 46, 33, 12, glaze);
    oval(ctx, 9, .5, 14, 15.5, gradient(ctx, light, color, -15, 18));
    for (const radius of [4, 8, 11]) {
      stroke(ctx, dark, .75, path => path.ellipse(9, 1, radius, radius + 1, 0, -.4, 5.6));
    }
    for (const y of [-9, -2, 5, 12]) stroke(ctx, light, 1.1, path => { path.moveTo(-20, y); path.lineTo(-8, y - 1); });
  } else if (kind === 'stall') {
    box(ctx, -18, -8, 36, 28, 3, glaze);
    box(ctx, -13, -8, 26, 13, 2, dark);
    for (const x of [-8, 0, 8]) oval(ctx, x, 2, 3.5, 3, light);
    shape(ctx, gradient(ctx, light, color, -34, -9), path => {
      path.moveTo(-16, -31); path.lineTo(16, -31); path.lineTo(24, -12);
      path.quadraticCurveTo(24, -7, 18, -7); path.lineTo(-18, -7); path.quadraticCurveTo(-24, -7, -24, -12);
    });
    for (const x of [-10, 4]) shape(ctx, '#fff5d386', path => {
      path.moveTo(x, -30); path.lineTo(x + 6, -30); path.lineTo(x * 1.3 + 7, -9); path.lineTo(x * 1.3, -9);
    });
    box(ctx, -21, 6, 42, 4, 2, light);
  } else if (kind === 'boat') {
    oval(ctx, 0, 14, 27, 8, '#61b6ba6b');
    shape(ctx, glaze, path => {
      path.moveTo(-24, 7); path.lineTo(24, 7); path.quadraticCurveTo(19, 20, 11, 20);
      path.lineTo(-13, 20); path.quadraticCurveTo(-20, 20, -24, 7);
    });
    stroke(ctx, dark, 2, path => { path.moveTo(1, 7); path.lineTo(1, -30); });
    shape(ctx, gradient(ctx, light, color, -30, 7), path => {
      path.moveTo(3, -30); path.quadraticCurveTo(20, -13, 23, 3); path.lineTo(3, 3);
    });
    shape(ctx, '#fff0c4d0', path => { path.moveTo(-2, -20); path.lineTo(-14, 3); path.lineTo(-2, 3); });
  } else if (kind === 'barrel') {
    box(ctx, -17, -16, 34, 36, 8, glaze);
    for (const y of [-8, 12]) box(ctx, -17, y, 34, 3, 1, dark);
    oval(ctx, 0, -14, 16, 5, light);
    oval(ctx, 0, -14, 11, 2.8, dark);
    stroke(ctx, '#fff6d16c', 1.8, path => { path.moveTo(-11, -5); path.quadraticCurveTo(-13, 1, -11, 10); });
  } else if (kind === 'crate') {
    box(ctx, -20, -16, 40, 35, 4, glaze);
    box(ctx, -16, -12, 32, 26, 2, dark);
    for (const y of [-10, -2, 6]) box(ctx, -15, y, 30, 6, 1, color);
    stroke(ctx, light, 3, path => { path.moveTo(-14, 12); path.lineTo(14, -11); });
  } else {
    stroke(ctx, dark, 3.5, path => { path.moveTo(-17, 0); path.bezierCurveTo(-17, -33, 17, -33, 17, 0); });
    for (const [x, y] of [[-13, -1], [-6, -9], [3, -4], [9, -10], [15, 0]]) {
      oval(ctx, x, y, 6, 6, gradient(ctx, light, color, y - 6, y + 6));
      oval(ctx, x - 1, y - 2, 1.5, 1, '#fff4ca');
    }
    box(ctx, -21, 0, 42, 19, [3, 3, 10, 10], glaze);
    for (const y of [5, 9, 13]) stroke(ctx, dark, .85, path => { path.moveTo(-14, y); path.lineTo(14, y); });
  }
}

function scenery(ctx, theme, palette) {
  const [, , near, , shade, sand, gold, pink] = palette;
  const market = ['fair', 'midnight', 'finale'].includes(theme);
  const waterfront = ['harbor', 'riverside'].includes(theme);
  const farm = ['meadow', 'dusk', 'frost'].includes(theme);
  if (market) {
    const wire = path => { path.moveTo(193, 63); path.quadraticCurveTo(250, 94, 347, 50); };
    stroke(ctx, shade, 1.2, wire);
    for (let i = 0; i < 10; i += 1) {
      const t = (i + 1) / 11;
      const x = 193 * (1 - t) ** 2 + 500 * (1 - t) * t + 347 * t * t;
      const y = 63 * (1 - t) ** 2 + 188 * (1 - t) * t + 50 * t * t;
      if (theme === 'midnight') {
        oval(ctx, x, y + 4, 6, 6, '#ffe2a044');
        oval(ctx, x, y + 4, 2.5, 3.2, '#ffdda0');
      } else {
        shape(ctx, i % 2 ? pink : gold, path => {
          path.moveTo(x - 4, y); path.lineTo(x + 4, y + 1); path.lineTo(x, y + 9);
        });
      }
    }
  }
  if (waterfront) {
    box(ctx, 245, 68, 87, 14, 7, '#8ac7c9');
    for (const x of [250, 264, 310, 327]) box(ctx, x, 59, 4, 17, 1, shade);
    box(ctx, 242, 63, 92, 6, 2, sand);
    return;
  }
  if (farm) {
    const x = theme === 'dusk' ? 206 : 273;
    box(ctx, x, 51, 34, 26, 2, pink);
    shape(ctx, theme === 'frost' ? '#f2f4e5' : shade, path => {
      path.moveTo(x - 5, 53); path.lineTo(x + 5, 42); path.lineTo(x + 27, 42);
      path.lineTo(x + 38, 53);
    });
    box(ctx, x + 12, 58, 11, 19, [4, 4, 0, 0], shade);
    stroke(ctx, sand, 1.3, path => { path.moveTo(x + 14, 62); path.lineTo(x + 21, 70); });
  }
  if (market || farm) return;
  for (let i = 0; i < 8; i += 1) {
    const x = 160 + i * 23;
    const y = 70 + Math.sin(i * .8) * 9;
    box(ctx, x - 1, y - 3, 2, 10, 1, shade);
    oval(ctx, x, y - 6, 9, 8, near);
    oval(ctx, x - 2, y - 8, 6, 5, mix(near, sand, .28));
    oval(ctx, x + 2, y - 5, 1.6, 1.6, theme === 'orchard' ? pink : gold);
  }
}

function landscape(ctx, state, palette) {
  const [sky, far, near, ground, shade, sand] = palette;
  const { theme, seed } = state.level;
  const random = makeRandom(seed + 904);
  ctx.fillStyle = gradient(ctx, sky, shade, 0, 620);
  ctx.fillRect(0, 0, width, height);
  oval(ctx, theme === 'midnight' ? 271 : 311, 38, 21, 21, '#fff0baae');
  for (const [x, y, scale] of [[64, 35, 1], [225, 47, .85], [162, 22, .58]]) {
    oval(ctx, x, y, 27 * scale, 6 * scale, '#fff7de72');
    oval(ctx, x + 8 * scale, y - 4 * scale, 10 * scale, 7 * scale, '#fff7de72');
  }
  shape(ctx, far, path => {
    path.moveTo(0, 65); path.quadraticCurveTo(60, 10, 133, 64);
    path.quadraticCurveTo(227, 102, 300, 60); path.quadraticCurveTo(331, 44, 360, 53);
    path.lineTo(360, 130); path.lineTo(0, 130);
  });
  const lawn = gradient(ctx, near, shade, 50, 530);
  lawn.addColorStop(.22, ground);
  shape(ctx, lawn, path => {
    path.moveTo(0, 86); path.quadraticCurveTo(103, 57, 185, 79);
    path.quadraticCurveTo(285, 24, 360, 79); path.lineTo(360, 470); path.lineTo(0, 470);
  });
  scenery(ctx, theme, palette);
  const river = ['harbor', 'riverside'].includes(theme);
  const curve = (seed % 5 - 2) * 9;
  const lane = path => {
    path.moveTo(-26, 141); path.bezierCurveTo(90, 116 + curve, 269, 168, 382, 142);
    path.moveTo(-20, 264); path.bezierCurveTo(110, 243, 260, 274 - curve, 382, 256);
    path.moveTo(-20, 381); path.bezierCurveTo(84, 400 + curve, 270, 353, 380, 388);
  };
  stroke(ctx, '#283e2e2b', 22, lane);
  stroke(ctx, river ? '#73aeb2' : sand, 17, lane);
  stroke(ctx, river ? '#d7f4eaa0' : '#fff0c66b', 1.4, lane);
  for (let i = 0; i < 380; i += 1) {
    const x = random() * width;
    const y = 68 + random() * 402;
    const size = .55 + random() * 1.35;
    oval(ctx, x, y, size * 1.45, size, i % 3 ? '#fcf5b548' : '#234d323f');
    if (i % 11 === 0) stroke(ctx, '#26503955', 1, path => {
      path.moveTo(x - 3, y - 3); path.lineTo(x, y + 2); path.lineTo(x + 2, y - 4);
    });
  }
  for (const x of [12, 348]) {
    for (let y = 75; y < 460; y += 29) {
      const radius = 4 + random() * 8;
      oval(ctx, x, y, radius, 6, '#38583c3c');
      oval(ctx, x - 1, y - 2, radius * .8, 4.3, '#e3eb9b54');
    }
  }
}

function cowColors(level, palette, index) {
  const color = palette[6 + index];
  return {
    coat: color,
    spot: mix(color, GUIDE.spot, level.contrast * .87),
    nose: mix(color, GUIDE.nose, .45 + level.contrast * .26),
    ink: mix(color, GUIDE.ink, .45 + level.contrast * .48),
  };
}

function drawDisguisedCow(ctx, level, palette, spot) {
  const color = palette[6 + spot.shade];
  if (level.contrast < .84) {
    ctx.save();
    ctx.translate(-spot.flip * 6, 3);
    ctx.scale(.92, .84);
    drawProp(ctx, spot.prop, palette, spot.shade);
    ctx.restore();
  }
  drawCow(ctx, spot.flip * 4, 0, level.scale, spot.flip, cowColors(level, palette, spot.shade));
  if (level.contrast < .64) {
    const trim = gradient(ctx, mix(color, '#fff2c6', .48), mix(color, '#433c31', .52), 13, 23);
    if (['stall', 'basket', 'barrel', 'crate', 'boat'].includes(spot.prop)) {
      box(ctx, -16, 13, 32, 8, [2, 2, 5, 5], trim);
      stroke(ctx, '#fff4d674', 1, path => { path.moveTo(-11, 15); path.lineTo(11, 15); });
    } else {
      for (const [x, y, tilt] of [[-12, 15, -.55], [12, 14, .6], [-2, 18, .2]]) {
        oval(ctx, x, y, 7, 3, trim, tilt);
      }
    }
  }
}

export function createRenderer(canvas, reduceMotion) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const art = document.createElement('canvas');
  art.width = width * 2;
  art.height = height * 2;
  const brush = art.getContext('2d');
  const flecks = [];
  const pops = [];
  let view;
  let lastLevel;
  let shake = 0;
  let clock = 0;

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    view = { w, h, x: w * BOARD.inset, y: h * BOARD.top, bw: w * (1 - BOARD.inset * 2), bh: h * (BOARD.bottom - BOARD.top) };
  }

  function position(clientX, clientY) {
    if (!view) return null;
    const rect = canvas.getBoundingClientRect();
    const x = (clientX - rect.left - view.x) * width / view.bw;
    const y = (clientY - rect.top - view.y) * height / view.bh;
    return x >= 0 && x <= width && y >= 0 && y <= height ? { x, y } : null;
  }

  function cache(state) {
    const palette = PALETTES[state.level.theme];
    brush.setTransform(2, 0, 0, 2, 0, 0);
    landscape(brush, state, palette);
    for (const spot of state.scene) {
      brush.save();
      brush.translate(spot.x, spot.y);
      brush.scale(spot.scale, spot.scale);
      if (spot.cow) drawDisguisedCow(brush, state.level, palette, spot);
      else drawProp(brush, spot.prop, palette, spot.shade);
      brush.restore();
    }
    lastLevel = state.level;
  }

  function burst(x, y, loss = false) {
    if (reduceMotion.matches) return;
    for (let i = 0; i < 14; i += 1) {
      const angle = i * tau / 14;
      const speed = 35 + Math.random() * 85;
      flecks.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 20,
        life: .38 + Math.random() * .48, size: 1.5 + Math.random() * 2,
        color: loss ? '#ffae90' : ['#f5ffb1', '#ffe389', '#c7fb8b'][i % 3],
      });
    }
  }

  function effect(event) {
    const { type, x, y, points, combo } = event;
    if (type === 'scene') {
      flecks.length = 0;
      pops.length = 0;
      shake = 0;
    }
    if (type === 'found' || type === 'miss') {
      const miss = type === 'miss';
      burst(x, y, miss);
      pops.push({ x, y, age: 0, text: miss ? '−2 SEC' : `+${points}${combo > 1 ? `  ×${combo}` : ''}`, color: miss ? '#ffc4af' : '#f5ffbc' });
      if (miss && !reduceMotion.matches) shake = .22;
    }
    if (type === 'win') for (const x of [80, 180, 280]) burst(x, 200);
  }

  function draw(state, dt) {
    if (!view) resize();
    if (lastLevel !== state.level) cache(state);
    if (state.phase !== 'paused') clock += dt;
    const { w, h, x, y, bw, bh } = view;
    ctx.fillStyle = '#214134';
    ctx.fillRect(0, 0, w, h);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(w / background.naturalWidth, h / background.naturalHeight);
      const iw = background.naturalWidth * scale;
      const ih = background.naturalHeight * scale;
      ctx.drawImage(background, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    const tint = gradient(ctx, '#102f27f2', '#102c24f8', 0, h);
    tint.addColorStop(.48, '#264635a6');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.shadowColor = '#081f17b9';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 7;
    box(ctx, x - 2, y - 2, bw + 4, bh + 4, 17, '#e9ecad');
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, 15);
    ctx.clip();
    ctx.translate(x, y);
    ctx.scale(bw / width, bh / height);
    const moving = state.phase === 'paused' ? 0 : dt;
    shake = Math.max(0, shake - moving);
    if (shake) ctx.translate(Math.sin(clock * 116) * shake * 22, 0);
    ctx.drawImage(art, 0, 0, width, height);
    if (!reduceMotion.matches) {
      for (let i = 0; i < 17; i += 1) {
        const x = (i * 57 + clock * (5 + i % 4)) % width;
        const y = 30 + i * 25 + Math.sin(clock * 1.4 + i * 8) * 8;
        oval(ctx, x, y, 1.4 + (i % 3) * .36, 1, '#fff2bcaa');
      }
    }
    for (const spot of state.scene) {
      if (state.found.has(spot.id)) {
        stroke(ctx, '#f2ffb5', 2, path => path.ellipse(spot.x, spot.y, 25, 25, 0, 0, tau));
        oval(ctx, spot.x + 18, spot.y - 18, 7, 7, '#e3f590');
        stroke(ctx, '#325130', 1.6, path => {
          path.moveTo(spot.x + 15, spot.y - 18); path.lineTo(spot.x + 17, spot.y - 16); path.lineTo(spot.x + 21, spot.y - 21);
        });
      }
      if (state.hint?.id === spot.id) {
        const size = reduceMotion.matches ? 33 : 29 + Math.sin(clock * 10) * 5;
        stroke(ctx, '#365330', 5, path => path.ellipse(spot.x, spot.y, size, size, 0, 0, tau));
        stroke(ctx, '#ffffbc', 2.5, path => path.ellipse(spot.x, spot.y, size, size, 0, 0, tau));
      }
    }
    for (let i = flecks.length - 1; i >= 0; i -= 1) {
      const spark = flecks[i];
      spark.life -= moving;
      if (spark.life <= 0) { flecks.splice(i, 1); continue; }
      spark.x += spark.vx * moving;
      spark.y += spark.vy * moving;
      spark.vy += 112 * moving;
      ctx.globalAlpha = Math.min(1, spark.life * 3);
      box(ctx, spark.x, spark.y, spark.size, spark.size * 1.6, 1, spark.color);
    }
    for (let i = pops.length - 1; i >= 0; i -= 1) {
      const pop = pops[i];
      pop.age += moving;
      if (pop.age >= .8) { pops.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, (0.8 - pop.age) * 4);
      ctx.font = '900 15px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#203b29';
      ctx.fillStyle = pop.color;
      const px = Math.max(35, Math.min(width - 35, pop.x));
      const py = pop.y - 25 - (reduceMotion.matches ? 0 : pop.age * 32);
      ctx.strokeText(pop.text, px, py);
      ctx.fillText(pop.text, px, py);
    }
    ctx.restore();
  }

  return { resize, position, effect, draw };
}
