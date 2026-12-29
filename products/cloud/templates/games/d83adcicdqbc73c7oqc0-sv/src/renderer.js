import { PALETTES, RULES, pickupHeight, pulseState, shape } from './config.js';

const W = RULES.width;
const TRACK = 94;
const TAU = Math.PI * 2;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = new Image();
  background.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const sparks = [];
  const labels = [];
  const trail = [];
  const motes = Array.from({ length: 42 }, (_, i) => ({
    x: (i * 117.43) % W, y: (i * 0.618034) % 1, r: 0.55 + (i % 4) * 0.28, speed: 4 + i % 7,
  }));
  let h = 712;
  let clock = 0;
  let shake = 0;
  let flash = 0;
  let lastTrail = 0;

  function resize() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const density = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    h = W * height / width;
  }

  function gradient(x, y, bottom, topColor, bottomColor) {
    const fill = ctx.createLinearGradient(x, y, x, bottom);
    fill.addColorStop(0, topColor);
    fill.addColorStop(1, bottomColor);
    return fill;
  }

  function line(x, y, x2, y2, color, width = 1) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function polygon(points, fill, stroke, width = 1) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }

  function aura(x, y, radius, color, alpha = '48') {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, color + alpha);
    glow.addColorStop(1, color + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  function backdrop(camera, floor, palette, title, beat) {
    ctx.fillStyle = gradient(0, 0, h, '#080919', palette.sky);
    ctx.fillRect(0, 0, W, h);
    if (background.naturalWidth) {
      const cover = Math.max(W / background.naturalWidth, h / background.naturalHeight);
      const width = background.naturalWidth * cover;
      const height = background.naturalHeight * cover;
      ctx.drawImage(background, (W - width) / 2, (h - height) / 2, width, height);
      ctx.fillStyle = title ? '#06091c32' : '#07091f73';
      ctx.fillRect(0, 0, W, h);
    }
    aura(W * 0.5, floor - 65, 245, palette.light, title ? '28' : '1e');
    ctx.fillStyle = gradient(0, floor, h, palette.sky + '15', '#050612');
    ctx.fillRect(0, floor, W, h - floor);
    for (const mote of motes) {
      const x = ((mote.x + W - (camera * 0.12 + clock * mote.speed) % W) % W);
      const y = 48 + mote.y * (floor + 32);
      ctx.globalAlpha = (0.22 + 0.12 * Math.sin(clock * 1.6 + mote.x)) * (0.9 + beat * 0.35);
      ctx.fillStyle = palette.light;
      ctx.fillRect(x, y, mote.r, mote.r);
    }
    ctx.globalAlpha = 1;
    for (let i = 0; i < 14; i++) {
      const x = i * 37 - (camera * 0.22) % 37;
      const height = 6 + ((i * 17 + 19) % 42) * (0.35 + beat * 0.1);
      ctx.fillStyle = palette.light + '1b';
      ctx.fillRect(x, floor - height - 22, 4, height);
    }
  }

  function track(floor, camera, level, palette, beat) {
    const pitWidth = shape('p').width;
    const pits = level?.objects.filter((object) => object.kind === 'p' &&
      Math.abs(object.x - camera - W / 2) < W / 2 + pitWidth) ?? [];
    const texture = gradient(0, floor, floor + 120, palette.floor, '#07091a');
    const start = Math.floor(camera / 30) * 30;
    let edge = 0;

    function segment(left, right) {
      if (right <= left) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, floor, right - left, 120);
      ctx.clip();
      ctx.fillStyle = texture;
      ctx.fillRect(left, floor, right - left, 120);
      for (let col = start; col < camera + W; col += 30) {
        const x = col - camera;
        line(x, floor, x + 35, floor + 105, palette.light + '20');
      }
      for (const y of [13, 29, 51, 80]) line(left, floor + y, right, floor + y, palette.light + '21');
      ctx.fillStyle = gradient(0, floor, floor + 13, palette.light + '65', palette.light + '00');
      ctx.fillRect(left, floor, right - left, 13);
      const space = level?.spacing ?? 122;
      for (let mark = Math.floor(camera / space); mark * space < camera + W; mark++) {
        const x = mark * space - camera;
        const downbeat = ((mark % 4) + 4) % 4 === 0;
        ctx.fillStyle = palette.light + (downbeat ? 'bb' : '65');
        ctx.fillRect(x - 0.5, floor + 3, 1, downbeat ? 19 : 11);
        if (downbeat) ctx.fillRect(x - 4, floor + 24, 8, 2);
      }
      ctx.restore();
      line(left, floor, right, floor, palette.light + (beat > 0.65 ? 'ff' : 'bb'), 1.5);
      line(left, floor - 3, right, floor - 3, palette.light + '2a');
    }

    for (const pit of pits) {
      const x = pit.x - camera;
      const left = x - pitWidth / 2;
      const right = x + pitWidth / 2;
      segment(edge, left);
      polygon([[left, floor], [right, floor], [right - 11, floor + 85], [left + 11, floor + 85]],
        gradient(0, floor, floor + 85, '#080717', '#180e28'));
      line(left, floor, left + 11, floor + 85, palette.danger + 'b5');
      line(right, floor, right - 11, floor + 85, palette.danger + 'b5');
      for (let i = -2; i <= 2; i++) line(x + i * 12, floor + 82, x + i * 12 + 11, floor + 69, palette.danger + '46', 2);
      edge = right;
    }
    segment(edge, W);
  }

  function cube(x, y, size, angle, triangle, palette, hero = false) {
    const r = size / 2;
    const depth = r * 0.18;
    const body = triangle ? [[0, -r], [r, r * 0.75], [-r, r * 0.75]]
      : [[-r, -r], [r, -r], [r, r], [-r, r]];
    aura(x, y, size * (hero ? 1.45 : 1.5), palette.player, hero ? '63' : '57');
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.translate(depth, depth);
    polygon(body, '#573c69', palette.player + '89', hero ? 2 : 1);
    ctx.translate(-depth, -depth);
    polygon(body, gradient(0, -r, r, '#fff9db', palette.player), '#fff5d8', hero ? 2 : 1.3);
    const bevel = body.map(([px, py]) => [px * 0.82, py * 0.82]);
    polygon(bevel, gradient(0, -r, r, palette.player, '#bf625e'), '#fff6d8af', hero ? 1.2 : 0.8);
    if (triangle) {
      polygon([[0, -r * 0.58], [r * 0.57, r * 0.53], [-r * 0.57, r * 0.53]], '#522f54');
      polygon([[0, -r * 0.12], [r * 0.22, r * 0.32], [-r * 0.22, r * 0.32]], '#fff3c2');
    } else {
      const inset = r * 0.58;
      ctx.fillStyle = gradient(0, -inset, inset, '#5b3757', '#312542');
      ctx.fillRect(-inset, -inset, inset * 2, inset * 2);
      line(-inset, inset, inset, inset, '#ffeeb57d');
      const diamond = r * 0.3;
      polygon([[0, -diamond], [diamond, 0], [0, diamond], [-diamond, 0]], palette.player, '#fff3cc');
      ctx.fillStyle = '#fff9de';
      ctx.fillRect(-r * 0.87, -r * 0.87, r * 0.43, Math.max(1, r * 0.055));
      ctx.fillRect(r * 0.72, r * 0.64, r * 0.13, r * 0.2);
    }
    ctx.restore();
  }

  function spike(x, floor, width, height, palette) {
    const tip = [x, floor - height];
    const left = [x - width / 2, floor];
    const right = [x + width / 2, floor];
    polygon([left, tip, right], gradient(0, floor - height, floor, palette.danger, '#4a2350'), palette.danger, 1.2);
    polygon([left, tip, [x - width * 0.13, floor]], '#ffd1dc58');
    line(tip[0], tip[1] + 1, x + width * 0.24, floor - 2, '#ffe8f290');
  }

  function block(x, y, width, height, palette) {
    const left = x - width / 2;
    ctx.fillStyle = gradient(0, y - height, y, palette.light + '95', palette.floor);
    ctx.fillRect(left, y - height, width, height);
    ctx.strokeStyle = palette.light;
    ctx.lineWidth = 1.15;
    ctx.strokeRect(left + 0.5, y - height + 0.5, width - 1, height - 1);
    ctx.fillStyle = '#090d29a6';
    ctx.fillRect(left + 5, y - height + 7, width - 10, height - 12);
    line(left + 2, y - height + 2, left + width - 2, y - height + 2, '#ffffffc0');
    for (let i = -1; i <= 1; i++) line(x + i * 8 - 3, y - height / 2 + 3, x + i * 8 + 2, y - height / 2 - 3, palette.light + 'a0', 2);
  }

  function gem(x, y, color) {
    aura(x, y, 26, color, '55');
    polygon([[x, y - 10], [x + 8, y], [x, y + 10], [x - 8, y]], color, '#ffffffdc');
    polygon([[x, y - 8], [x, y + 8], [x - 5, y]], '#ffffff79');
  }

  function gate(x, y, color, finish) {
    const radius = finish ? 47 : 37;
    aura(x, y, radius * 2, color, '65');
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(0.57, 1);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.fillStyle = gradient(0, -radius, radius, '#ffffff20', color + '45');
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, radius - 8, clock * 2, clock * 2 + 4.9);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffffe2';
    ctx.stroke();
    ctx.restore();
    if (finish) {
      for (const offset of [-4, 5]) {
        line(x + offset - 5, y - 7, x + offset + 2, y, '#ffffff', 2);
        line(x + offset + 2, y, x + offset - 5, y + 7, '#ffffff', 2);
      }
    } else {
      polygon([[x, y - 8], [x + 7, y + 6], [x - 7, y + 6]], color, '#ffffff');
    }
  }

  function hazard(object, x, y, run, level, palette) {
    const { width, height } = shape(object.kind);
    const state = pulseState(object, run.x, level.spacing);
    const left = x - width / 2;
    const right = x + width / 2;
    if (object.kind === 'x') {
      aura(x, y - 164, 60, palette.danger);
      polygon([[x - 39, y - 182], [x + 39, y - 182], [x + 24, y - 151], [x - 24, y - 151]],
        gradient(0, y - 183, y - 150, '#542b5f', '#211632'), palette.danger, 1.2);
      gem(x, y - 169, palette.danger);
      line(x, y - 150, x, y - 14, palette.danger + (state === 'active' ? 'ad' : '40'));
    }
    line(left, y - 1, right, y - 1, palette.danger, 2);
    if (state === 'active') {
      aura(x, y - 8, width * 0.8, palette.danger, '77');
      ctx.fillStyle = gradient(0, y - height, y, palette.danger + '60', palette.danger + 'db');
      ctx.fillRect(left, y - height, width, height);
      line(left, y - height, right, y - height, '#ffe3ed', 2);
    } else if (state === 'warning') {
      ctx.setLineDash([4, 5]);
      line(left, y - height, right, y - height, palette.danger);
      ctx.setLineDash([]);
      for (let i = left + 4; i < right - 3; i += 9) line(i, y - 3, i + 5, y - 10, palette.danger, 1.5);
      if (object.kind === 'x') {
        ctx.fillStyle = '#ffd7e5';
        ctx.font = '700 9px system-ui';
        ctx.textAlign = 'center';
        ctx.fillText('TARGET', x, y - height - 8);
      }
    }
  }

  function item(object, camera, floor, game, palette) {
    const x = object.x - camera;
    if (x < -85 || x > W + 85 || game.run.items.has(object)) return;
    const { width, height } = shape(object.kind);
    switch (object.kind) {
      case 's':
        spike(x, floor, width, height, palette);
        break;
      case 'd':
        spike(x - width / 4, floor, width / 2, height, palette);
        spike(x + width / 4, floor, width / 2, height, palette);
        break;
      case 'b':
      case 'h':
        block(x, floor, width, height, palette);
        break;
      case 'j':
        aura(x, floor, 39, palette.player);
        polygon([[x - 21, floor], [x - 15, floor - 8], [x + 15, floor - 8], [x + 21, floor]], palette.player, '#fff1d6');
        polygon([[x - 7, floor - 12], [x, floor - 19], [x + 7, floor - 12]], palette.player + '93');
        break;
      case 'g':
        gem(x, floor - pickupHeight.g + Math.sin(clock * 4 + x) * 2, palette.player);
        break;
      case 'o': {
        const cy = floor - pickupHeight.o;
        aura(x, cy, 25, palette.light);
        ctx.beginPath();
        ctx.arc(x, cy, 12 + 1.5 * Math.sin(clock * 6), 0, TAU);
        ctx.lineWidth = 2;
        ctx.strokeStyle = palette.light;
        ctx.stroke();
        gem(x, cy, palette.light);
        break;
      }
      case 'q': {
        const cy = floor - pickupHeight.q;
        aura(x, cy, 31, '#7af7ff');
        polygon([[x - 9, cy - 5], [x, cy - 10], [x + 9, cy - 5], [x + 7, cy + 5],
          [x, cy + 11], [x - 7, cy + 5]], '#287898', '#96ffff');
        line(x, cy - 5, x, cy + 5, '#e2ffff', 2);
        line(x - 4, cy, x + 4, cy, '#e2ffff', 2);
        break;
      }
      case 't':
        gate(x, floor - 39, palette.light, false);
        break;
      case 'l':
      case 'x':
        hazard(object, x, floor, game.run, game.level, palette);
        break;
    }
  }

  function effect(event, palette) {
    if (event.type === 'start') {
      sparks.length = 0;
      labels.length = 0;
      trail.length = 0;
      lastTrail = 0;
      shake = 0;
      flash = 0;
      return;
    }
    if (event.type === 'beat') return;
    const big = ['crash', 'finish', 'form', 'shieldHit'].includes(event.type);
    const color = event.type === 'crash' ? palette.danger : event.type === 'gem' ? palette.player : palette.light;
    const count = reduced.matches ? 3 : big ? 32 : event.type === 'land' ? 5 : 13;
    if (big && !reduced.matches) {
      shake = event.type === 'crash' ? 9 : 4;
      flash = 0.32;
    }
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 32 + Math.random() * (big ? 158 : 76);
      const life = 0.21 + Math.random() * 0.4;
      sparks.push({ x: event.x, y: event.y + 12, vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed, life, age: 0, size: 1 + Math.random() * 3, color });
    }
    if (event.type === 'gem') labels.push({ x: event.x, y: event.y + 19, color,
      text: '+' + event.points + (event.combo > 1 ? '  ×' + event.combo : ''), age: 0 });
    if (event.type === 'shieldHit') labels.push({ x: event.x, y: event.y + 48, color, text: 'SHIELD BREAK', age: 0 });
  }

  function particles(camera, floor, dt) {
    for (let i = sparks.length - 1; i >= 0; i--) {
      const spark = sparks[i];
      spark.age += dt;
      if (spark.age >= spark.life) {
        sparks.splice(i, 1);
        continue;
      }
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy -= 102 * dt;
      ctx.globalAlpha = 1 - spark.age / spark.life;
      ctx.fillStyle = spark.color;
      ctx.fillRect(spark.x - camera, floor - spark.y, spark.size, spark.size);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.age += dt;
      if (label.age > 0.86) {
        labels.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.min(1, (0.86 - label.age) * 3);
      ctx.font = '800 15px system-ui';
      ctx.textAlign = 'center';
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x - camera, floor - label.y - label.age * 38);
    }
    ctx.globalAlpha = 1;
  }

  function showcase(palette, floor, camera, beat) {
    const y = h * 0.466;
    aura(W / 2, y, 140, palette.light, '38');
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(W / 2, y + 4, 74 + i * 19, 48 + i * 11, -0.22, 0, TAU);
      ctx.lineWidth = 1;
      ctx.strokeStyle = palette.light + ['70', '39', '20'][i];
      ctx.stroke();
    }
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4 + clock * (i % 2 ? 0.37 : -0.37);
      const x = W / 2 + Math.cos(a) * (80 + 3 * i);
      const py = y + Math.sin(a) * (42 + 3 * i);
      ctx.fillStyle = (i % 3 === 0 ? palette.player : palette.light) + 'ac';
      ctx.fillRect(x, py, i % 3 + 1.5, i % 3 + 1.5);
    }
    cube(W / 2, y + Math.sin(clock * 2.5) * 5, 79 + beat * 2, -0.23 + Math.sin(clock * 1.45) * 0.09,
      false, palette, true);
    track(floor, camera, null, palette, beat);
    spike(72 - camera % 17, floor, 32, 22, palette);
    spike(102 - camera % 17, floor, 32, 28, palette);
    block(318 - camera % 17, floor, 39, 23, palette);
    gem(310 - camera % 17, floor - 49 + Math.sin(clock * 3) * 3, palette.player);
  }

  function draw(game, dt) {
    const title = game.phase === 'title';
    const playing = game.phase === 'playing';
    const palette = PALETTES[game.level.palette];
    clock += reduced.matches ? 0 : dt;
    const floor = h * (title ? 0.599 : 0.72);
    const run = game.run;
    const camera = title ? clock * 19 : run.x - TRACK;
    const beat = title ? (1 - (clock * 1.55) % 1) ** 4 : (1 - (run.x / game.level.spacing) % 1) ** 4;
    const scale = canvas.width / W;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    backdrop(camera, floor, palette, title, beat);
    if (title) {
      showcase(palette, floor, camera, beat);
      return;
    }
    ctx.save();
    if (shake > 0.1) ctx.translate(Math.sin(clock * 144) * shake, Math.cos(clock * 121) * shake * 0.5);
    track(floor, camera, game.level, palette, beat);
    for (let i = run.first; i < game.level.objects.length; i++) {
      const object = game.level.objects[i];
      if (object.x > camera + W + 90) break;
      item(object, camera, floor, game, palette);
    }
    if (game.level.finish - camera < W + 75) gate(game.level.finish - camera, floor - 52, palette.light, true);

    if (playing && !reduced.matches && run.elapsed - lastTrail > 0.025) {
      trail.push({ x: run.x, y: run.y, angle: run.angle });
      if (trail.length > 9) trail.shift();
      lastTrail = run.elapsed;
    }
    if (game.phase !== 'gameover') {
      trail.forEach((dot, i) => {
        const size = 5 + i;
        ctx.save();
        ctx.translate(dot.x - camera, floor - dot.y - 13);
        ctx.rotate(dot.angle);
        ctx.globalAlpha = (i + 1) / 31;
        ctx.fillStyle = palette.player;
        ctx.fillRect(-size / 2, -size / 2, size, size);
        ctx.restore();
      });
      if (run.shield) {
        aura(TRACK, floor - run.y - 13, 37, '#7af7ff', '77');
        ctx.beginPath();
        ctx.arc(TRACK, floor - run.y - 13, 21 + Math.sin(clock * 5), 0, TAU);
        ctx.strokeStyle = '#abffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.globalAlpha = run.invulnerable > 0 && !reduced.matches && Math.sin(clock * 38) < 0 ? 0.45 : 1;
      cube(TRACK, floor - run.y - 13, RULES.playerSize, run.angle, run.triangle, palette);
      ctx.globalAlpha = 1;
    }

    particles(camera, floor, game.phase === 'paused' ? 0 : dt);
    ctx.restore();
    if (game.phase !== 'paused') {
      shake = Math.max(0, shake - dt * 35);
      flash = Math.max(0, flash - dt * 1.1);
    }
    if (flash) {
      ctx.globalAlpha = flash * 0.3;
      ctx.fillStyle = palette.light;
      ctx.fillRect(0, 0, W, h);
      ctx.globalAlpha = 1;
    }
  }

  return { resize, draw, effect };
}
