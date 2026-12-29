import { PALETTE as P, RIDE, clamp } from './config.js';
import { groundAt } from './game.js';

const TAU = Math.PI * 2;
const noise = n => { const v = Math.sin(n * 127.1 + 78.233) * 43758.5453; return v - Math.floor(v); };

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const bg = new Image();
  bg.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const particles = [];
  const popups = [];
  let width, height, pixels, camera, cameraY, viewClock = 0, shake = 0, dustClock = 0;

  function resize() {
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    pixels = Math.min(window.devicePixelRatio || 1, 2) * Math.min(box.height / 720, box.width / 640);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(box.width * ratio);
    canvas.height = Math.round(box.height * ratio);
    width = canvas.width / pixels;
    height = canvas.height / pixels;
  }

  function gradient(x1, y1, x2, y2, stops) {
    const fill = ctx.createLinearGradient(x1, y1, x2, y2);
    stops.forEach(([offset, color]) => fill.addColorStop(offset, color));
    return fill;
  }

  function path(points, close = false) {
    ctx.beginPath();
    points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    if (close) ctx.closePath();
  }

  function line(points, color, size) {
    path(points);
    ctx.strokeStyle = color;
    ctx.lineWidth = size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  function ellipse(x, y, rx, ry, color) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function sky(scroll, stage, title) {
    const fitted = bg.complete && bg.naturalWidth;
    if (fitted) {
      const scale = Math.max(width / bg.naturalWidth, height / bg.naturalHeight);
      const w = bg.naturalWidth * scale;
      const h = bg.naturalHeight * scale;
      ctx.drawImage(bg, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      ctx.fillStyle = gradient(0, 0, 0, height, [[0,'#171e47'],[.54,'#a75b7b'],[.83,'#f6946b'],[1,P.amber]]);
      ctx.fillRect(0, 0, width, height);
      const sun = ctx.createRadialGradient(width * .63, height * .75, 34, width * .63, height * .75, 178);
      sun.addColorStop(0, '#ffcf80');
      sun.addColorStop(.42, '#e96564');
      sun.addColorStop(1, '#e9656400');
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.fillStyle = gradient(0, 0, 0, height, [[0,'#160d2d64'],[.68,'#29162e11'],[1,'#26152555']]);
    ctx.fillRect(0, 0, width, height);

    const ridge = (y, size, drift, top, base, seed) => {
      const spacing = 115;
      const offset = scroll * drift;
      const first = Math.floor(offset / spacing) - 1;
      const points = [];
      const faces = [];
      for (let i = first; i < first + Math.ceil(width / spacing) + 4; i++) {
        const x = i * spacing - offset + noise(i + seed + 71) * 21;
        const peak = y - size * (.25 + noise(i + seed) * .9);
        const shoulder = peak + size * (.24 + noise(i + seed + 87) * .21);
        const valley = Math.max(shoulder, y - size * noise(i + seed + 41) * .41);
        points.push([x, peak], [x + 37, shoulder], [x + 68, valley]);
        faces.push([[x, peak], [x + 37, shoulder], [x + 68, valley], [x + 28, y + size * .28]]);
      }
      points.push([width + spacing, height], [-spacing, height]);
      path(points, true);
      ctx.fillStyle = gradient(0, y - size, 0, y + size, [[0,top],[1,base]]);
      ctx.fill();
      ctx.fillStyle = gradient(0, y - size, 0, y + size * .35, [[0,'#ffce981d'],[1,'#ffce9800']]);
      for (const face of faces) {
        path(face, true);
        ctx.fill();
      }
    };
    const horizon = height * (title && width >= 780 ? .71 : .68);
    ridge(horizon, 148, .105, '#925775', '#ba737a', 8 + stage);
    ridge(horizon + 45, 125, .21, '#724364', '#71485f', 62 + stage);
    ridge(horizon + 100, 110, .36, '#483052', '#442c4b', 28 + stage);

    for (let i = 0; i < 34; i++) {
      const x = (noise(i + 98) * width + viewClock * (5 + i % 4) + width) % width;
      const y = height * (.19 + noise(i + 155) * .61) + Math.sin(viewClock * 1.5 + i) * 7;
      ctx.globalAlpha = .21 + .22 * Math.sin(i + viewClock) ** 2;
      ellipse(x, y, 1 + i % 3 * .65, 1 + i % 3 * .65, i % 4 ? P.amber : P.cream);
    }
    ctx.globalAlpha = 1;
  }

  function fir(x, y, size, tint) {
    ctx.fillStyle = tint;
    path([[x-2,y],[x-2,y-size*.25],[x-size*.29,y-size*.19],[x-size*.17,y-size*.44],
      [x-size*.24,y-size*.42],[x-size*.11,y-size*.64],[x-size*.16,y-size*.61],[x,y-size],
      [x+size*.17,y-size*.61],[x+size*.10,y-size*.65],[x+size*.24,y-size*.40],[x+size*.17,y-size*.43],
      [x+size*.29,y-size*.19],[x+2,y-size*.25],[x+2,y]], true);
    ctx.fill();
  }

  function trail(strips, surface, left, right, bottom) {
    for (let i = Math.floor(left / 66); i <= right / 66; i++) {
      const x = i * 66 + noise(i + 7) * 35;
      const ground = surface(x);
      if (ground.solid && noise(i + 12) > .25) {
        fir(x, ground.y + 3, 25 + noise(i + 4) * 84, i % 3 ? '#382640' : '#58405a');
      }
    }

    for (const [start, end] of strips) {
      if (end < left || start > right) continue;
      const a = Math.max(start, left);
      const b = Math.min(end, right);
      const points = [];
      for (let x = a; x < b; x += 7) points.push([x, surface(x).y]);
      points.push([b, surface(b).y]);
      const edge = points[0][1];
      path([...points,[b - (b === end ? 29 : 0), bottom],[a + (a === start ? 29 : 0), bottom]], true);
      ctx.fillStyle = gradient(0, edge - 80, 0, edge + 200, [[0,'#97605e'],[.38,'#553849'],[.8,'#261e38'],[1,'#1b182d']]);
      ctx.fill();
      ctx.save();
      ctx.clip();
      for (let i = Math.floor(a / 39); i <= b / 39; i++) {
        const x = i * 39 + noise(i) * 22;
        const y = surface(x).y + 13 + noise(i + 9) * 43;
        line([[x,y],[x+8,y-3],[x+15,y-2]], i % 3 ? '#ba82703e' : '#cf977c70', 1.7);
        if (i % 3 === 0) line([[x+10,y+33],[x+25,y+28],[x+36,y+29]], '#15162950', 2);
      }
      ctx.restore();
      line(points, '#281e32', 15);
      line(points, '#825361', 10);
      line(points.map(([x,y]) => [x,y-4]), '#e6aa80', 2.6);
      line(points.map(([x,y]) => [x,y+6]), '#513344', 2);
      if (b === end) chevron(b - 16, surface(b).y);
    }
  }

  function chevron(x, y) {
    line([[x,y],[x,y-25]], '#35243b', 3);
    path([[x-13,y-35],[x+10,y-35],[x+17,y-27],[x+10,y-19],[x-13,y-19]], true);
    ctx.fillStyle = P.amber;
    ctx.fill();
    line([[x-2,y-31],[x+4,y-27],[x-2,y-23]], P.ink, 2);
  }

  function gate(x, y, finish) {
    const pole = gradient(x - 36, y, x - 26, y, [[0,'#261e31'],[.53,'#f2bf9c'],[1,'#684759']]);
    ctx.fillStyle = pole;
    ctx.fillRect(x - 36, y - 115, 10, 117);
    ctx.fillRect(x + 26, y - 115, 10, 117);
    ctx.fillStyle = finish ? P.neon : P.amber;
    ctx.fillRect(x - 41, y - 115, 82, 27);
    ctx.fillStyle = P.ink;
    ctx.font = '900 13px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(finish ? 'FINISH' : 'START', x, y - 97);
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = i % 2 ? P.ink : P.cream;
      ctx.fillRect(x - 35 + i * 7, y - 88, 7, 4);
    }
  }

  function coin(x, y, t) {
    const wobble = .27 + .73 * Math.abs(Math.cos(t));
    ctx.save();
    ctx.translate(x, y + Math.sin(t * .85) * 4);
    ctx.scale(wobble, 1);
    ctx.shadowColor = '#ffc954c9';
    ctx.shadowBlur = 11;
    ellipse(1, 1, 10, 11, '#b96637');
    ellipse(0, 0, 9, 10, gradient(0,-10,0,10,[[0,P.cream],[.4,P.amber],[1,'#d68443']]));
    ctx.shadowBlur = 0;
    line([[0,-5],[3,0],[0,5],[-3,0],[0,-5]], '#9d572e', 1.4);
    ctx.restore();
  }

  function bike(x, y, angle, spin, lean, flair, scale = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    const wheel = RIDE.wheel;
    const half = RIDE.axle / 2;
    for (const cx of [-half, half]) {
      ellipse(cx, 1, wheel + 2, wheel + 2, '#161324');
      ellipse(cx, 0, wheel - 1, wheel - 1, gradient(cx,-wheel,cx,wheel,[[0,'#8b7189'],[.38,'#242235'],[1,'#4d3c57']]));
      ellipse(cx, 0, wheel - 5, wheel - 5, '#262038');
      for (let spoke = 0; spoke < 8; spoke++) {
        const a = spin + spoke * TAU / 8;
        line([[cx,0],[cx + Math.cos(a)*13,Math.sin(a)*13]], '#af8b9c', .9);
      }
      ctx.beginPath();
      ctx.arc(cx, 0, wheel - 3, Math.PI * 1.05, Math.PI * 1.71);
      ctx.strokeStyle = P.chrome;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ellipse(cx, 0, 3, 3, P.cream);
    }
    const frame = [[-half,0],[-16,-24],[22,-23],[1,-1],[-half,0],[-16,-24],[1,-1]];
    line(frame, P.ink, 8);
    line(frame, gradient(0,-28,0,8,[[0,P.gold],[.48,'#ff9b50'],[1,'#c95544']]), 5);
    line([[half,0],[20,-28],[17,-37],[24,-39]], P.ink, 7);
    line([[half,0],[20,-28],[17,-37],[24,-39]], P.chrome, 3.6);
    line([[-24,-28],[-11,-28]], P.ink, 6);
    line([[-23,-29],[-13,-29]], '#ac8191', 1.4);

    const crank = spin * .59;
    const pedal = [1 + Math.cos(crank) * 8, Math.sin(crank) * 8];
    const hip = [-12,-35];
    const neck = [1 + 7 * lean,-65];
    const arm = [[neck[0]-1,neck[1]+3],[10 + lean * 6,-43],[24,-39]];
    const scarf = [[neck[0]-1,-63],[neck[0]-15,-61 + Math.sin(flair)*4],[neck[0]-28,-66 + Math.sin(flair-1)*4]];
    line(scarf, '#66364f', 7);
    line(scarf, P.coral, 4);
    line([hip,[-21,-13],[1-Math.cos(crank)*7,-Math.sin(crank)*7]], '#70506d', 5);
    const legs = [hip,[5 + Math.cos(crank)*6,-19 + Math.sin(crank)*3],pedal,[pedal[0]+5,pedal[1]]];
    line(legs, '#161323', 8);
    line(legs, '#8e7290', 3.4);
    line([hip,neck], '#171425', 12);
    line([[-10,-37],[neck[0]+1,-62]], gradient(0,-66,0,-32,[[0,P.cream],[.6,'#a287a5'],[1,'#684d70']]), 5.5);
    line(arm, '#171425', 8);
    line(arm, '#d8bbc7', 3.7);
    ellipse(24,-39,3,3,P.amber);
    const head = neck[0] + 4;
    ellipse(head, -76, 13, 12.5, '#191424');
    ellipse(head - 1, -78, 11, 9.5, gradient(0,-88,0,-65,[[0,P.cream],[.4,P.amber],[1,'#e06b4c']]));
    ellipse(head + 4, -75, 8, 4.1, '#2e2945');
    line([[head + 2,-76],[head + 9,-76]], P.neon, 1.5);
    ctx.restore();
  }

  function burst(kind, x, y, force = 0) {
    const count = kind === 'dust' ? 2 : kind === 'victory' ? 38 : kind === 'gameover' ? 26 : 12;
    const color = kind === 'coin' ? P.gold : kind === 'gameover' ? P.coral : kind === 'victory' ? P.neon : '#f0a97c';
    for (let i = 0; i < count && particles.length < 220; i++) {
      const angle = Math.random() * TAU;
      const power = (kind === 'dust' ? 21 : 100) * (.3 + Math.random());
      const life = (.28 + Math.random() * .55) * (kind === 'victory' ? 2 : 1);
      particles.push({ x, y, vx: Math.cos(angle) * power - 32, vy: Math.sin(angle) * power - 23,
        size: 1.5 + Math.random() * 3, life, max: life, color });
    }
    if (!reduced) shake = Math.max(shake, kind === 'gameover' ? 12 : kind === 'land' ? Math.min(5, force / 68) : 0);
  }

  function effects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 145 * dt;
      ctx.globalAlpha = p.life / p.max;
      ellipse(p.x, p.y, p.size, p.size * .75, p.color);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) { popups.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, p.life * 3.4);
      ctx.textAlign = 'center';
      ctx.font = '900 17px system-ui';
      const label = p.combo > 1 ? `+${p.value}  ×${Math.min(p.combo, 5)}` : `+${p.value}`;
      const y = p.y - 66 + p.life * 31;
      ctx.lineWidth = 4;
      ctx.strokeStyle = P.ink;
      ctx.strokeText(label, p.x, y);
      ctx.fillStyle = p.kind === 'airtime' ? P.neon : P.gold;
      ctx.fillText(label, p.x, y);
    }
    ctx.globalAlpha = 1;
  }

  function render(ride, dt) {
    if (!width) return;
    const { state: s, level } = ride;
    const title = s.phase === 'title';
    const portrait = width / height < 1.14;
    if (s.phase !== 'paused') viewClock += dt;
    ctx.setTransform(pixels, 0, 0, pixels, 0, 0);
    sky(title ? viewClock * 23 : camera ?? 0, level.index, title);
    const base = height * (title ? (portrait ? .72 : .8) : (portrait ? .68 : .67));
    if (title) {
      const heroX = portrait ? width * .56 : width * .7;
      const surface = x => ({ y: base - 42 * Math.sin((x - heroX) * .007) + (x - heroX) * .063, solid: true });
      trail([[-70,width+70]], surface, -64, width+64, height + 100);
      const scale = portrait ? 1.4 : 1.78;
      const rideY = surface(heroX).y;
      const bob = reduced ? 0 : Math.sin(viewClock * 3.7) * 2.5;
      ellipse(heroX, rideY + 1, 76 * scale, 8, '#1c152442');
      bike(heroX, rideY - 20 * scale + bob, -.21, viewClock * 2.2, -.13, viewClock * 6, scale);
      return;
    }

    const targetX = s.x - width * (portrait ? .32 : .34);
    const below = groundAt(level, s.x).y;
    const targetY = clamp(s.y + RIDE.wheel - below, -120, 55) * .32 + below;
    camera ??= targetX;
    cameraY ??= targetY;
    camera += (targetX - camera) * Math.min(1, dt * 8);
    cameraY += (targetY - cameraY) * Math.min(1, dt * 4);
    const fxDt = s.phase === 'paused' ? 0 : dt;
    shake *= Math.exp(-fxDt * 11);
    ctx.save();
    ctx.translate(-camera + Math.sin(viewClock * 72) * shake, base - cameraY + Math.cos(viewClock * 85) * shake * .55);
    const strips = [];
    let start = -1000;
    for (const segment of level.segments) {
      if (!segment.gap) continue;
      strips.push([start, segment.x - .001]);
      start = segment.x + segment.width;
    }
    strips.push([start, level.finish + 1400]);
    trail(strips, x => groundAt(level, x), camera - 70, camera + width + 70, height - base + cameraY + 440);
    if (camera < 180) gate(43, groundAt(level, 43).y, false);
    if (level.finish - camera < width + 55) gate(level.finish, groundAt(level, level.finish).y, true);
    level.coins.forEach((item, i) => {
      if (!s.coins.has(i) && item.x > camera - 20 && item.x < camera + width + 20) coin(item.x, item.y, viewClock * 4 + i * .48);
    });
    const ground = groundAt(level, s.x);
    if (ground.solid) ellipse(s.x, ground.y + 2, 41, 5, '#1d142a65');
    dustClock -= fxDt;
    if (s.phase === 'playing' && s.grounded && dustClock <= 0) {
      burst('dust', s.x - 35, s.y + 17);
      dustClock = .046;
    }
    bike(s.x, s.y, s.angle, s.spin, s.lean, viewClock * (7 + s.speed / 44));
    effects(fxDt);
    ctx.restore();
  }

  function onEvent(event) {
    const { kind, x, y, force, value } = event;
    burst(kind, x, y + (kind === 'land' ? 15 : 0), force);
    if (value) popups.push({ ...event, life: 1.05 });
  }

  function reset() {
    camera = cameraY = undefined;
    shake = dustClock = 0;
    particles.length = popups.length = 0;
  }

  resize();
  return { resize, render, onEvent, reset };
}
