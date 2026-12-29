import { PALETTE, STAGES, TUNING } from './config.js';

const lerp = (a, b, t) => a + (b - a) * t;
const fract = n => n - Math.floor(n);
const noise = n => fract(Math.sin(n * 78.233) * 43758.5453);

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const background = new Image();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0;
  let height = 0;
  let ratio = 1;
  let horizon = 0;
  let riderY = 0;
  let shake = 0;
  let flash = 0;
  let previous = null;
  const particles = [];
  const labels = [];

  function polygon(g, points, fill) {
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(...points[0]);
    for (const point of points.slice(1)) g.lineTo(...point);
    g.closePath();
    g.fill();
  }

  function pill(g, x, y, w, h, radius, fill) {
    g.fillStyle = fill;
    g.beginPath();
    g.roundRect(x, y, w, h, radius);
    g.fill();
  }

  function oval(g, x, y, rx, ry, fill) {
    g.fillStyle = fill;
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    g.fill();
  }

  function gradient(g, y, end, ...colors) {
    const fill = g.createLinearGradient(0, y, 0, end);
    colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
    return fill;
  }

  function paintBackdrop() {
    if (!width || !height) return;
    const g = backdrop.getContext('2d');
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = gradient(g, 0, height * .65, '#171d48', '#6b497b', '#f49779', '#ffbc80');
    g.fillRect(0, 0, width, height);
    if (background.naturalWidth) {
      const scale = Math.max(width / background.naturalWidth, height / background.naturalHeight);
      const w = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      g.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
    }
    g.fillStyle = gradient(g, 0, height * .51, '#16142bce', '#2e25475b', '#ff9f748c');
    g.fillRect(0, 0, width, height * .54);

    const sunX = width * .53;
    const sunY = horizon - height * .032;
    const sunRadius = Math.min(width, height) * .095;
    const bloom = g.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunRadius * 2.6);
    bloom.addColorStop(0, '#ffd5a4c9');
    bloom.addColorStop(1, '#ffc18700');
    oval(g, sunX, sunY, sunRadius * 2.6, sunRadius * 2.6, bloom);
    oval(g, sunX, sunY, sunRadius, sunRadius, gradient(g, sunY - sunRadius, sunY + sunRadius, '#ffeac1', '#ff995d'));

    const ridges = [
      [[0, .87], [.11, .65], [.23, .72], [.36, .31], [.47, .12], [.62, .48], [.75, .67], [.88, .95], [1, .58]],
      [[0, 1.38], [.08, 1.37], [.14, .96], [.22, .84], [.28, .44], [.47, .04], [.63, .15], [.74, .34], [.9, 1.04], [1, 1.18]],
      [[0, .86], [.1, .55], [.24, .43], [.39, .07], [.62, .03], [.76, .48], [.86, .53], [.95, .94], [1, 1.25]],
    ];
    ridges.forEach((ridge, index) => {
      const slope = height * (.086 - index * .014);
      const base = horizon + index * height * .023;
      const points = ridge.map(([x, y]) => [x * width, base - y * slope]);
      polygon(g, [...points, [width, height], [0, height]], PALETTE.peaks[index]);
      for (let j = 1; j < points.length - 1; j += 2) {
        const [x, y] = points[j];
        polygon(g, [[x, y], [points[j + 1][0], points[j + 1][1]], [x + width * .10, base + 9]], index % 2 ? '#76506a' : '#aa66737d');
      }
    });
    g.fillStyle = gradient(g, horizon, height, ...PALETTE.verge);
    g.fillRect(0, horizon + height * .05, width, height);
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    ratio = Math.min(2, window.devicePixelRatio || 1);
    horizon = height * .405;
    canvas.width = backdrop.width = Math.round(width * ratio);
    canvas.height = backdrop.height = Math.round(height * ratio);
    paintBackdrop();
  }

  background.onload = paintBackdrop;
  background.src = './assets/bg.jpg';
  resize();
  new ResizeObserver(resize).observe(canvas);

  function project(lane, z) {
    const depth = Math.max(0, 1 - z / TUNING.viewDistance);
    const perspective = depth ** 2.3;
    const half = width * lerp(.022, .433, perspective);
    return {
      x: width / 2 + lane * half * (2 / 3),
      y: lerp(horizon, riderY, perspective),
      half, scale: lerp(.08, 1, perspective),
    };
  }

  function stripe(lane, z, length, thickness, fill) {
    const far = project(lane, Math.min(TUNING.viewDistance, z + length));
    const near = project(lane, z);
    polygon(ctx, [[far.x - far.half * thickness, far.y], [far.x + far.half * thickness, far.y],
      [near.x + near.half * thickness, near.y], [near.x - near.half * thickness, near.y]], fill);
  }

  function drawRoad(distance, finish) {
    const top = project(0, TUNING.viewDistance);
    const bottomHalf = lerp(top.half, width * .433, (height - horizon) / (riderY - horizon));
    const quad = (extra, fill) => polygon(ctx, [
      [top.x - top.half * extra, horizon], [top.x + top.half * extra, horizon],
      [top.x + bottomHalf * extra, height], [top.x - bottomHalf * extra, height],
    ], fill);
    quad(1.12, '#251f37');
    quad(1.05, '#c38685');
    quad(1, gradient(ctx, horizon, height, ...PALETTE.asphalt));
    for (const lane of [-1, 0, 1]) {
      stripe(lane, -100, 310, .22, '#16142915');
    }
    for (const side of [-1, 1]) stripe(side * 1.44, -100, 310, .009, '#ffe1b097');

    for (let z = TUNING.viewDistance - distance % 19; z > -95; z -= 19) {
      for (const lane of [-.5, .5]) stripe(lane, z, 7, .012, '#ffdbbaad');
      for (const side of [-1, 1]) {
        stripe(side * 1.55, z, 9.5, .034, '#ffac76');
        stripe(side * 1.55, z - 9.5, 9.5, .034, '#6b4262');
      }
    }

    if (finish < TUNING.viewDistance && finish >= -8) {
      for (let row = 0; row < 2; row += 1) {
        for (let i = 0; i < 12; i += 1) {
          stripe((i - 5.5) / 4, finish + row * 3, 3, 1 / 12, (i + row) % 2 ? '#fff0cc' : '#332640');
        }
      }
    }
  }

  function drawTerrain(distance) {
    const gap = 13;
    const first = Math.ceil((distance - 95) / gap);
    const last = Math.floor((distance + TUNING.viewDistance) / gap);
    for (let i = first; i <= last; i += 1) {
      for (const side of [-1, 1]) {
        const random = noise(i * 3 + side);
        const lane = side * (1.63 + random * 2);
        const z = gap * i - distance;
        const p = project(lane, z);
        const span = p.scale * (13 + random * 51);
        polygon(ctx, [[p.x - span, p.y], [p.x + span * .63, p.y - p.scale * 2],
          [p.x + span, p.y], [p.x + span * .25, p.y + p.scale * 2.5]],
        random > .52 ? '#c080862c' : '#30233f38');
      }
    }
  }

  function drawScenery(distance) {
    const gap = 22;
    const first = Math.ceil((distance - 60) / gap);
    const last = Math.floor((distance + TUNING.viewDistance) / gap);
    for (let i = last; i >= first; i -= 1) {
      const z = i * gap - distance;
      for (const side of [-1, 1]) {
        const random = noise(i * 2 + side);
        const anchor = project(side * (1.75 + random * .87), z);
        if (anchor.x < -90 || anchor.x > width + 90 || anchor.y > height + 25) continue;
        ctx.save();
        ctx.translate(anchor.x, anchor.y);
        ctx.scale(anchor.scale, anchor.scale);
        if (random > .51) {
          const size = 29 + 32 * random;
          oval(ctx, 3, 1, size * .44, 3, '#2d203b65');
          pill(ctx, -3, -size, 7, size, 3, '#3a304b');
          pill(ctx, -3, -size + 3, 2, size - 5, 1, '#83526a');
          pill(ctx, -13, -size * .77, 5, size * .44, 2, '#51405b');
          pill(ctx, -12, -size * .43, 13, 5, 2, '#51405b');
          pill(ctx, 10, -size * .65, 5, size * .42, 2, '#3a304b');
          pill(ctx, 0, -size * .30, 14, 5, 2, '#3a304b');
        } else {
          polygon(ctx, [[-17, 0], [-11, -10], [2, -14], [12, -9], [20, 0]], '#443049');
          polygon(ctx, [[-11, -10], [2, -14], [12, -9], [4, -7], [-8, -6]], '#a66a75');
        }
        ctx.restore();
      }

      for (const side of [-1, 1]) {
        const a = project(side * 1.6, z);
        const b = project(side * 1.6, Math.min(TUNING.viewDistance, z + gap * .93));
        polygon(ctx, [[b.x, b.y - 10 * b.scale], [a.x, a.y - 10 * a.scale],
          [a.x, a.y - 14 * a.scale], [b.x, b.y - 14 * b.scale]], '#f1a88e');
        ctx.fillStyle = '#9a697f';
        ctx.fillRect(a.x - 1.6 * a.scale, a.y - 13 * a.scale, 3.2 * a.scale, 15 * a.scale);
      }
    }
  }

  function drawTraffic(entity) {
    const p = project(entity.lane, entity.z);
    const truck = entity.kind === 'T';
    const scale = p.scale * width / 390;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(scale, scale);
    const w = truck ? 59 : 51;
    const h = truck ? 67 : 37;
    const paint = PALETTE.traffic[(entity.lane + 2 + (truck ? 2 : 0)) % PALETTE.traffic.length];
    oval(ctx, 2, -2, w * .63, 9, '#100f246f');
    for (const side of [-1, 1]) pill(ctx, side * (w / 2 - 5) - 5, -18, 10, 18, 3, '#171626');
    polygon(ctx, [[-w / 2, -7], [-w / 2, -h + 8], [-w / 2 + 8, -h], [w / 2 - 8, -h],
      [w / 2, -h + 8], [w / 2, -7]], gradient(ctx, -h, -9, paint, '#8a4663', '#3c304a'));
    if (truck) {
      pill(ctx, -w / 2 + 5, -h + 8, w - 10, h - 24, 3, '#f4c7af68');
      for (let y = -h + 16; y < -18; y += 7) pill(ctx, -w / 2 + 7, y, w - 14, 1, 0, '#50375362');
      pill(ctx, -2, -h + 9, 4, h - 21, 1, '#47374e');
    } else {
      polygon(ctx, [[-21, -20], [-15, -33], [15, -33], [21, -20]], gradient(ctx, -34, -19, '#7693b1', '#28263e'));
      polygon(ctx, [[-13, -31], [5, -31], [-2, -24], [-16, -24]], '#c5c4ed67');
    }
    pill(ctx, -w / 2 + 3, -16, w - 6, 3, 1, '#f4c3b9');
    pill(ctx, -w / 2, -9, w, 4, 1, '#26243d');
    for (const side of [-1, 1]) {
      pill(ctx, side * (w / 2 - 8) - 5, -14, 10, 5, 2, '#ff4d65');
      pill(ctx, side * (w / 2 - 8) - 4, -13, 8, 1, 0, '#ffd2a2');
    }
    pill(ctx, -5, -11, 10, 4, 1, '#ffe8c7');
    ctx.restore();
  }

  function drawPickup(entity, time) {
    const p = project(entity.lane, entity.z);
    const scale = p.scale * width / 390;
    const turbo = entity.kind === '+';
    ctx.save();
    ctx.translate(p.x, p.y - (17 + Math.sin(time * 6 + entity.lane) * 3) * scale);
    ctx.scale(scale, scale);
    const color = turbo ? PALETTE.boost : PALETTE.coin;
    ctx.shadowColor = color;
    ctx.shadowBlur = 11 * scale;
    if (turbo) {
      polygon(ctx, [[0, -14], [12, -5], [12, 6], [0, 14], [-12, 6], [-12, -5]], '#164c69');
      ctx.shadowBlur = 0;
      polygon(ctx, [[2, -11], [-6, 1], [-1, 1], [-3, 11], [7, -3], [2, -3]], color);
    } else {
      const side = .38 + .62 * Math.abs(Math.cos(time * 5 + entity.lane));
      oval(ctx, 0, 0, 11 * side, 12, '#b66037');
      oval(ctx, -.8, -1, 9.5 * side, 10.5, color);
      ctx.shadowBlur = 0;
      oval(ctx, -.8, -1, 6.7 * side, 7.5, '#ed9d43');
      pill(ctx, -.8 - side, -5, side * 2, 8, side, '#fff0ae');
    }
    ctx.restore();
  }

  function drawBike(x, y, size, lean, turbo, time, title) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    oval(ctx, 2, 1, title ? 46 : 30, 7, '#190f2d84');
    ctx.rotate(lean);
    if (turbo) {
      const flame = 20 + 9 * Math.sin(time * 33);
      polygon(ctx, [[-18, -17], [-11, -8], [-12, flame], [-24, -7]], gradient(ctx, -14, flame, '#f4ffff', '#49e2ff', '#30baff00'));
      polygon(ctx, [[17, -17], [23, -8], [15, flame], [11, -7]], gradient(ctx, -14, flame, '#f4ffff', '#49e2ff', '#30baff00'));
    }
    pill(ctx, -11, -39, 22, 40, 7, gradient(ctx, -28, 1, '#43415b', '#181523', '#252339'));
    for (let i = 0; i < 4; i += 1) pill(ctx, -8, -15 + i * 4, 16, 1, 0, '#575068');
    pill(ctx, -23, -32, 10, 22, 4, gradient(ctx, -31, -10, '#e4bbc2', '#62516e', '#312a42'));
    pill(ctx, 13, -32, 10, 22, 4, gradient(ctx, -31, -10, '#e4bbc2', '#62516e', '#312a42'));
    polygon(ctx, [[-28, -42], [-17, -58], [17, -58], [28, -42], [15, -30], [-15, -30]], gradient(ctx, -57, -29, ...PALETTE.bike));
    pill(ctx, -9, -54, 18, 11, 4, '#292840');
    ctx.shadowColor = '#ff5161';
    ctx.shadowBlur = 11;
    pill(ctx, -15, -42, 30, 6, 2, '#ff4960');
    ctx.shadowBlur = 0;
    pill(ctx, -12, -41, 24, 2, 1, '#ffdd9c');
    pill(ctx, -8, -31, 16, 5, 1, '#ede1ce');
    pill(ctx, -31, -70, 62, 5, 2, '#171827');
    for (const side of [-1, 1]) {
      const reach = side * 25;
      pill(ctx, reach - 5, -74, 10, 10, 4, '#a29abc');
      polygon(ctx, [[side * 11, -82], [side * 21, -77], [side * 29, -64], [side * 23, -59], [side * 14, -69]], '#38354f');
    }
    pill(ctx, -16, -83, 32, 28, 9, gradient(ctx, -84, -55, '#585577', '#25253d', '#191d30'));
    polygon(ctx, [[-15, -77], [0, -65], [15, -77], [13, -69], [0, -59], [-13, -69]], '#c66862');
    oval(ctx, 0, -88, 13, 15, gradient(ctx, -103, -73, '#ffe5a7', '#ff9b55', '#a14057'));
    oval(ctx, -3, -94, 7, 4, '#fff0c4c4');
    pill(ctx, -11, -88, 22, 4, 2, '#634559');
    ctx.restore();
  }

  function addEffects(events) {
    for (const event of events) {
      const crash = event.type === 'crash';
      const coin = event.type === 'coin';
      const color = event.type === 'boost' ? PALETTE.boost : crash ? '#ff735c' : PALETTE.coin;
      const origin = project(event.lane, 0);
      if (crash || event.type === 'boost') {
        shake = crash ? 11 : 3;
        flash = crash ? .48 : .21;
      }
      if (!crash) {
        const text = coin ? (event.combo > 1 ? '+' + event.points + '  ×' + event.combo : '+' + event.points)
          : event.type === 'boost' ? 'TURBO' : 'STAGE CLEAR';
        labels.push({ x: origin.x, y: origin.y - 105, text, life: .85, color });
      }
      const amount = reducedMotion.matches ? 5 : crash ? 34 : 15;
      for (let i = 0; i < amount; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const power = 35 + Math.random() * (crash ? 185 : 95);
        particles.push({ x: origin.x, y: origin.y - 30, vx: Math.cos(angle) * power,
          vy: Math.sin(angle) * power - 45, life: .3 + Math.random() * .55, color });
      }
    }
  }

  function drawEffects(dt, turbo, time) {
    if (turbo && !reducedMotion.matches) {
      for (let i = 0; i < 18; i += 1) {
        const z = 40 - ((time * 125 + i * 17) % 85);
        stripe((i % 2 ? -1 : 1) * (1.28 + noise(i) * .55), z, 7, .005, '#8be7ff8a');
      }
    }
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 150 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 2);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, 3, 3);
    }
    for (let i = labels.length - 1; i >= 0; i -= 1) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      label.y -= dt * 36;
      ctx.globalAlpha = Math.min(1, label.life * 3);
      ctx.font = '900 18px system-ui';
      ctx.textAlign = 'center';
      ctx.strokeStyle = '#281c35';
      ctx.lineWidth = 4;
      ctx.strokeText(label.text, label.x, label.y);
      ctx.fillStyle = label.color;
      ctx.fillText(label.text, label.x, label.y);
    }
    ctx.globalAlpha = 1;
  }

  function draw(state, events, time, dt) {
    const title = state.phase === 'title';
    if (state !== previous) {
      previous = state;
      particles.length = labels.length = 0;
      shake = flash = 0;
    }
    riderY = height * (title ? .713 : .822);
    const distance = title ? time * (reducedMotion.matches ? 9 : 33) : state.distance;
    const turbo = state.turbo > 0;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.drawImage(backdrop, 0, 0, width, height);
    addEffects(events);
    ctx.save();
    if (shake > 0 && !reducedMotion.matches) ctx.translate(Math.sin(time * 101) * shake, Math.cos(time * 89) * shake * .45);
    shake = Math.max(0, shake - dt * 30);
    drawTerrain(distance);
    drawRoad(distance, title ? Infinity : STAGES[state.level].length - state.distance);
    drawScenery(distance);
    const traffic = title
      ? [{ lane: -1, kind: 'C', z: 60 - (time * 3 % 27) }, { lane: 1, kind: 'T', z: 103 }, { lane: 0, kind: 'o', z: 134 }]
      : state.entities;
    [...traffic].sort((a, b) => b.z - a.z).forEach(entity => {
      if (entity.z > TUNING.viewDistance) return;
      if (entity.kind === 'C' || entity.kind === 'T') drawTraffic(entity);
      else drawPickup(entity, time);
    });
    const player = project(state.x, 0);
    const bob = title && !reducedMotion.matches ? Math.sin(time * 5) * 2 : 0;
    if (state.phase !== 'gameover') {
      drawBike(player.x + (title ? width * .055 : 0), player.y + bob, width / 390 * (title ? 1.33 : .76),
        title ? -.12 : (state.lane - state.x) * .18, turbo, time, title);
    }
    drawEffects(dt, turbo && state.phase === 'playing', time);
    ctx.restore();
    if (flash > 0 && !reducedMotion.matches) {
      ctx.fillStyle = 'rgba(255, 145, 105, ' + flash + ')';
      ctx.fillRect(0, 0, width, height);
      flash = Math.max(0, flash - dt * 1.8);
    }
  }

  return { draw };
}
