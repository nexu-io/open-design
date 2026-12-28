import { PALETTE, VIEW, clamp } from './config.js';

const WIDTH = 390;
const TAU = Math.PI * 2;
const mix = (a, b, t) => a + (b - a) * t;
const frac = value => value - Math.floor(value);
const noise = seed => frac(Math.sin(seed * 127.1 + 311.7) * 43758.5453);

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = new URL('../assets/bg.jpg', import.meta.url).href;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let height = 694;
  let resolution = 1;
  let time = 0;
  let shake = 0;
  let flash = 0;
  let particles = [];
  let captions = [];

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    height = WIDTH * bounds.height / Math.max(1, bounds.width);
    const density = Math.min(devicePixelRatio || 1, VIEW.maxPixelRatio);
    canvas.width = Math.max(1, Math.round(bounds.width * density));
    canvas.height = Math.max(1, Math.round(bounds.height * density));
    resolution = canvas.width / WIDTH;
  }

  function gradient(x1, y1, x2, y2, stops) {
    const fill = ctx.createLinearGradient(x1, y1, x2, y2);
    for (const [offset, color] of stops) fill.addColorStop(offset, color);
    return fill;
  }

  function poly(fill, points) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function line(stroke, width, points) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function oval(x, y, rx, ry, fill, angle = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function rect(x, y, width, h, fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, width, h);
  }

  function lettering(label, x, y, size, color, align = 'center', weight = 900) {
    ctx.font = `italic ${weight} ${size}px system-ui, sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(label, x, y);
  }

  function scenery(horizon, hue) {
    const skyHeight = horizon + 42;
    rect(-12, -12, WIDTH + 24, skyHeight + 24, gradient(0, 0, 0, skyHeight, [
      [0, '#202151'], [.53, '#73558e'], [.84, hue], [1, '#ffd291']
    ]));
    if (background.complete && background.naturalWidth) {
      const scale = Math.max((WIDTH + 24) / background.naturalWidth, (skyHeight + 16) / background.naturalHeight);
      const width = background.naturalWidth * scale;
      const h = background.naturalHeight * scale;
      ctx.drawImage(background, (WIDTH - width) * .5, skyHeight - h, width, h);
    }
    rect(-12, -12, WIDTH + 24, skyHeight + 12, gradient(0, 0, 0, skyHeight, [
      [0, '#11152ee0'], [.37, '#28173d48'], [.74, '#321c4d07'], [1, '#381d4570']
    ]));
    const city = [];
    for (let i = 0; i < 30; i += 1) {
      const x = i * 15 - 22;
      const y = horizon - 13 - noise(i) * 25;
      city.push([x, y], [x + 11, y], [x + 11, horizon + 6]);
    }
    poly('#3e315f85', [[-22, horizon + 14], ...city, [WIDTH + 12, horizon + 14]]);
    floodlight(38, horizon - 51, 1.1);
    floodlight(349, horizon - 45, .89);
    stands(-9, horizon, 1);
    stands(WIDTH + 9, horizon, -1);
  }

  function floodlight(x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const beam = gradient(0, -4, 18, 72, [[0, '#fff5bb42'], [1, '#fff5bb00']]);
    poly(beam, [[-12, 0], [12, 0], [83, 76], [-38, 76]]);
    line('#242238', 4, [[-3, 65], [0, 7]]);
    line('#91768e', 1, [[0, 65], [1, 8]]);
    ctx.rotate(-.09);
    rect(-15, -7, 30, 16, '#222439');
    rect(-13, -6, 26, 12, '#8e7289');
    for (let column = 0; column < 6; column += 1) {
      rect(-11 + column * 4, -4, 2.6, 3.5, '#fff4ca');
      rect(-11 + column * 4, 1, 2.6, 3.5, '#ffd6a0');
    }
    ctx.restore();
  }

  function stands(x, y, direction) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(direction, 1);
    poly('#241e3b', [[0, -37], [73, -30], [136, -12], [173, 9], [0, 73]]);
    poly('#51426d', [[0, -32], [72, -25], [135, -8], [165, 10], [0, 60]]);
    for (let row = 0; row < 6; row += 1) {
      const yy = row * 8 - 22;
      line(row % 2 ? '#443457' : '#6b527a', 3, [[0, yy], [77, yy * .53], [153, yy * .22 + 8]]);
      for (let i = 0; i < 26; i += 1) {
        const seed = i + row * 33;
        const xx = i * 6 + noise(seed) * 5;
        const p = xx / 162;
        const color = ['#d8a5a6', '#b1a2d3', '#f5c583', '#4b3d70'][seed % 4];
        oval(xx, mix(yy, yy * .22 + 8, p) - noise(seed + 87) * 4, mix(1.95, .48, p), mix(2.3, .6, p), color);
      }
    }
    poly('#24253e', [[0, 37], [164, 10], [164, 16], [0, 66]]);
    poly('#ffd592', [[0, 36], [163, 9], [161, 11], [0, 40]]);
    for (let i = 0; i < 7; i += 1) {
      const a = i * 24;
      poly(i % 2 ? '#685183' : '#9c617d', [[a, 45 - a * .17], [a + 20, 42 - a * .17],
        [a + 21, 52 - a * .22], [a, 56 - a * .22]]);
    }
    ctx.restore();
  }

  function project(lane, ahead, horizon) {
    const depth = clamp(1 / Math.max(.24, 1 + ahead * .047), .015, 1.57);
    const center = WIDTH * .5;
    const y = horizon + (height * .704 - horizon) * depth;
    return { x: center + lane * (12 + 78 * depth), y, scale: depth };
  }

  function track(horizon, travel, stage) {
    const y = height + 15;
    rect(-15, horizon, WIDTH + 30, height - horizon + 16, gradient(0, horizon, 0, y, [
      [0, '#546455'], [.17, '#35565a'], [.64, '#29464c'], [1, '#172d3a']
    ]));
    for (let i = 0; i < 7; i += 1) {
      const n = i / 7;
      const a = mix(horizon, y, n * n);
      const b = mix(horizon, y, ((i + 1) / 7) ** 2);
      rect(-12, a, WIDTH + 24, b - a, i % 2 ? '#78a28813' : '#21374715');
    }

    // The near endpoints extrapolate past the canvas to keep all lanes straight.
    const depth = (y - horizon) / (height * .704 - horizon);
    const laneX = (lane, d) => WIDTH * .5 + lane * (12 + 78 * d);
    const surface = gradient(0, horizon, 0, y, [[0, '#a65973'], [.27, '#bc5f70'], [.62, '#a8445a'], [1, '#662d48']]);
    poly(surface, [[laneX(-1.67, 0), horizon], [laneX(1.67, 0), horizon], [laneX(1.67, depth), y], [laneX(-1.67, depth), y]]);
    poly('#ffb68f15', [[laneX(-.5, 0), horizon], [laneX(.5, 0), horizon], [laneX(.5, depth), y], [laneX(-.5, depth), y]]);

    for (let meter = Math.floor(travel / 5) * 5 - 10; meter < travel + 100; meter += 5) {
      if (meter < 0) continue;
      const left = project(-1.54, meter - travel, horizon);
      const right = project(1.54, meter - travel, horizon);
      if (left.scale >= 1.56) continue;
      line('#fff6d03d', Math.max(.45, left.scale * 1.6), [[left.x, left.y], [left.x + 10 * left.scale, left.y]]);
      line('#fff6d053', Math.max(.45, left.scale * 1.6), [[right.x - 10 * left.scale, left.y], [right.x, left.y]]);
      if (meter % 10 === 0 && left.scale > .27) {
        lettering(String(meter), right.x - 12 * left.scale, left.y - 3, 12 * left.scale, '#fff0c16e', 'right');
      }
    }

    for (const lane of [-1.65, -1.5, -.5, .5, 1.5, 1.65]) {
      const outer = Math.abs(lane) > 1.5;
      const x1 = laneX(lane, 0);
      const x2 = laneX(lane, depth);
      line('#582b4666', outer ? 4 : 3, [[x1, horizon], [x2, y]]);
      poly(outer ? '#f7c18d' : '#f8ccb1c5', [[x1 - .4, horizon], [x1 + .4, horizon], [x2 + 1.6, y], [x2 - 1.6, y]]);
    }
    if (stage.length - travel < 90) finishLine(stage, horizon, stage.length - travel);
  }

  function finishLine(stage, horizon, ahead) {
    const a = project(-1.5, ahead, horizon);
    const b = project(1.5, ahead, horizon);
    if (a.scale >= 1.56) return;
    const step = (b.x - a.x) / 16;
    const thick = Math.max(2, a.scale * 11);
    for (let i = 0; i < 16; i += 1) {
      if (stage.mode === 'throw') {
        rect(a.x + i * step, a.y - thick * .4, step + .4, thick * .65, i % 2 ? '#ffe092' : '#522942');
      } else {
        rect(a.x + i * step, a.y - thick, step + .4, thick, i % 2 ? '#fff4d8' : '#4e314b');
        rect(a.x + i * step, a.y, step + .4, thick, i % 2 ? '#4e314b' : '#fff4d8');
      }
    }
    if (a.scale > .34) {
      lettering(stage.mode === 'throw' ? 'RELEASE LINE' : 'FINISH', WIDTH / 2, a.y - thick - 4, 12 * a.scale, '#fff1bf');
    }
  }

  function hurdle(lane, ahead, horizon, hot, knocked) {
    const { x, y, scale } = project(lane, ahead, horizon);
    const w = 25 * scale;
    const h = 29 * scale;
    oval(x, y + scale * 3, w + scale * 4, scale * 4, '#4c234a55');
    if (knocked) {
      line('#ffdcb0', 4 * scale, [[x - w, y + h * .11], [x + w, y - h * .16]]);
      return;
    }
    for (const side of [-1, 1]) {
      const end = x + w * side;
      line('#502c4c', 5 * scale, [[end, y - h], [end, y], [end - side * 8 * scale, y + 3 * scale]]);
      line(hot ? '#ffdc8a' : '#eee2f3', 2.5 * scale, [[end - scale, y - h], [end - scale, y]]);
    }
    rect(x - w - scale * 3, y - h - scale * 3, w * 2 + scale * 6, scale * 8, hot ? '#fff0a7' : '#fff1df');
    for (let i = -2; i <= 2; i += 1) {
      rect(x + i * 10 * scale - 2.6 * scale, y - h - 3 * scale, 5.2 * scale, 7 * scale, hot ? '#e78a42' : '#ad557f');
    }
    rect(x - w, y - h - 3 * scale, w * 2, scale * 1.1, '#fff8de');
  }

  function athlete(x, y, scale, phase, palette, options = {}) {
    const { jump = 0, still = false, launch = false, bib = '07', hero = false } = options;
    const swing = still ? -.4 : Math.sin(phase);
    const counter = still ? .42 : Math.cos(phase);
    const tuck = jump > .05 ? jump * 16 : 0;
    const air = jump * 52;
    const bob = still ? 0 : Math.abs(counter) * 3;
    oval(x, y + 2, 27 * scale, 5.5 * scale, '#301a395c', -.04);
    oval(x + 6 * scale, y + 2, 15 * scale, 3 * scale, '#24163254');
    ctx.save();
    ctx.translate(x, y - (air + bob) * scale);
    ctx.scale(scale, scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    function limb(points, color, width, highlight) {
      line(PALETTE.ink, width + 3.3, points);
      line(color, width, points);
      if (highlight) line(highlight, 1.7, points.map(([a, b]) => [a - 1.2, b - .8]));
    }

    function leg(flipped) {
      const side = flipped ? -1 : 1;
      const stride = swing * side;
      const hip = [side * 7, -43];
      const knee = [side * 9 + stride * 17, -22 - Math.max(0, stride) * 10 - tuck];
      const foot = [knee[0] - 10 + stride * 16, Math.min(-2, -5 - Math.max(0, -counter * side) * 18 - tuck * .5)];
      limb([knee, foot], flipped ? palette.skin : palette.light, 8, flipped ? null : '#ffd1a2');
      limb([hip, knee], flipped ? palette.dark : '#373057', 13);
      line(flipped ? palette.skin : palette.top, 2.7, [[hip[0] + 2, hip[1] + 2], [knee[0] + 2, knee[1] - 4]]);
      limb([[foot[0] - 2, foot[1]], [foot[0] + 11, foot[1] + 1]], flipped ? '#d8c8e9' : '#fff0c9', 6);
      line(palette.top, 1.8, [[foot[0] - 4, foot[1] + 3], [foot[0] + 12, foot[1] + 3]]);
    }

    function arm(flipped) {
      const side = flipped ? -1 : 1;
      const punch = launch ? 1.1 : swing * side;
      const shoulder = [side * 15 + 6, -72];
      const elbow = [shoulder[0] - 9 + 12 * punch, -56 - (launch ? 12 : 0)];
      const hand = [elbow[0] + 12 + 10 * punch, -59 - Math.max(0, punch) * 13 - (launch ? 16 : 0)];
      limb([shoulder, elbow, hand], flipped ? palette.skin : palette.light, flipped ? 7 : 9, flipped ? null : '#ffe1ac');
      oval(hand[0], hand[1], 4.6, 4, flipped ? palette.skin : palette.light);
    }

    leg(true);
    arm(true);
    leg(false);
    poly(PALETTE.ink, [[-13, -76], [2, -84], [20, -80], [26, -69], [14, -42], [-15, -41], [-19, -50]]);
    poly(gradient(-18, -74, 18, -44, [[0, palette.trim], [.26, palette.top], [.66, palette.dark], [1, palette.top]]),
      [[-11, -74], [3, -81], [18, -77], [23, -68], [12, -46], [-13, -45], [-16, -51]]);
    poly('#fff2c841', [[-11, -73], [2, -78], [16, -75], [10, -71], [-11, -65]]);
    poly(palette.trim, [[-14, -68], [-10, -70], [-9, -49], [-12, -45]]);
    line('#15152a', 3, [[-12, -44], [12, -44]]);
    ctx.save();
    ctx.translate(5, -63);
    ctx.rotate(-.16);
    rect(-8, -5, 16, 11, '#fff2d4');
    lettering(bib, 0, 3.5, 9, palette.dark);
    ctx.restore();
    limb([[7, -77], [10, -87]], palette.skin, 11);
    arm(false);

    // Head and hair use separate light planes to keep the face legible at racing scale.
    oval(12, -94, 14.2, 16, PALETTE.ink, -.12);
    oval(13, -93, 12, 13.4, palette.skin, -.18);
    poly(palette.light, [[8, -103], [20, -105], [25, -97], [29, -92], [25, -90], [24, -83], [17, -80], [9, -86], [6, -95]]);
    oval(7, -93, 3.2, 4.6, palette.light, -.27);
    poly(palette.hair, [[-1, -96], [-2, -105], [-7, -111], [3, -109], [6, -117],
      [12, -113], [21, -115], [20, -110], [27, -110], [25, -103], [17, -99], [9, -99], [4, -93]]);
    line('#795177', 2, [[3, -107], [8, -111], [18, -109]]);
    if (hero) {
      line('#b4563e', 4, [[0, -100], [11, -101], [22, -103]]);
      line('#fff0aa', 2.3, [[0, -101], [12, -102], [23, -104]]);
    }
    line('#46283c', 1.6, [[18, -97], [23, -98]]);
    oval(21.5, -95, 1.3, 1.3, '#292038');
    line('#894b4a', 1.2, [[20, -86], [23, -87]]);
    ctx.restore();
  }

  function ribbon(x, y, size) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, size);
    glow.addColorStop(0, '#ffdb8590');
    glow.addColorStop(.23, '#ff945743');
    glow.addColorStop(1, '#ff864800');
    oval(x, y, size, size, glow);
    line('#ffb668aa', 1.4, [[x - size * .8, y + 18], [x + size * .59, y - 13]]);
    line('#fff1ae9a', .8, [[x - size * .7, y + 28], [x + size * .8, y - 11]]);
  }

  function drawTitle(round, horizon) {
    const wave = reduced ? 0 : time;
    const size = Math.min(1.95, height / 390);
    const y = height * .735;
    ribbon(195, y - 77 * size, 138);
    if (round.stage.mode === 'hurdles') {
      hurdle(-1, 14, horizon, false, false);
      hurdle(1, 10, horizon, false, false);
    }
    athlete(89, y - 39, size * .66, wave * 9 + 1, PALETTE.athletes[0], { bib: '12', still: reduced });
    athlete(293, y - 33, size * .73, wave * 9 + 4, PALETTE.athletes[2], { bib: '24', still: reduced });
    athlete(193, y, size, wave * 9, PALETTE.athletes[1], { hero: true, still: reduced });
    if (round.stage.mode === 'throw') {
      oval(237, y - 94 * size, 11, 4.1, '#ffdf87', -.3);
      oval(239, y - 95 * size, 8, 1.6, '#fff3c0', -.3);
    }

    for (let i = 0; i < 28; i += 1) {
      const p = frac(noise(i + 37) + wave * (.032 + noise(i) * .11));
      const x = noise(i + 6) * WIDTH;
      const yy = y + 24 - p * height * .34;
      const opacity = Math.sin(p * Math.PI) * .7;
      ctx.globalAlpha = opacity;
      line(i % 3 ? '#ffcc7e' : '#fff8d3', .7 + noise(i + 91) * 1.5, [[x, yy], [x + 3 + noise(i) * 9, yy - 2]]);
    }
    ctx.globalAlpha = 1;
  }

  function discusField(round, horizon) {
    const { flight } = round;
    if (!flight) return;
    const t = clamp(flight.elapsed / flight.duration);
    const landing = project(.72, round.mark * .68, horizon);
    const start = project(0, 0, horizon);
    const arc = progress => {
      const x = mix(start.x + 20, landing.x, progress) + Math.sin(progress * Math.PI) * 43;
      const y = mix(start.y - 72, landing.y, progress) - Math.sin(progress * Math.PI) * height * .27;
      return [x, y];
    };
    const trail = [];
    for (let i = 0; i <= 14; i += 1) trail.push(arc(t * i / 14));
    line('#ffd99265', 3, trail);
    line('#fff2aa', 1.2, trail.slice(-5));
    const [x, y] = arc(t);
    oval(landing.x, landing.y + 2, 11, 2.6, '#271c3b88');
    oval(x, y, mix(10, 4, t), mix(4.2, 2, t), '#ffca65', -flight.elapsed * 8);
    oval(x, y - 1, mix(7, 2, t), 1.6, '#fff3af', -flight.elapsed * 8);
    if (t > .96) lettering(`${round.mark.toFixed(1)} M`, landing.x, landing.y - 12, 16, '#ffdf8a');
  }

  function drawRace(round, horizon, timing) {
    const { stage } = round;
    const players = [{ lane: 0, ahead: 0, round }];
    for (const rival of round.rivals) players.push({ lane: rival.lane * 2 - 1, ahead: rival.distance - round.distance, rival });

    const items = players.filter(player => player.ahead > -12).map(player => ({ ...player, type: 'runner' }));
    if (stage.hurdles) {
      stage.hurdles.forEach((meter, index) => {
        const ahead = meter - round.distance;
        if (ahead > -6 && ahead < 85) items.push({ type: 'hurdle', ahead, index });
      });
    }
    items.sort((a, b) => b.ahead - a.ahead);
    for (const item of items) {
      const { ahead, lane, rival } = item;
      if (item.type === 'hurdle') {
        for (const hurdleLane of [-1, 0, 1]) {
          const knocked = hurdleLane === 0 && stage.hurdles[item.index] === round.lastHit;
          hurdle(hurdleLane, ahead, horizon, hurdleLane === 0 && item.index === round.nextHurdle && timing.hot, knocked);
        }
        continue;
      }
      const p = project(lane, ahead, horizon);
      const palette = PALETTE.athletes[lane + 1];
      const jump = rival
        ? (stage.hurdles || []).reduce((value, meter) => Math.max(value, 1 - Math.abs(meter - rival.distance) / 3), 0) * .58
        : round.jump > 0 ? Math.sin(round.jump / .68 * Math.PI) : 0;
      const size = Math.min(1.35, height / 465) * p.scale;
      const still = round.countdown > 0 || Boolean(round.flight) || Boolean(rival?.finishedAt);
      athlete(p.x, p.y, size, rival ? rival.distance * 2.15 : round.stridePhase, palette, {
        jump, still, launch: !rival && Boolean(round.flight) && round.flight.elapsed < .45,
        hero: !rival, bib: lane < 0 ? '12' : lane > 0 ? '24' : '07'
      });
      if (!rival) {
        const marker = p.y + 16;
        poly('#ffe5a4', [[p.x, marker], [p.x - 5, marker + 6], [p.x + 5, marker + 6]]);
      }
    }
    discusField(round, horizon);
  }

  function burst(x, y, color, count) {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const velocity = 30 + Math.random() * 148;
      const life = .32 + Math.random() * .61;
      particles.push({ x, y, dx: Math.cos(angle) * velocity, dy: Math.sin(angle) * velocity - 25, life, total: life, color });
    }
  }

  function react(event) {
    const y = height * .695;
    const labels = {
      combo: [`×${event.combo} RHYTHM`, PALETTE.gold, 11],
      clear: [event.hot ? 'PERFECT CLEAR' : 'CLEAR', PALETTE.aqua, 19],
      hit: ['CLIPPED', '#ff9b9a', 17],
      release: [event.hot ? 'PERFECT RELEASE' : 'RELEASED', PALETTE.gold, 24],
      landing: [`${(event.mark ?? 0).toFixed(1)} M`, PALETTE.cream, 22],
      win: ['GOLD', PALETTE.gold, 46]
    };
    if (event.name === 'stride') {
      if (!reduced && event.inRhythm) burst(WIDTH / 2, y, '#f2c1a4', 3);
      return;
    }
    const feedback = labels[event.name];
    if (!feedback) return;
    const [label, color, count] = feedback;
    captions.push({ label, color, x: WIDTH / 2, y: y - 153, life: .93 });
    if (!reduced) {
      burst(WIDTH / 2, event.name === 'win' ? height * .35 : y - 28, color, count);
      if (event.name === 'hit') shake = 1;
      if (event.hot || event.name === 'win') flash = .52;
    }
  }

  function effects(dt) {
    for (const bit of particles) {
      bit.life -= dt;
      if (bit.life <= 0) continue;
      bit.x += bit.dx * dt;
      bit.y += bit.dy * dt;
      bit.dy += 125 * dt;
      ctx.globalAlpha = bit.life / bit.total;
      line(bit.color, 1.7, [[bit.x, bit.y], [bit.x - bit.dx * .034, bit.y - bit.dy * .034]]);
    }
    for (const caption of captions) {
      caption.life -= dt;
      if (caption.life <= 0) continue;
      caption.y -= dt * (reduced ? 0 : 30);
      ctx.globalAlpha = clamp(caption.life * 4);
      ctx.shadowColor = '#231932';
      ctx.shadowBlur = 9;
      lettering(caption.label, caption.x, caption.y, 21, caption.color);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
    particles = particles.filter(bit => bit.life > 0);
    captions = captions.filter(caption => caption.life > 0);
  }

  function render(round, dt, timing) {
    const title = round.phase === 'title';
    const live = round.phase !== 'paused';
    if (live) time += dt;
    const horizon = height * (title ? .435 : .426);

    ctx.setTransform(resolution, 0, 0, resolution, 0, 0);
    ctx.save();
    if (shake > 0) {
      ctx.translate(Math.sin(time * 89) * shake * 4.5, Math.cos(time * 93) * shake * 2.5);
      if (live) shake = Math.max(0, shake - dt * 4.9);
    }
    scenery(horizon, round.stage.hue);
    track(horizon, title ? 12 + (reduced ? 0 : time * 5) % 20 : round.distance, round.stage);
    if (title) drawTitle(round, horizon);
    else drawRace(round, horizon, timing);
    effects(live ? dt : 0);
    ctx.restore();

    rect(0, 0, WIDTH, height, gradient(0, height * .56, 0, height, [
      [0, '#0d0e2100'], [.43, '#10112732'], [.69, '#101127bc'], [1, '#101127']
    ]));
    if (flash > 0) {
      rect(0, 0, WIDTH, height, `rgba(255,219,144,${flash * .16})`);
      if (live) flash = Math.max(0, flash - dt * 2);
    }
  }

  function reset() {
    particles = [];
    captions = [];
    shake = 0;
    flash = 0;
  }

  return { resize, render, react, reset };
}
