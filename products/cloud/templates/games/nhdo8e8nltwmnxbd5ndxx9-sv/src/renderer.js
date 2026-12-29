import { PALETTE, PRODUCTS } from './config.js';

const WIDTH = 390;
const LOTS = [[-67, 26], [26, -67], [55, 53]];
const POINTS = LOTS.map(([u, v]) => iso(u, v, 0));
const TARGETS = POINTS.map(([x, y], i) => [x, y - (i === 2 ? 30 : 42)]);
const TAU = Math.PI * 2;

function iso(u, v, z = 0) {
  return [(u - v) * .86, (u + v) * .47 - z];
}

function sequence(seed) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
}

const rand = sequence(28);
const terrain = Array.from({ length: 113 }, () => {
  let u = (rand() - .5) * 372;
  let v = (rand() - .5) * 372;
  if (Math.abs(u) < 132 && Math.abs(v) < 132) u = Math.sign(u) * (132 + rand() * 30);
  return { u, v, size: 2 + rand() * 9, shade: rand(), flora: rand() > .57 };
}).sort((a, b) => a.u + a.v - b.u - b.v);
const dust = Array.from({ length: 30 }, () => [rand() * WIDTH, rand(), rand()]);

export function createRenderer(canvas, reducedMotion = false) {
  const ctx = canvas.getContext('2d');
  const image = new Image();
  image.src = './assets/bg.jpg';
  let width = 0;
  let height = 0;
  let ratio = 1;
  let h = 800;
  let cache;
  let time = 0;
  let shake = 0;
  let particles = [];
  let labels = [];

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, Math.round(bounds.width * density));
    height = Math.max(1, Math.round(bounds.height * density));
    canvas.width = width;
    canvas.height = height;
    ratio = width / WIDTH;
    h = height / ratio;
    cache = null;
  }

  function scene(phase) {
    const title = phase === 'title';
    const compression = Math.max(0, 800 - h);
    return {
      x: 195,
      y: h * (title ? .53 : .515) + 9 - compression * (title ? .29 : .06),
      scale: Math.min(1.04, h / 745),
    };
  }

  function path(points) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
  }

  function poly(points, fill, stroke) {
    path(points);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = .65;
      ctx.stroke();
    }
  }

  function line(points, stroke, weight = 1) {
    path(points);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = weight;
    ctx.stroke();
  }

  function oval(x, y, w, h, fill, stroke) {
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, 0, 0, TAU);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function rect(x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = .8;
      ctx.stroke();
    }
  }

  function gradient(x0, y0, x1, y1, stops) {
    const result = ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([offset, value]) => result.addColorStop(offset, value));
    return result;
  }

  function type(text, x, y, size, color, weight = 800, alignment = 'center') {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = alignment;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function glow(x, y, rx, ry, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    fade.addColorStop(0, color);
    fade.addColorStop(1, 'transparent');
    oval(0, 0, 1, 1, fade);
    ctx.restore();
  }

  function top(u, v, a, b, z) {
    return [iso(u, v, z), iso(u + a, v, z), iso(u + a, v + b, z), iso(u, v + b, z)];
  }

  function box(u, v, a, b, bottom, ceiling, colors) {
    const [p, q, r, s] = top(u, v, a, b, ceiling);
    const [, B, C, D] = top(u, v, a, b, bottom);
    const [roof, left, right, edge] = colors;
    poly([q, r, C, B], right, edge);
    poly([s, r, C, D], left, edge);
    poly([p, q, r, s], roof, edge);
    line([s, r, q], '#e0ffdb48', .8);
  }

  function cylinder(u, v, base, ceiling, radius, colors) {
    const [x, y] = iso(u, v, ceiling);
    const bottom = y + ceiling - base;
    const depth = radius * .45;
    ctx.beginPath();
    ctx.moveTo(x - radius, y);
    ctx.lineTo(x - radius, bottom);
    ctx.ellipse(x, bottom, radius, depth, 0, Math.PI, 0, true);
    ctx.lineTo(x + radius, y);
    ctx.closePath();
    ctx.fillStyle = gradient(x - radius, y, x + radius, y, [[0, colors.dark], [.34, colors.mid], [.47, colors.color], [.62, colors.mid], [1, colors.dark]]);
    ctx.fill();
    oval(x, y, radius, depth, colors.mid, colors.color);
    oval(x, y - 1, radius * .68, depth * .52, colors.dark);
  }

  function background() {
    ctx.fillStyle = gradient(0, 0, 0, h, [[0, '#142a22'], [.5, '#234538'], [1, '#0a1710']]);
    ctx.fillRect(0, 0, WIDTH, h);
    if (image.naturalWidth) {
      const size = Math.max(WIDTH / image.naturalWidth, h / image.naturalHeight);
      const w = image.naturalWidth * size;
      const p = image.naturalHeight * size;
      ctx.save();
      ctx.globalAlpha = .46;
      ctx.drawImage(image, (WIDTH - w) / 2, (h - p) / 2, w, p);
      ctx.restore();
    }
    ctx.fillStyle = gradient(0, 0, 0, h, [[0, '#0b1913bd'], [.34, '#14362540'], [.63, '#10261d66'], [1, '#08120cf5']]);
    ctx.fillRect(0, 0, WIDTH, h);
    glow(195, h * .48, 215, h * .38, '#83b5633b');
    ctx.strokeStyle = '#86b39d22';
    ctx.setLineDash([2, 5]);
    ctx.strokeRect(11, 11, WIDTH - 22, h - 22);
    ctx.setLineDash([]);
    for (const x of [11, WIDTH - 11]) {
      for (const y of [11, h - 11]) {
        const dx = x < WIDTH / 2 ? 12 : -12;
        const dy = y < h / 2 ? 12 : -12;
        line([[x + dx, y], [x, y], [x, y + dy]], '#bce6b778', 1);
      }
    }
  }

  function landscape(tint) {
    glow(0, 30, 207, 150, tint + '38');
    oval(0, 72, 170, 57, '#060c0a82');
    for (let i = -190; i <= 190; i += 25) {
      line([iso(-197, i), iso(i, i), iso(i, -197)], '#a4d1a120', .6);
    }
    for (const { u, v, size, shade, flora } of terrain) {
      const [x, y] = iso(u, v);
      if (Math.abs(x) > 199) continue;
      oval(x + 2, y + 1, size * 1.22, size * .49, '#0c1917a6');
      if (flora) {
        line([[x, y], [x - size * .55, y - size * 1.26]], '#436d47', .8);
        line([[x, y], [x + size * .83, y - size * .89]], '#638450', .8);
        line([[x, y], [x + size * .18, y - size * 1.71]], '#99ad61', .8);
      } else {
        poly([[x - size, y], [x - size * .4, y - size * .48], [x + size * .4, y - size * .57], [x + size, y], [x, y + size * .32]], shade > .6 ? '#45614b' : '#2a453b');
        line([[x - size * .4, y - size * .48], [x + size * .4, y - size * .57], [x + size, y]], '#71957566', .7);
      }
    }
  }

  function platform(tint) {
    box(-112, -112, 224, 224, -24, -9, ['#394d41', '#263e35', '#172d2b', '#0e1c18']);
    box(-111, -111, 222, 222, -9, 0, ['#486659', '#3e5547', '#2e4943', '#5c7d68']);
    poly(top(-103, -103, 206, 206, .3), '#324d43', '#93b39175');
    for (let n = -96; n < 97; n += 16) {
      line([iso(n, -102, .5), iso(n, 102, .5)], '#a0c7a624', .65);
      line([iso(-102, n, .5), iso(102, n, .5)], '#a0c7a624', .65);
    }

    for (const [u, v, w, d] of [[-96, -8, 191, 16], [-8, -96, 16, 191], [-98, 89, 196, 8], [89, -98, 8, 196]]) {
      poly(top(u, v, w, d, 1), '#202f2b', '#778f7880');
      if (w > d) line([iso(u, v + d / 2, 1), iso(u + w, v + d / 2, 1)], tint + '85', 1);
      else line([iso(u + w / 2, v, 1), iso(u + w / 2, v + d, 1)], tint + '85', 1);
    }
    for (let n = -97; n <= 97; n += 11) {
      line([iso(n, 108, -.5), iso(n + 3, 108, -7.5)], n % 2 ? '#77925d' : '#2a382c', 2);
      line([iso(108, n, -.5), iso(108, n + 3, -7.5)], n % 2 ? '#77925d' : '#2a382c', 2);
    }
    for (const [u, v] of [[-104,-104], [-103,103], [103,-103], [103,103], [-104,0], [0,-104], [104,0], [0,104]]) {
      box(u - 3, v - 3, 6, 6, 0, 12, ['#a0b69c', '#536854', '#405749', '#344a41']);
      const [x, y] = iso(u, v, 12);
      oval(x, y, 2.5, 1.25, tint);
    }
  }

  function scenery(tint) {
    const trim = ['#7a9686', '#456454', '#2a4a40', '#8ca497'];
    box(-96, -94, 48, 44, 0, 8, trim);
    box(-87, -86, 29, 28, 8, 49, trim);
    box(-90, -90, 36, 36, 47, 53, ['#8cae98', '#48695f', '#34544c', '#b7c4ac']);
    const [x, y] = iso(-73, -74, 53);
    line([[x, y], [x, y - 26], [x + 7, y - 29]], '#a6c9b7', 1.4);
    oval(x + 7, y - 29, 2, 2, tint);
    line([[x - 25, y + 4], [x, y + 17], [x + 23, y + 4]], tint + 'ba', 2.2);
    for (let j = 0; j < 3; j++) box(-48 + j * 8, -96, 6, 9, 0, 6 + j * 2, trim);
    for (const [u, v] of [[-100, 68], [-88, 73], [78, -98], [86, -94], [74, 10], [44, 92], [39, 80], [-55, 78]]) {
      box(u, v, 8, 9, 0, 8, ['#8a9962', '#455f48', '#3a5849', '#9bab8980']);
    }
  }

  function station(index) {
    const [u, v] = LOTS[index];
    const [x, y] = POINTS[index];
    const p = PRODUCTS[index];
    oval(x + 5, y + 9, 47, 24, '#14241dd4');
    box(u - 28, v - 27, 56, 54, 0, 8, ['#75897b', '#405b51', '#2a463f', '#87a291']);
    box(u - 24, v - 23, 48, 46, 8, 11, [p.mid, p.dark, '#2b3931', p.color + 'b5']);

    if (index === 0) {
      box(u - 20, v - 20, 39, 37, 11, 45, [p.mid, '#65523f', '#543d35', '#9e8064']);
      box(u - 23, v - 22, 44, 42, 45, 52, ['#b1895f', '#775a44', '#513c38', '#e9bf94']);
      cylinder(u - 12, v - 11, 51, 87, 9, p);
      cylinder(u + 6, v - 14, 51, 78, 7, p);
      for (let j = 0; j < 4; j++) {
        const r = u - 16 + j * 8;
        poly(top(r, v + 5, 4, 9, 52.3), '#fbbc788c');
      }
      line([iso(u - 20, v + 18, 35), iso(u + 18, v + 18, 35)], p.color, 2.3);
    } else if (index === 1) {
      const trim = ['#789276', '#406651', '#304d44', '#a6bd9f'];
      box(u - 20, v - 20, 40, 41, 11, 27, trim);
      cylinder(u - 7, v - 9, 27, 79, 16, p);
      cylinder(u + 12, v + 8, 27, 56, 11, p);
      for (const [offset, z] of [[-7, 57], [-7, 65], [12, 43]]) {
        const [cx, cy] = iso(u + offset, v + (offset < 0 ? -9 : 8), z);
        rect(cx - 6, cy - 1, 12, 3, 1.5, '#d7ffd3');
      }
      line([iso(u - 20, v + 21, 21), iso(u + 19, v + 21, 21)], p.color, 2);
    } else {
      box(u - 20, v - 20, 40, 40, 11, 36, ['#5b7f79', '#41605b', '#253d3f', '#88a9a0']);
      box(u - 16, v - 16, 32, 32, 35, 41, ['#63968e', '#456b67', '#395458', '#a2c8b5']);
      for (const [du, dv] of [[-7, -7], [7, -7], [7, 7], [-7, 7]]) {
        cylinder(u + du, v + dv, 40, 48, 5.5, p);
        const [cx, cy] = iso(u + du, v + dv, 48);
        oval(cx, cy, 2.5, 1.6, '#d8ffec');
      }
      line([iso(u - 20, v + 20, 25), iso(u + 20, v + 20, 25)], p.color, 2.2);
    }

    for (const delta of [-13, 13]) {
      const [cx, cy] = iso(u + delta, v + 28, 9);
      oval(cx, cy, 1.7, 1.1, p.color);
    }
  }

  function paintBase(game, center) {
    const phase = game.state.phase === 'title' ? 'title' : 'yard';
    const stamp = `${phase}-${game.state.level}-${image.complete && image.naturalWidth > 0}`;
    if (cache?.stamp === stamp) return;
    const layer = document.createElement('canvas');
    layer.width = width;
    layer.height = height;
    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    background();
    const tint = game.stage().tint ?? '#b9f78a';
    ctx.translate(center.x, center.y);
    ctx.scale(center.scale, center.scale);
    landscape(tint);
    platform(tint);
    scenery(tint);
    PRODUCTS.forEach((_, i) => station(i));
    ctx.restore();
    layer.getContext('2d').drawImage(canvas, 0, 0);
    cache = { stamp, layer };
  }

  function liveYard(game) {
    const active = game.state.phase !== 'title';
    const wanted = game.order();
    for (let i = 0; i < POINTS.length; i++) {
      const [x, y] = POINTS[i];
      const { color, label } = PRODUCTS[i];
      const plant = game.state.plants[i];
      const lit = active && i === wanted;
      const pulse = reducedMotion ? .7 : .65 + .35 * Math.sin(time * 5);
      glow(x, y - 30, 39, 39, color + (lit ? '40' : '17'));
      if (lit) {
        ctx.globalAlpha = .65 + pulse * .35;
        oval(x, y + 8, 45, 22, null, color);
        ctx.globalAlpha = 1;
      }
      const top = y - (i === 0 ? 91 : i === 1 ? 84 : 55);
      for (let j = 0; j < 5; j++) {
        const f = (time * (.19 + i * .07) + j / 5) % 1;
        const sx = x + (i === 0 ? -4 : 6) + f * 16 + Math.sin(f * 8 + j) * 3;
        if (!reducedMotion) oval(sx, top - f * 37, 1.4 + f * 4, 1.1 + f * 3, `rgba(194,227,199,${(1 - f) * .22})`);
      }

      if (active) {
        const tagY = y + 16;
        rect(x - 38, tagY, 76, 25, 7, lit ? '#2b452f' : '#132521', lit ? color : '#6f8879');
        oval(x - 27, tagY + 11, 2.5, 2.5, color);
        type(label, x + 3, tagY + 11, 10.5, PALETTE.text);
        const amount = plant.capacity ? 1 - plant.cooldown / plant.capacity : 1;
        rect(x - 27, tagY + 19, 54, 2, 1, '#101e18');
        if (amount > 0) rect(x - 27, tagY + 19, 54 * amount, 2, 1, color);
        if (lit) {
          const arrowY = top - 9 - pulse * 3;
          poly([[x - 5, arrowY], [x + 5, arrowY], [x, arrowY + 6]], color);
        }
      }
    }
  }

  function telemetry(game, center) {
    if (game.state.phase === 'title') {
      const position = center.y + 106 * center.scale + 21;
      rect(111, position, 168, 23, 5, '#12271ded', '#729277');
      oval(125, position + 11.5, 2.5, 2.5, PALETTE.mint);
      type(`SECTOR ${String(game.state.level + 1).padStart(2, '0')}  /  YARD ONLINE`, 202, position + 12, 8.8, PALETTE.text);
      return;
    }
    const position = center.y + 121 * center.scale + 10;
    const fraction = Math.max(0, game.state.deadline / game.stage().window);
    rect(124, position, 142, 24, 6, '#14261ee8', '#557060');
    type('ORDER WINDOW', 195, position + 8, 8.2, PALETTE.dim);
    rect(137, position + 15, 116, 3, 1.5, '#334b40');
    if (fraction > 0) rect(137, position + 15, 116 * fraction, 3, 1.5, fraction > .3 ? PALETTE.mint : '#ffb180');
  }

  function event(effect) {
    if (effect.type === 'start') {
      labels = [];
      particles = [];
      shake = 0;
      return;
    }
    const point = POINTS[effect.plant];
    if (effect.type === 'sale') {
      const [x, y] = point;
      const color = PRODUCTS[effect.plant].color;
      labels.push({ text: `+$${effect.value}${effect.combo > 1 ? `  ×${effect.combo}` : ''}`, x, y: y - 65, life: 1.1, color });
      if (!reducedMotion) {
        for (let n = 0; n < 21; n++) {
          const angle = rand() * TAU;
          const speed = 24 + rand() * 93;
          particles.push({ x, y: y - 41, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 44, life: .55 + rand() * .33, color, size: 1 + rand() * 3 });
        }
        shake = effect.combo > 3 ? 3.2 : 1.3;
      }
    } else if (effect.type === 'upgrade' || effect.type === 'expiry') {
      const upgraded = effect.type === 'upgrade';
      labels.push({ text: upgraded ? 'OUTPUT BOOSTED' : 'ORDER MISSED  −2s', x: 0, y: -82, life: 1, color: upgraded ? PALETTE.mint : '#ffc98e' });
      if (!reducedMotion) shake = upgraded ? 3 : 2;
    }
  }

  function drawEffects(dt) {
    for (const particle of particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vy += 194 * dt;
      ctx.globalAlpha = Math.min(1, particle.life * 2);
      rect(particle.x, particle.y, particle.size, particle.size, .5, particle.color);
    }
    for (const label of labels) {
      label.life -= dt;
      if (label.life <= 0) continue;
      if (!reducedMotion) label.y -= dt * 37;
      ctx.globalAlpha = Math.min(1, label.life * 2.5);
      const size = label.text.length > 14 ? 118 : 78;
      rect(label.x - size / 2, label.y - 11, size, 22, 6, '#13261cf5', label.color);
      type(label.text, label.x, label.y, 12, label.color, 900);
    }
    ctx.globalAlpha = 1;
    particles = particles.filter(p => p.life > 0);
    labels = labels.filter(p => p.life > 0);
  }

  function draw(game, dt) {
    const { phase } = game.state;
    const playing = phase === 'playing';
    if (phase === 'title' || playing) time += dt;
    if (playing) shake = Math.max(0, shake - dt * 13);
    const amount = shake * Math.sin(time * 82);
    const center = scene(phase);
    paintBase(game, center);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(cache.layer, 0, 0);
    if (Math.abs(amount) > .2) ctx.drawImage(cache.layer, amount * ratio, 0);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (!reducedMotion) {
      for (const [x, y, p] of dust) {
        const position = h * (.28 + ((y + time * (.008 + p * .012)) % 1) * .5);
        oval(x + 5 * Math.sin(p * 50 + time * .4), position, .7 + p, .6 + p * .6, '#cae3aa5e');
      }
    }
    telemetry(game, center);
    ctx.save();
    ctx.translate(center.x + amount, center.y);
    ctx.scale(center.scale, center.scale);
    liveYard(game);
    drawEffects(phase === 'paused' ? 0 : dt);
    ctx.restore();
  }

  function hit(clientX, clientY, phase) {
    const bounds = canvas.getBoundingClientRect();
    const center = scene(phase);
    const x = ((clientX - bounds.left) / bounds.width * WIDTH - center.x) / center.scale;
    const y = ((clientY - bounds.top) / bounds.height * h - center.y) / center.scale;
    let best = -1;
    let distance = Infinity;
    TARGETS.forEach(([px, py], i) => {
      const d = Math.hypot((x - px) / 45, (y - py) / (i === 2 ? 58 : 69));
      if (d < 1 && d < distance) {
        best = i;
        distance = d;
      }
    });
    return best;
  }

  return { resize, draw, hit, event, location: i => POINTS[i] ?? [0, 0] };
}
