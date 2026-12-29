import { FIELD } from './config.js';

const { width: W, height: H, launchX: X, launchY: Y } = FIELD;
const SPECTRUM = ['#ef759b', '#fcac78', '#f8d875', '#7edec0', '#62cdec', '#8772f0'];
const mix = (x, y, amount) => x + (y - x) * amount;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const photo = new Image();
  photo.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const labels = [];
  const trail = [];
  const rings = [];
  const stars = Array.from({ length: 34 }, (_, i) => ({
    x: 16 + (i * 83.47) % 358, y: 56 + (i * 53.17) % 602, size: .6 + (i % 5) * .27,
  }));
  let shake = 0;

  function line(x1, y1, x2, y2, color, width = 1) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function poly(points, fill, stroke) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.lineWidth = .8;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  function ellipse(x, y, rx, ry, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function gradient(x0, y0, x1, y1, stops) {
    const fill = ctx.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((color, i) => fill.addColorStop(i / (stops.length - 1), color));
    return fill;
  }

  function glow(x, y, radius, color) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
    fill.addColorStop(0, color);
    fill.addColorStop(1, '#00000000');
    ellipse(x, y, radius, radius, fill);
  }

  function sparkle(x, y, r, color) {
    poly([[x - r, y], [x - 1, y - 1], [x, y - r], [x + 1, y - 1],
      [x + r, y], [x + 1, y + 1], [x, y + r], [x - 1, y + 1]], color);
  }

  function background(skin, time, title) {
    const dark = Boolean(skin.animation);
    ctx.fillStyle = gradient(0, 0, 240, H, dark ? skin.backdrop : ['#f7f1e7', '#dce7ee', '#e4ddf2']);
    ctx.fillRect(0, 0, W, H);
    if (photo.complete && photo.naturalWidth) {
      const scale = Math.max(W / photo.naturalWidth, H / photo.naturalHeight);
      const w = scale * photo.naturalWidth;
      const h = scale * photo.naturalHeight;
      ctx.globalAlpha = dark ? .12 : .78;
      ctx.drawImage(photo, (W - w) / 2, (H - h) / 2, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = gradient(0, 0, 0, H, dark
      ? ['#07091a42', '#00000000', '#08091c75']
      : ['#fff8edb0', '#f6f4ff0d', '#e3dff3c9']);
    ctx.fillRect(0, 0, W, H);
    glow(W / 2, title ? 334 : 356, title ? 238 : 295, skin.colors[1] + (dark ? '36' : '2c'));
    if (dark) animateTheme(skin, time);
    ctx.save();
    ctx.globalAlpha = title ? .5 : .33;
    for (const star of stars) {
      const intensity = .5 + Math.sin(time * 1.5 + star.x) * .22;
      ctx.globalAlpha = intensity * (dark ? .7 : .46);
      sparkle(star.x, star.y, star.size, dark ? '#ffffff' : skin.colors[0]);
    }
    ctx.restore();
  }

  function animateTheme(skin, time) {
    const [a, b, c] = skin.colors;
    const animation = skin.animation;
    ctx.save();
    if (animation === 'embers') {
      stars.forEach(({ x, y, size }, index) => {
        const lift = ((y - time * (17 + index % 7) + H * 100) % H + H) % H;
        glow(x + Math.sin(time + y) * 14, lift, size * 6, a + '7a');
        ellipse(x + Math.sin(time + y) * 14, lift, size, size, c);
      });
    } else if (animation === 'orbit') {
      ctx.translate(W / 2, H * .48);
      ctx.rotate(time * .15);
      for (let i = 0; i < 8; i++) {
        ctx.rotate(.38);
        ctx.strokeStyle = (i % 2 ? a : b) + '36';
        ctx.beginPath();
        ctx.ellipse(0, 0, 185 + 13 * i, 41 + i * 9, 0, 0, Math.PI * 2);
        ctx.stroke();
        sparkle(181 + i * 13, Math.sin(time + i) * 7, 3, c);
      }
    } else if (animation === 'sunburst') {
      const cy = H * .47;
      glow(W / 2, cy, 245, a + '7a');
      for (let i = 0; i < 24; i++) {
        const angle = i * Math.PI / 12 + time * .10;
        const xy = (radius, offset = 0) => [W / 2 + Math.cos(angle + offset) * radius, cy + Math.sin(angle + offset) * radius];
        poly([xy(44), xy(490, -.055), xy(490, .055)], i % 2 ? c + '16' : b + '29');
      }
    } else {
      const ribbons = animation === 'ribbons';
      const spectral = animation === 'spectrum';
      for (let i = 0; i < (ribbons ? 8 : 12); i++) {
        ctx.beginPath();
        for (let x = -10; x <= W + 12; x += 10) {
          const y = (ribbons ? 135 : 204) + i * (spectral ? 24 : 32) +
            Math.sin(x / (ribbons ? 92 : 64) + time * (spectral ? 1.1 : .65) + i * .36) * (ribbons ? 67 : 29);
          if (x === -10) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = (spectral ? SPECTRUM[i % 6] : [a, b, c][i % 3]) + (ribbons ? '31' : '4f');
        ctx.lineWidth = ribbons ? 15 : 1.4;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function reticle(x, y, r, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const angle = i * Math.PI / 2;
      ctx.moveTo(x + Math.cos(angle) * (r + 4), y + Math.sin(angle) * (r + 4));
      ctx.lineTo(x + Math.cos(angle) * (r + 9), y + Math.sin(angle) * (r + 9));
    }
    ctx.stroke();
  }

  function hero(skin, time) {
    const [a, b, c] = skin.colors;
    const y = 335 + Math.sin(time * 1.95) * 8;
    const x = W / 2;
    const dark = Boolean(skin.animation);
    const grid = dark ? '#ebe4ff4d' : '#57508537';
    ctx.save();
    ctx.translate(x, y - Math.sin(time * 1.95) * 4);
    ctx.strokeStyle = grid;
    ctx.lineWidth = .8;
    [107, 130].forEach((radius, i) => {
      ctx.setLineDash(i ? [1, 5] : []);
      ctx.beginPath();
      ctx.arc(0, 0, radius, .22 + i * .21, Math.PI * 2 - .2);
      ctx.stroke();
    });
    ctx.setLineDash([]);
    reticle(0, 0, 130, grid);
    ctx.globalAlpha = .44;
    line(-153, 0, 153, 0, grid);
    line(0, -145, 0, 145, grid);
    ctx.restore();

    const beamY = y + 12;
    const beam = gradient(0, beamY, 172, beamY, ['#ffffff00', '#f5fbffed', b]);
    line(0, beamY + 30, 171, beamY, b + '30', 9);
    line(0, beamY + 30, 172, beamY, beam, 2);
    SPECTRUM.forEach((color, i) => {
      const distance = 313 + i * 7;
      const endY = beamY - 65 + i * 26;
      const paint = dark ? skin.colors[i % 3] : color;
      poly([[208, beamY - 2], [W, endY - 10], [W, endY + 10], [208, beamY + 5]],
        gradient(208, beamY, W, endY, [paint + '18', paint + '85', paint + '28']));
      sparkle(distance, mix(beamY, endY, (distance - 208) / (W - 208)), 3, paint);
    });

    const shadow = ctx.createRadialGradient(x, y + 117, 4, x, y + 117, 93);
    shadow.addColorStop(0, a + '8a');
    shadow.addColorStop(1, a + '00');
    ellipse(x, y + 118, 93, 15, shadow);
    glow(x, y, 122, b + '64');

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(time * .9) * .09 - .1);
    const top = [-13, -100];
    const left = [-82, 46];
    const right = [83, 61];
    const rear = [35, -79];
    const keel = [17, 90];
    const core = [7, 24];
    ctx.shadowColor = a + '72';
    ctx.shadowBlur = 21;
    ctx.shadowOffsetY = 9;
    poly([top, rear, right, keel, left], gradient(-70, -70, 65, 80, ['#fcfdff', b, a]));
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    poly([top, rear, right, core], gradient(-15, -88, 54, 40, ['#fcfbff', b, a]), '#ffffffa9');
    poly([top, core, left], gradient(-74, 48, 23, -18, [a, c, '#fdffff', b]), '#ffffffd6');
    poly([left, core, keel], gradient(-69, 55, 16, 80, [b, '#eff5ff', a]), '#f7eeff9e');
    poly([core, right, keel], gradient(14, 16, 60, 81, ['#fffaff', c, a]), '#ffffffb0');
    poly([rear, [53, 11], right], '#ffffff32', '#ffffff48');
    poly([top, [-22, 8], left], '#ffffff1a');
    poly([[-38, 20], [0, -58], [22, 8], [5, 26]], '#ffffff35');
    line(top[0], top[1], core[0], core[1], '#ffffffec', 1.5);
    line(core[0], core[1], right[0], right[1], '#ffffffb8', 1.2);
    sparkle(-13, -94, 12 + Math.sin(time * 3) * 3, '#ffffff');
    sparkle(57, 50, 5, '#fffaff');
    ctx.restore();
  }

  function crystal(target, skin, time) {
    const { x, y, radius: r, index, hp, armor } = target;
    const [a, b, c] = skin.colors;
    const color = [a, b, c][index % 3];
    ctx.save();
    ctx.translate(x, y);
    if (armor > 1) {
      for (let i = 0; i < hp; i++) {
        ctx.strokeStyle = color;
        ctx.globalAlpha = .74 - i * .25;
        ctx.beginPath();
        ctx.arc(0, 0, r + 4 + i * 4, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    ctx.rotate(time * (index % 2 ? -.31 : .34) + index * .52);
    const top = [0, -r], right = [r * .83, -r * .08], bottom = [0, r], left = [-r * .83, -.08 * r];
    ctx.shadowColor = a + '79';
    ctx.shadowBlur = 11;
    ctx.shadowOffsetY = 5;
    poly([top, right, bottom, left], gradient(0, -r, 0, r, ['#fbffff', color, a]), '#ffffffda');
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    poly([top, left, [0, .06 * r]], '#ffffff6a');
    poly([right, bottom, [0, .06 * r]], a + '51');
    poly([top, right, [0, .06 * r]], color + '81');
    line(left[0], left[1], right[0], right[1], '#ffffff8a');
    line(0, -r, 0, r, '#ffffffad');
    sparkle(0, -r * .65, r * .25, '#ffffff');
    ctx.restore();
  }

  function playfield(game, time) {
    const [a, b, c] = game.skin.colors;
    const dark = Boolean(game.skin.animation);
    const tint = dark ? '#e6ddff' : a;
    const { left, right, ceiling } = FIELD;
    for (let x = 38; x < right; x += 19.65) {
      for (let y = ceiling + 14; y < Y - 18; y += 22) ellipse(x, y, .75, .75, tint + '2e');
    }
    ctx.strokeStyle = tint + '43';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, Y - 31);
    ctx.lineTo(left, ceiling + 11);
    ctx.lineTo(left + 11, ceiling);
    ctx.lineTo(right - 11, ceiling);
    ctx.lineTo(right, ceiling + 11);
    ctx.lineTo(right, Y - 31);
    ctx.stroke();
    for (const x of [left, right]) {
      for (let y = ceiling + 30; y < Y - 48; y += 66) line(x - 3, y, x + 3, y, tint + '81');
    }
    ellipse(X, Y + 12, 38, 9, a + '22');
    ellipse(X, Y, 27, 27, tint + '16');
    ellipse(X, Y, 20, 20, dark ? '#12152f' : '#f6f2ff');
    ellipse(X, Y, 14, 14, gradient(X - 10, Y - 12, X + 7, Y + 13, ['#ffffff', b, a]));
    reticle(X, Y, 21, tint + '7a');

    if (!game.ball) {
      const visibility = game.charging ? (game.ideal ? .86 : .56) : .30;
      ctx.save();
      game.guide().forEach((point, i) => {
        ctx.globalAlpha = visibility * (1 - i / 90);
        ellipse(point.x, point.y, game.ideal ? 2.4 : 1.65, game.ideal ? 2.4 : 1.65, game.ideal ? (dark ? b : '#7757b5') : tint);
      });
      ctx.restore();
      ctx.save();
      ctx.translate(X, Y);
      ctx.rotate(game.angle);
      poly([[0, -22], [5, -13], [0, -10], [-5, -13]], game.ideal ? '#ffffff' : c, tint);
      ctx.restore();
      if (game.charging && game.ideal) glow(X, Y, 52, b + '76');
    }

    for (const target of game.targets) if (target.hp) crystal(target, game.skin, time);
    trail.forEach((point, i) => {
      ctx.globalAlpha = point.life * .8;
      const r = 2 + point.life * 5;
      ellipse(point.x, point.y, r, r, [a, b, c][i % 3]);
    });
    ctx.globalAlpha = 1;
    if (game.ball) {
      const { x, y, perfect } = game.ball;
      glow(x, y, perfect ? 30 : 16, perfect ? b + 'ee' : a + '8b');
      ellipse(x, y, 7, 7, gradient(x - 5, y - 5, x + 4, y + 6, ['#ffffff', b, a]));
      sparkle(x - 1, y - 2, perfect ? 7 : 3, '#ffffff');
    }
  }

  function effect(type, data, skin) {
    if (type === 'start') {
      particles.length = labels.length = trail.length = rings.length = 0;
      shake = 0;
    }
    if (type === 'fire') {
      rings.push({ x: X, y: Y, life: .35, max: .35, color: skin.colors[data.perfect ? 1 : 0] });
      if (data.perfect) labels.push({ x: X, y: Y - 37, text: 'PERFECT RELEASE', life: .78 });
    }
    if (type === 'bank') rings.push({ ...data, life: .26, max: .26, color: skin.colors[1] });
    if (type === 'hit' || type === 'crack' || type === 'victory') {
      const { x, y, chain, points } = data;
      const count = reduced.matches ? 4 : type === 'victory' ? 38 : type === 'hit' ? 17 : 7;
      if (type === 'hit') labels.push({ x, y: y - 11, text: chain > 1 ? `${chain}× CHAIN  +${points}` : `+${points}`, life: .87 });
      rings.push({ x, y, life: .44, max: .44, color: skin.colors[0] });
      if (!reduced.matches) shake = type === 'crack' ? 1.7 : 3.4;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 36 + Math.random() * 149;
        const life = .27 + Math.random() * .53;
        particles.push({ x, y, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed,
          life, max: life, size: 1.4 + Math.random() * 4, color: skin.colors[i % 3], angle });
      }
    }
  }

  function drawEffects(dt, skin) {
    for (let i = rings.length - 1; i >= 0; i--) {
      const ring = rings[i];
      ring.life -= dt;
      if (ring.life <= 0) { rings.splice(i, 1); continue; }
      ctx.globalAlpha = ring.life / ring.max * .66;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, 5 + (1 - ring.life / ring.max) * 48, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.dx * dt;
      p.y += p.dy * dt;
      p.dy += dt * 132;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle + p.life * 11);
      ctx.globalAlpha = p.life / p.max;
      poly([[0, -p.size], [p.size * .6, .6 * p.size], [-p.size, .4 * p.size]], p.color, '#ffffff80');
      ctx.restore();
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      label.y -= dt * 42;
      ctx.globalAlpha = Math.min(1, label.life * 4);
      ctx.font = '800 12px system-ui';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = skin.animation ? '#151427' : '#f6efff';
      ctx.fillStyle = skin.animation ? '#ffffff' : '#302858';
      const x = Math.min(W - 61, Math.max(61, label.x));
      ctx.strokeText(label.text, x, label.y);
      ctx.fillText(label.text, x, label.y);
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, time, dt) {
    const bounds = canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const clock = reduced.matches ? 0 : time;
    const title = game.phase === 'title';
    ctx.setTransform(width / W, 0, 0, height / H, 0, 0);
    background(game.skin, clock, title);
    if (title) {
      hero(game.skin, clock);
      return;
    }
    const effectDt = game.phase === 'paused' ? 0 : dt;
    for (let i = trail.length - 1; i >= 0; i--) {
      trail[i].life -= effectDt * 7;
      if (trail[i].life <= 0) trail.splice(i, 1);
    }
    if (game.ball && effectDt && !reduced.matches) trail.push({ x: game.ball.x, y: game.ball.y, life: 1 });
    ctx.save();
    if (shake > 0) {
      if (effectDt) shake = Math.max(0, shake - effectDt * 23);
      if (!reduced.matches) ctx.translate(Math.cos(time * 150) * shake, Math.sin(time * 123) * shake);
    }
    playfield(game, game.phase === 'paused' ? game.age : reduced.matches ? 0 : game.age);
    drawEffects(effectDt, game.skin);
    ctx.restore();
  }

  return { draw, effect };
}
