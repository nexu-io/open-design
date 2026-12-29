import { ART, clamp, mix } from './config.js';
import { surfaceAt } from './game.js';

export function createRenderer(canvas) {
  const c = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const labels = [];
  let width = 0;
  let height = 0;
  let scale = 1;
  let camera = 0;
  let cameraY = 0;
  let clock = 0;
  let shake = 0;
  let exhaustTime = 0;
  let lastPhase;
  let lastIndex;

  function gradient(y, bottom, colors) {
    const paint = c.createLinearGradient(0, y, 0, bottom);
    colors.forEach((color, i) => paint.addColorStop(i / (colors.length - 1), color));
    return paint;
  }

  function shape(points, fill) {
    c.fillStyle = fill;
    c.beginPath();
    points.forEach(([x, y], index) => index ? c.lineTo(x, y) : c.moveTo(x, y));
    c.closePath();
    c.fill();
  }

  function line(points, stroke, weight) {
    c.strokeStyle = stroke;
    c.lineWidth = weight;
    c.beginPath();
    points.forEach(([x, y], index) => index ? c.lineTo(x, y) : c.moveTo(x, y));
    c.stroke();
  }

  function ellipse(x, y, rx, ry, fill) {
    c.fillStyle = fill;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    c.fill();
  }

  function sky(viewWidth, viewHeight) {
    c.fillStyle = gradient(0, viewHeight, ART.sky);
    c.fillRect(0, 0, viewWidth, viewHeight);
    if (background.complete && background.naturalWidth) {
      const cover = Math.max(viewWidth / background.width, viewHeight / background.height);
      const w = background.width * cover;
      const h = background.height * cover;
      c.drawImage(background, (viewWidth - w) / 2, (viewHeight - h) / 2, w, h);
    }
    c.fillStyle = gradient(0, viewHeight, ['#17193596', '#28213e05', '#3b263e38']);
    c.fillRect(0, 0, viewWidth, viewHeight);
    for (let i = 0; i < 35; i++) {
      const x = ((i * 379.3 - camera * 0.035) % viewWidth + viewWidth) % viewWidth;
      const y = ((i * 183.7) % 450) + Math.cos(i + clock * 0.6) * 9;
      c.globalAlpha = 0.12 + (1 + Math.sin(clock * 1.8 + i)) * 0.13;
      ellipse(x, y, i % 7 === 0 ? 2.3 : 1.2, 1.2, ART.flare);
    }
    c.globalAlpha = 1;
  }

  function landscape(viewWidth, viewHeight, horizon) {
    for (let layer = 0; layer < 3; layer++) {
      const base = horizon + 18 + layer * 42;
      const step = 215 + layer * 25;
      const drift = camera * (0.11 + layer * 0.13);
      const start = Math.floor(drift / step) - 1;
      const profile = [];
      for (let j = start; j < start + Math.ceil(viewWidth / step) + 3; j++) {
        const x = j * step - drift;
        const top = base - 48 - (0.5 + Math.sin(j * 2.7 + layer) * 0.5) * (73 - layer * 8);
        profile.push([x, base + 17], [x + 61, top + 14], [x + 93, top],
          [x + 122, top + 1], [x + 142, top + 22], [x + step - 28, base + 12]);
      }
      const fill = gradient(base - 140, base + 145, [ART.ridge[layer], '#292640']);
      shape([...profile, [viewWidth + step, viewHeight + 190], [-step, viewHeight + 190]], fill);
      c.globalAlpha = 0.22 - layer * 0.05;
      line(profile, ART.rose, 1.5);
      c.globalAlpha = 1;
    }
  }

  function runway(run, seed, limit) {
    const left = run[0][0];
    const right = run.at(-1)[0];
    if (right < camera - 70 || left > limit + 70) return;
    const low = Math.max(...run.map(point => point[1])) + 250;
    const high = Math.min(...run.map(point => point[1]));
    shape([...run, [right - 37, low], [left + 34, low]], gradient(high, low, ART.stone));
    c.save();
    c.beginPath();
    [...run, [right - 37, low], [left + 34, low]].forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
    c.closePath();
    c.clip();
    for (let x = Math.max(left + 16, Math.floor((camera - 100) / 85) * 85); x < Math.min(right, limit + 120); x += 85) {
      const y = surfaceAt(run, x)?.y ?? high;
      const shift = 19 + Math.sin(x + seed) * 22;
      shape([[x, y + 20], [x + 56, y + 22], [x + 115 + shift, low], [x + 68, low]], '#b694a411');
      line([[x + 18, y + 54], [x + 54, y + 82], [x + 95, y + 85]], '#b89eac24', 1.5);
    }
    c.restore();
    line(run.map(([x, y]) => [x, y + 10]), '#222536', 17);
    line(run.map(([x, y]) => [x, y + 14]), '#b37568', 2);
    line(run, '#f8d2a1', 5);
    line(run.map(([x, y]) => [x, y - 2]), '#fff0c5', 1);
    for (let x = Math.max(left + 23, Math.ceil((camera - 50 - left) / 53) * 53 + left + 23); x < Math.min(right - 15, limit + 50); x += 53) {
      const floor = surfaceAt(run, x);
      c.save();
      c.translate(x, floor.y + 9);
      c.rotate(Math.atan(floor.slope));
      c.fillStyle = '#f5aa72';
      c.fillRect(0, 0, 15, 2);
      c.restore();
    }
    for (const x of [left + 9, right - 9]) {
      const y = surfaceAt(run, x).y;
      ellipse(x, y - 4, 7, 3, ART.rose);
      ellipse(x, y - 6, 4, 2, ART.flare);
    }
  }

  function ring(x, y, index) {
    const bob = Math.sin(clock * 3.1 + index) * 4;
    c.save();
    c.translate(x, y + bob);
    c.rotate(-0.22);
    const pulse = 0.94 + Math.sin(clock * 3 + index) * 0.07;
    c.scale(pulse, pulse);
    ellipse(0, 0, 29, 37, '#ffc07123');
    c.shadowColor = ART.gold;
    c.shadowBlur = 13;
    c.strokeStyle = ART.gold;
    c.lineWidth = 4;
    c.beginPath();
    c.ellipse(0, 0, 16, 24, 0, 0, Math.PI * 2);
    c.stroke();
    c.shadowBlur = 0;
    c.strokeStyle = ART.flare;
    c.lineWidth = 1.2;
    c.beginPath();
    c.ellipse(-2, 0, 13, 21, 0, 1.13, 4.65);
    c.stroke();
    shape([[0,-8],[5,0],[0,8],[-5,0]], ART.flare);
    c.restore();
  }

  function gate(x, y) {
    c.save();
    c.translate(x, y);
    shape([[-25,0],[-22,-9],[23,-9],[29,0]], '#e29866');
    for (const side of [-1, 1]) {
      const x = side * 39;
      shape([[x - 6,1],[x - 3,-105],[x + 9,-105],[x + 8,1]], gradient(-105, 0, ['#ac92aa', '#35334c']));
      line([[x + 1,-4],[x + 3,-97]], ART.mint, 2);
    }
    shape([[-53,-93],[-47,-122],[45,-122],[53,-93]], gradient(-122, -93, ['#515072', '#252540']));
    line([[-48,-95],[48,-95]], ART.mint, 2);
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 2; j++) {
        c.fillStyle = (i + j) % 2 ? '#25344c' : '#b5f5e1';
        c.fillRect(-32 + i * 8, -115 + j * 8, 8, 8);
      }
    }
    c.restore();
  }

  function launchMarks(run) {
    const end = run.at(-1)[0];
    c.save();
    for (let i = 0; i < 3; i++) {
      const x = end - 49 + i * 13;
      const y = surfaceAt(run, x).y - 13;
      c.globalAlpha = 0.33 + i * 0.14 + Math.sin(clock * 7 - i) * 0.12;
      line([[x - 4, y - 5], [x + 2, y], [x - 4, y + 5]], ART.flare, 2);
    }
    c.restore();
  }

  function wheel(x, rotation) {
    c.save();
    c.translate(x, -12);
    ellipse(0, 1, 13.4, 13.2, '#111529');
    ellipse(0, 0, 11.5, 11.5, gradient(-12, 12, ['#727087', '#3b3a52', '#202137']));
    c.rotate(rotation);
    for (let i = 0; i < 8; i++) {
      line([[9,-2], [11,-3]], '#232538', 1.6);
      c.rotate(Math.PI / 4);
    }
    ellipse(0, 0, 6.1, 6.1, '#111d31');
    ellipse(0, 0, 4.6, 4.6, '#a1ced1');
    line([[-3,0],[3,0]], '#3a566d', 1.3);
    c.restore();
  }

  function carArt(x, y, pitch, size, spin, thrust) {
    c.save();
    c.translate(x, y - 9 * size);
    c.rotate(pitch);
    c.scale(size, size);
    c.translate(0, 9);
    if (thrust > 0.03) {
      const plume = (28 + Math.sin(clock * 54) * 5) * thrust;
      c.shadowColor = ART.gold;
      c.shadowBlur = 12;
      shape([[-37,-29],[-44 - plume,-35],[-35 - plume * 1.8,-22],[-44 - plume * 0.64,-17],[-37,-18]], '#fa8357b8');
      shape([[-39,-28],[-45 - plume,-23],[-39,-19]], ART.gold);
      shape([[-39,-26],[-44 - plume * 0.52,-23],[-39,-21]], ART.flare);
      c.shadowBlur = 0;
    }
    shape([[-33,-32],[-47,-30],[-48,-18],[-29,-16]], gradient(-32, -16, ['#8ba6b9', '#32364e']));
    line([[-44,-31],[-45,-18]], '#a5e7dc', 2.5);
    shape([[-38,-19],[-35,-33],[-15,-38],[-4,-57],[13,-59],[29,-54],[38,-37],
      [52,-32],[57,-24],[53,-11],[28,-8],[-27,-8]], '#151a2e');
    shape([[-35,-20],[-32,-31],[-13,-36],[-2,-53],[14,-55],[28,-51],[36,-35],
      [49,-30],[54,-25],[50,-14],[27,-11],[-27,-11]], gradient(-55, -10, ['#fff0ae', '#ffaa54', '#f37c50','#a63446']));
    shape([[-7,-36],[2,-50],[15,-52],[26,-48],[32,-36]], gradient(-52, -34, ['#b8ffff','#4a8ca6','#273352']));
    shape([[3,-48],[15,-50],[21,-48],[8,-37],[-3,-37]], '#d4fff83d');
    line([[-27,-30],[-13,-33],[35,-33],[48,-28]], '#ffebad', 1.7);
    shape([[-25,-26],[7,-27],[12,-22],[-25,-20]], '#ffdd8d');
    shape([[7,-27],[13,-27],[18,-22],[13,-22]], '#ffe9a6');
    shape([[40,-26],[52,-25],[50,-21],[41,-22]], '#fff7c4');
    shape([[-35,-26],[-30,-25],[-30,-21],[-37,-22]], '#ff9d82');
    wheel(-23, spin);
    wheel(36, spin);
    c.restore();
  }

  function burst(x, y, count, speed, color, bias = 0) {
    if (particles.length > 220) return;
    for (let i = 0; i < (reduced.matches ? Math.ceil(count / 3) : count); i++) {
      const angle = Math.random() * Math.PI * 2;
      const power = (0.22 + Math.random() * 0.78) * speed;
      const life = 0.25 + Math.random() * 0.54;
      particles.push({ x, y, vx: Math.cos(angle) * power + bias, vy: Math.sin(angle) * power,
        life, max: life, size: 1.8 + Math.random() * 4.2, color });
    }
  }

  function effects(events) {
    for (const event of events) {
      switch (event.type) {
        case 'launch':
        case 'burst':
          burst(event.x - 29, event.y - 21, 23, 200, ART.gold, -180);
          burst(event.x - 29, event.y - 21, 12, 139, ART.flare, -90);
          shake = Math.max(shake, event.type === 'burst' ? 7 : 4);
          break;
        case 'land':
          burst(event.x, event.y, 14, 105, '#f4b49b', -66);
          shake = Math.max(shake, Math.min(6, event.impact * 0.011));
          break;
        case 'crash':
          burst(event.x, event.y - 25, 35, 230, ART.rose);
          shake = 15;
          break;
        case 'ring':
        case 'finish':
          burst(event.x, event.y, event.type === 'finish' ? 54 : 23, 190, ART.mint);
          break;
      }
      if (event.text) labels.push({ ...event, life: 1.25 });
    }
  }

  function drawEffects(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 130 * dt;
      c.globalAlpha = p.life / p.max;
      line([[p.x - p.vx * 0.03, p.y - p.vy * 0.03], [p.x, p.y]], p.color, p.size);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= dt;
      if (label.life <= 0) {
        labels.splice(i, 1);
        continue;
      }
      c.globalAlpha = Math.min(1, label.life * 3);
      c.font = 'italic 900 24px system-ui';
      c.textAlign = 'center';
      c.lineJoin = 'round';
      c.lineWidth = 5;
      c.strokeStyle = '#22213be6';
      c.fillStyle = label.type === 'combo' ? ART.gold : ART.mint;
      const y = label.y - 27 - (1.25 - label.life) * 55;
      c.strokeText(label.text, label.x, y);
      c.fillText(label.text, label.x, y);
    }
    c.globalAlpha = 1;
  }

  function draw(s, dt, events) {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (w !== width || h !== height) {
      canvas.width = width = w;
      canvas.height = height = h;
    }
    const title = s.phase === 'title';
    const portrait = width / height < 1;
    scale = portrait ? width / (title ? 710 : 765) : Math.min(width / 1150, height / 720);
    const vw = width / scale;
    const vh = height / scale;
    const groundAnchor = Math.min(vh * (portrait ? 0.64 : 0.72), vh - 150);
    const targetCamera = title ? 0 : s.car.x - vw * (portrait ? 0.25 : 0.28);
    const targetY = title ? 0 : Math.min(s.car.y + 65, 550) - groundAnchor;
    if (lastIndex !== s.index || (s.phase === 'playing' && events.some(e => e.type === 'start')) || title !== (lastPhase === 'title')) {
      camera = targetCamera;
      cameraY = targetY;
      particles.length = 0;
      labels.length = 0;
      shake = 0;
    }
    const visualDt = s.phase === 'paused' ? 0 : dt;
    camera = mix(camera, targetCamera, Math.min(1, visualDt * 6));
    cameraY = mix(cameraY, targetY, Math.min(1, visualDt * 4));
    clock += reduced.matches ? visualDt * 0.25 : visualDt;
    lastIndex = s.index;
    lastPhase = s.phase;

    c.setTransform(scale, 0, 0, scale, 0, 0);
    sky(vw, vh);
    landscape(vw, vh, groundAnchor);
    if (title) {
      const lineY = portrait ? vh * 0.43 : vh * 0.73;
      const carX = vw * (portrait ? 0.57 : 0.73);
      const carY = lineY - (portrait ? 52 : 48) + Math.sin(clock * 3.2) * 10;
      const size = portrait ? 2.72 : 2.82;
      runway([[vw * (portrait ? -0.04 : 0.36), lineY + 48], [vw * 0.54, lineY + 18],
        [vw * 0.69, lineY - 3], [vw * 0.84, lineY - 35], [vw + 80, lineY - 35]], s.index, vw);
      ellipse(carX + 4, lineY - 7, 84, 10, '#241b385e');
      c.save();
      c.translate(carX - 60, carY - 50);
      for (let i = 0; i < 17; i++) {
        const drift = (clock * (110 + i * 3) + i * 43) % 390;
        const y = drift * 0.23 + Math.sin(i * 6.1) * 28;
        c.globalAlpha = (1 - drift / 390) * 0.46;
        line([[-drift, y], [-drift - 14 - i * 2, y + 3]], i % 3 ? ART.gold : ART.flare, 1 + i % 3);
      }
      c.restore();
      carArt(carX, carY, -0.24 + Math.sin(clock * 2) * 0.03, size, clock * 5, 0.88);
      return;
    }

    effects(events);
    shake = Math.max(0, shake - visualDt * 36);
    const vibration = reduced.matches ? 0 : shake;
    c.save();
    c.translate(-camera + Math.sin(clock * 77) * vibration, -cameraY + Math.cos(clock * 89) * vibration * 0.58);
    const limit = camera + vw;
    for (let i = 0; i < s.level.runs.length; i++) {
      const run = s.level.runs[i];
      runway(run, i + s.index, limit);
      const end = run.at(-1)[0];
      if (i < s.level.runs.length - 1 && end > camera && end < limit + 50) launchMarks(run);
    }
    s.level.rings.forEach(([x, y], index) => {
      if (!s.rings[index] && x > camera - 50 && x < limit + 50) ring(x, y, index);
    });
    const finish = s.level.finish;
    if (finish > camera - 70 && finish < limit + 70) gate(finish, surfaceAt(s.level.runs.at(-1), finish).y);

    const car = s.car;
    const roof = s.level.runs.map(run => surfaceAt(run, car.x)).find(Boolean);
    if (roof && roof.y >= car.y - 2) {
      const height = Math.max(0, roof.y - car.y);
      ellipse(car.x + 5, roof.y + 2, 48 + height * 0.08, 6, `rgba(18,17,33,${0.47 / (1 + height * 0.016)})`);
    }
    const power = car.ground === -1 ? (car.airBurst ? 0.36 : 0.7) : s.charge * 0.72 + 0.1;
    if (s.phase === 'playing') {
      exhaustTime += visualDt;
      if (exhaustTime > 0.029) {
        exhaustTime = 0;
        burst(car.x - 36, car.y - 24, 1, 34 + power * 70, power > 0.4 ? ART.gold : '#e6ac95', -95);
      }
    }
    drawEffects(visualDt);
    if (s.phase !== 'gameover') carArt(car.x, car.y, car.pitch, 1, car.x * 0.085, power);
    c.restore();
  }

  return { draw };
}
