import { FIELD, PALETTE as color } from './config.js';
import { gateWalls } from './game.js';

const { width: W, height: H, radius } = FIELD;
const tau = Math.PI * 2;

function path(ctx, points) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
}

function line(ctx, x, y, toX, toY) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.stroke();
}

function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, tau);
}

function gradient(ctx, x1, y1, x2, y2, stops) {
  const fill = ctx.createLinearGradient(x1, y1, x2, y2);
  stops.forEach(([position, shade]) => fill.addColorStop(position, shade));
  return fill;
}

function glow(ctx, x, y, radius, shade) {
  const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
  fill.addColorStop(0, shade);
  fill.addColorStop(1, 'transparent');
  ctx.fillStyle = fill;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function makeLayer(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d');
}

function orbLayer() {
  const ctx = makeLayer(240, 240);
  ctx.translate(120, 120);
  const r = 77;
  glow(ctx, 0, 12, 117, '#85dbff68');
  const shell = ctx.createRadialGradient(-30, -40, 3, 0, 0, r);
  [[0, '#faffff'], [.23, '#abedf5'], [.52, '#598eb9'], [.78, '#274c87'], [.94, '#83cce9'], [1, '#d1fbff']]
    .forEach(([offset, shade]) => shell.addColorStop(offset, shade));
  circle(ctx, 0, 0, r);
  ctx.fillStyle = shell;
  ctx.fill();
  ctx.save();
  ctx.clip();
  const vertices = Array.from({ length: 10 }, (_, i) => {
    const a = i * tau / 10 - Math.PI / 2;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
  const center = [-9, -5];
  const facets = ['#edffff32', '#a0fff64f', '#316eab66', '#784bad62', '#ffb6d98c',
    '#67ddf580', '#2549717f', '#e8fcff42', '#b4ffe589', '#fafaff73'];
  vertices.forEach((point, i) => {
    path(ctx, [point, vertices[(i + 1) % vertices.length], center]);
    ctx.fillStyle = facets[i];
    ctx.fill();
    ctx.strokeStyle = '#e3ffff50';
    ctx.lineWidth = 1;
    ctx.stroke();
  });
  path(ctx, [[0, -76], [34, -17], [15, 39], [-33, 24], [-49, -20]]);
  ctx.fillStyle = gradient(ctx, -42, -66, 30, 48, [[0, '#fff9'], [.55, '#aceeff2a'], [1, '#3d5b9a85']]);
  ctx.fill();
  ctx.strokeStyle = '#efffff72';
  ctx.stroke();
  glow(ctx, -36, -39, 39, '#ffffffa5');
  glow(ctx, 32, 46, 39, '#fed3f99f');
  ctx.restore();
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = gradient(ctx, -50, -70, 35, 72, [[0, '#fff'], [.45, '#a7f8ff83'], [.8, '#cfefff'], [1, '#ffdadb']]);
  circle(ctx, 0, 0, r - 1);
  ctx.stroke();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, r - 7, 3.66, 4.42);
  ctx.stroke();
  return ctx.canvas;
}

function drawWall(ctx, points, side, y, moving) {
  const end = y + FIELD.gateHeight;
  const edge = points[1][0];
  const outside = points[0][0];
  ctx.save();
  ctx.shadowColor = '#040e26ad';
  ctx.shadowBlur = 11;
  ctx.shadowOffsetY = 4;
  path(ctx, points);
  ctx.fillStyle = gradient(ctx, edge, y, edge, end, [[0, '#eca9b9'], [.18, '#86476b'], [.58, color.wallDark], [.63, '#af627f'], [1, '#522e59']]);
  ctx.fill();
  ctx.restore();

  ctx.save();
  path(ctx, points);
  ctx.clip();
  ctx.fillStyle = gradient(ctx, outside, y, edge, y, [[0, '#172b4bab'], [.76, '#261f4d30'], [1, '#ffabac59']]);
  ctx.fillRect(Math.min(outside, edge) - 11, y, Math.abs(edge - outside) + 22, FIELD.gateHeight);
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#ffeff771';
  line(ctx, outside, y + 2, edge, y + 2);
  ctx.strokeStyle = '#ffafc444';
  line(ctx, outside, y + 18, edge, y + 18);
  ctx.strokeStyle = moving ? '#ffdfbebd' : '#ffbbd56c';
  for (let offset = 20; offset < Math.abs(edge - outside); offset += 17) {
    const x = edge - side * offset;
    line(ctx, x - side * 4, y + 15, x + side * 3, y + 8);
  }
  ctx.restore();
  ctx.strokeStyle = color.wallLight;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  points.slice(1, -1).forEach(([x, py], index) => index ? ctx.lineTo(x, py) : ctx.moveTo(x, py));
  ctx.stroke();
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = makeLayer(W * 2, H * 2);
  const orb = orbLayer();
  const image = new Image();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const effects = [];
  const trail = [];
  let clock = 0;
  let shake = 0;
  let flash = 0;
  let lastTrail = -1;

  function paintBackdrop() {
    backdrop.setTransform(2, 0, 0, 2, 0, 0);
    backdrop.fillStyle = gradient(backdrop, 0, 0, 0, H, [[0, color.sky], [.51, '#53728d'], [1, color.violet]]);
    backdrop.fillRect(0, 0, W, H);
    if (image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      backdrop.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
    }
    backdrop.fillStyle = gradient(backdrop, 0, 0, 0, H, [[0, '#09172cf2'], [.28, '#1d3455c4'], [.54, '#3857797d'], [.74, '#263251bb'], [1, '#11192fed']]);
    backdrop.fillRect(0, 0, W, H);
    const vignette = backdrop.createRadialGradient(W / 2, H * .53, 65, W / 2, H * .53, 340);
    vignette.addColorStop(0, 'transparent');
    vignette.addColorStop(1, '#080f21c7');
    backdrop.fillStyle = vignette;
    backdrop.fillRect(0, 0, W, H);
    glow(backdrop, 198, 313, 144, '#77dbf638');
    glow(backdrop, 44, 418, 139, '#e4abc92a');
    backdrop.lineWidth = 1;
    backdrop.strokeStyle = '#e6f6ff28';
    line(backdrop, 14, 56, 14, H - 52);
    line(backdrop, W - 14, 56, W - 14, H - 52);
  }

  image.onload = paintBackdrop;
  image.src = './assets/bg.jpg';
  paintBackdrop();

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
  }

  function burst(event) {
    const broken = event.type === 'break';
    const finish = event.type === 'finish';
    const count = reduced ? 6 : broken ? 50 : finish ? 34 : 14;
    if (broken) {
      flash = reduced ? .18 : .65;
      shake = reduced ? 0 : 9;
    }
    for (let i = 0; i < count; i += 1) {
      const a = Math.random() * tau;
      const speed = (broken ? 55 : 29) + Math.random() * (broken ? 245 : 126);
      const life = .35 + Math.random() * (broken ? .84 : .49);
      effects.push({
        x: event.x, y: event.y, dx: Math.cos(a) * speed, dy: Math.sin(a) * speed,
        a, spin: (Math.random() - .5) * 15, age: 0, life,
        size: 1.3 + Math.random() * (broken ? 8 : 4),
        shade: [color.ice, color.pearl, color.pink, color.gold][i % 4],
      });
    }
    if (event.type === 'clear') {
      effects.push({
        x: Math.max(64, Math.min(W - 64, event.x)), y: event.y - 22,
        age: 0, life: .83, label: event.combo > 1 ? `+${event.points}  ·  ×${event.combo}` : `+${event.points}`,
        shade: event.combo > 1 ? color.gold : color.pearl,
      });
    }
  }

  function drawEffects(dt) {
    for (let i = effects.length - 1; i >= 0; i -= 1) {
      const effect = effects[i];
      effect.age += dt;
      const life = 1 - effect.age / effect.life;
      if (life <= 0) {
        effects.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.min(1, life * 2.8);
      ctx.fillStyle = effect.shade;
      if (effect.label) {
        ctx.font = '800 15px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.shadowColor = '#122944';
        ctx.shadowBlur = 8;
        ctx.fillText(effect.label, effect.x, effect.y - effect.age * 45);
        ctx.shadowBlur = 0;
      } else {
        effect.x += effect.dx * dt;
        effect.y += effect.dy * dt;
        effect.dy += 110 * dt;
        effect.a += effect.spin * dt;
        ctx.save();
        ctx.translate(effect.x, effect.y);
        ctx.rotate(effect.a);
        const s = effect.size;
        path(ctx, [[s, 0], [-s * .68, s * .36], [-s * .37, -s * .65]]);
        ctx.fill();
        ctx.strokeStyle = '#eeffffab';
        ctx.lineWidth = .55;
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  function atmosphere() {
    for (let i = 0; i < 42; i += 1) {
      const x = (i * 83.97) % W + Math.sin(clock + i) * 2;
      const y = (H * 2 + i * 69.4 - clock * (8 + i % 4 * 4)) % H;
      ctx.globalAlpha = .18 + .42 * ((Math.sin(i * 2 + clock * 1.4) + 1) / 2);
      ctx.fillStyle = i % 5 ? color.ice : color.gold;
      circle(ctx, x, y, i % 9 === 0 ? 1.9 : .75);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function titleOrb() {
    const t = reduced ? 0 : clock;
    const y = 310 + Math.sin(t * 1.65) * 6;
    glow(ctx, W / 2, y, 100, '#b9faff60');
    ctx.save();
    ctx.translate(W / 2, y);
    ctx.rotate(-.25);
    for (let i = 0; i < 3; i += 1) {
      ctx.lineWidth = .8;
      ctx.strokeStyle = ['#e0ffffa0', '#bcd5ff68', '#f8c9df50'][i];
      ctx.beginPath();
      ctx.ellipse(0, 0, 79 + i * 7, 25 + i * 6, i * .34, t * .45 + i, t * .45 + i + 5.2);
      ctx.stroke();
    }
    ctx.restore();
    drawOrb(W / 2, y, 54, Math.sin(t * .72) * .19);
    for (let i = 0; i < 9; i += 1) {
      const a = i * 2.4 + t * .38;
      const x = W / 2 + Math.cos(a) * (68 + i % 3 * 14);
      const py = y + Math.sin(a) * (25 + i % 3 * 13) - (x - W / 2) * .23;
      const s = 2 + i % 3;
      path(ctx, [[x, py - s * 1.5], [x + s, py], [x, py + s], [x - s * .75, py]]);
      ctx.fillStyle = i % 3 ? '#d5faffbb' : '#ffe0ebc7';
      ctx.fill();
    }
  }

  function drawOrb(x, y, size, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const extent = size * 120 / 77;
    ctx.drawImage(orb, -extent, -extent, extent * 2, extent * 2);
    ctx.restore();
  }

  function playfield(game) {
    ctx.strokeStyle = '#e0f4fe46';
    ctx.lineWidth = .7;
    for (let j = 0; j < 11; j += 1) {
      const y = (j * 60 + game.distance) % H;
      line(ctx, 15, y, 22, y);
      line(ctx, W - 22, y, W - 15, y);
    }
    for (const gate of game.gates) {
      gateWalls(gate).forEach((points, i) => drawWall(ctx, points, i ? -1 : 1, gate.y, gate.swing > 0));
      ctx.strokeStyle = '#d5fbff55';
      const y = gate.y + FIELD.gateHeight / 2;
      line(ctx, gate.center - 3, y, gate.center + 3, y);
      line(ctx, gate.center, y - 3, gate.center, y + 3);
    }
    if (game.phase === 'gameover') return;
    if (game.phase === 'playing' && !reduced && game.time !== lastTrail) {
      trail.unshift({ x: game.x, time: game.time });
      if (trail.length > 18) trail.pop();
      lastTrail = game.time;
    }
    trail.forEach((point, i) => {
      const fraction = Math.max(0, 1 - (game.time - point.time) * 3.1) * (1 - i / 19);
      if (fraction <= 0) return;
      ctx.globalAlpha = fraction * .31;
      ctx.fillStyle = color.ice;
      circle(ctx, point.x, game.z + 7 + (game.time - point.time) * 174, 1.5 + fraction * 5.5);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    drawOrb(game.x, game.z, radius, (game.target - game.x) * .012);
  }

  function draw(game, dt) {
    if (game.phase !== 'paused' && !reduced) clock = (clock + dt) % 3000;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(backdrop.canvas, 0, 0, W, H);
    ctx.save();
    if (shake > .12) {
      ctx.translate(Math.sin(clock * 100) * shake, Math.cos(clock * 121) * shake * .72);
      shake *= Math.exp(-12 * dt);
    }
    atmosphere();
    if (game.phase === 'title') titleOrb();
    else playfield(game);
    drawEffects(game.phase === 'paused' ? 0 : dt);
    ctx.restore();
    if (flash > .01) {
      ctx.globalAlpha = flash;
      ctx.fillStyle = '#ffd5dd';
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      flash *= Math.exp(-12 * dt);
    }
  }

  return {
    resize, draw, burst,
    reset() {
      effects.length = trail.length = 0;
      lastTrail = -1;
      shake = flash = 0;
    },
  };
}
