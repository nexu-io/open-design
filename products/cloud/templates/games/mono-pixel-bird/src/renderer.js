import { FIELD, FLIGHT, INK } from './config.js';

const { width, height, floor, ceiling } = FIELD;
const BIRD = [
  '........11111......',
  '......11333331.....',
  '.....1333444331....',
  '....133344444431...',
  '....133444441431...',
  '..11334444441431...',
  '113334444444443111.',
  '.113344444444413331',
  '...133344444413111.',
  '....13333333331....',
  '.....112222211.....',
  '.......11111.......',
];
const WINGS = [
  ['...11....', '..1221...', '.123321..', '12333321.', '.1233321.', '..11111..'],
  ['111......', '13211....', '.133211..', '..133321.', '...123321', '....1111.'],
];
const spriteColors = [null, INK.black, INK.steel, '#bdbdb9', INK.white];

function sprite(ctx, rows, x, y, px) {
  rows.forEach((row, iy) => {
    for (let ix = 0; ix < row.length; ix += 1) {
      const color = spriteColors[Number(row[ix])];
      if (color) {
        ctx.fillStyle = color;
        ctx.fillRect(x + ix * px, y + iy * px, px, px);
      }
    }
  });
}

function makeBirdFrame(spread) {
  const frame = document.createElement('canvas');
  frame.width = 19;
  frame.height = 12;
  const pixels = frame.getContext('2d');
  sprite(pixels, BIRD, 0, 0, 1);
  sprite(pixels, WINGS[spread ? 1 : 0], 2, spread ? 6 : 5, 1);
  pixels.fillStyle = '#fff';
  pixels.fillRect(13, 4, 1, 1);
  return frame;
}

function birdSprite(ctx, frame, x, y, size, angle) {
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.rotate(angle);
  ctx.shadowColor = '#000b';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(frame, -9 * size, -6 * size, frame.width * size, frame.height * size);
  ctx.restore();
}

function gradient(ctx, start, end, stops) {
  const ramp = ctx.createLinearGradient(...start, ...end);
  stops.forEach(([at, color]) => ramp.addColorStop(at, color));
  return ramp;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = document.createElement('canvas');
  backdrop.width = width;
  backdrop.height = height;
  const art = backdrop.getContext('2d');
  const photo = new Image();
  const birdFrames = [makeBirdFrame(false), makeBirdFrame(true)];
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let particles = [];
  let popups = [];
  let shake = 0;
  let flash = 0;
  let wing = 0;
  let time = 0;
  let drift = 0;

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(bounds.width * dpr));
    canvas.height = Math.max(1, Math.round(bounds.height * dpr));
  }

  function paintBackdrop() {
    art.fillStyle = gradient(art, [0, 0], [width, height], [[0, '#242427'], [0.55, '#121215'], [1, INK.space]]);
    art.fillRect(0, 0, width, height);
    if (photo.complete && photo.naturalWidth) {
      const scale = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * scale;
      const h = photo.naturalHeight * scale;
      art.save();
      art.filter = 'grayscale(1)';
      art.globalAlpha = 0.85;
      art.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
      art.restore();
    }
    const haze = art.createRadialGradient(180, 218, 15, 180, 238, 380);
    haze.addColorStop(0, '#9a9a9a32');
    haze.addColorStop(0.48, '#8a8a8a0c');
    haze.addColorStop(1, '#0009');
    art.fillStyle = haze;
    art.fillRect(0, 0, width, height);
    art.fillStyle = '#ffffff08';
    for (let y = 0; y < height; y += 4) art.fillRect(0, y, width, 1);
  }
  photo.addEventListener('load', paintBackdrop);
  photo.src = './assets/bg.jpg';
  paintBackdrop();
  resize();
  new ResizeObserver(resize).observe(canvas);

  const pipeMetal = gradient(ctx, [0, 0], [FLIGHT.pipeWidth, 0], [
    [0, '#252527'], [0.13, '#777779'], [0.2, '#cccccb'], [0.26, '#939393'],
    [0.55, '#565659'], [0.82, '#38383a'], [1, '#1d1d20'],
  ]);
  const collar = gradient(ctx, [0, 0], [0, 19], [
    [0, '#eee'], [0.2, '#a4a4a5'], [0.29, '#77777a'], [0.74, '#3b3b3e'], [1, '#222225'],
  ]);

  function pipe(x, edge, upper, finish) {
    const w = FLIGHT.pipeWidth;
    const overhang = FLIGHT.capOverhang;
    const cap = upper ? edge - 19 : edge;
    const start = upper ? ceiling : edge;
    const end = upper ? edge : floor;
    ctx.save();
    ctx.translate(Math.round(x), 0);
    ctx.fillStyle = '#0008';
    ctx.fillRect(6, start, w + 5, end - start);
    ctx.fillStyle = pipeMetal;
    ctx.fillRect(0, start, w, end - start);
    ctx.fillStyle = '#eeeeee64';
    ctx.fillRect(4, start, 1, end - start);
    ctx.fillStyle = '#0006';
    ctx.fillRect(w - 6, start, 5, end - start);
    for (let y = start + 12; y < end - 4; y += 26) {
      ctx.fillRect(10, y, w - 12, 2);
      ctx.fillRect(30, y + 5, 15, 2);
    }
    ctx.translate(0, Math.round(cap));
    ctx.fillStyle = INK.black;
    ctx.fillRect(-overhang, 0, w + overhang * 2, 19);
    ctx.fillStyle = collar;
    ctx.fillRect(1 - overhang, 1, w + overhang * 2 - 2, 16);
    ctx.fillStyle = '#151518';
    ctx.fillRect(4, 6, w - 8, 7);
    for (let i = 0; i < 6; i += 1) {
      ctx.fillStyle = finish || i === 0 || i === 5 ? '#e9e9e7' : '#77777a';
      ctx.fillRect(8 + i * 7, 8, 3, 2);
    }
    ctx.restore();
  }

  function runway() {
    ctx.fillStyle = '#111114';
    ctx.fillRect(0, floor, width, height - floor);
    ctx.fillStyle = '#b7b7b8';
    ctx.fillRect(0, floor, width, 2);
    ctx.fillStyle = '#424245';
    ctx.fillRect(0, floor + 5, width, 10);
    ctx.fillStyle = '#17171a';
    for (let n = -1; n < 19; n += 1) {
      const x = n * 23 - (drift % 23);
      ctx.beginPath();
      ctx.moveTo(x + 7, floor + 5);
      ctx.lineTo(x + 18, floor + 5);
      ctx.lineTo(x + 12, floor + 15);
      ctx.lineTo(x + 1, floor + 15);
      ctx.fill();
    }
    ctx.fillStyle = '#070709aa';
    ctx.fillRect(0, 0, width, ceiling);
    ctx.fillStyle = '#c8c8c84d';
    ctx.fillRect(0, ceiling, width, 1);
  }

  function drawMotes() {
    for (let i = 0; i < 40; i += 1) {
      const lane = (i * 53 + 41) % floor;
      const x = ((i * 109 - drift * (0.12 + (i % 5) * 0.09)) % width + width) % width;
      const size = i % 6 === 0 ? 2 : 1;
      ctx.globalAlpha = 0.17 + (i % 5) * 0.07;
      ctx.fillStyle = INK.white;
      ctx.fillRect(Math.round(x), lane, size, size);
    }
    ctx.globalAlpha = 1;
  }

  function titleArt() {
    const x = 180;
    const y = 167;
    const halo = ctx.createRadialGradient(x, y, 36, x, y, 125);
    halo.addColorStop(0, '#dddddd63');
    halo.addColorStop(0.62, '#aaaaba24');
    halo.addColorStop(1, '#aaaaaa00');
    ctx.fillStyle = halo;
    ctx.fillRect(x - 125, y - 125, 250, 250);
    const disk = gradient(ctx, [x, y - 76], [x, y + 76], [[0, '#636367'], [0.55, '#303035'], [1, '#151518']]);
    ctx.beginPath();
    ctx.arc(x, y, 76, 0, Math.PI * 2);
    ctx.fillStyle = disk;
    ctx.fill();
    ctx.strokeStyle = '#ffffff4f';
    ctx.stroke();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#ffffff12';
    for (let row = y - 72; row < y + 76; row += 5) ctx.fillRect(x - 76, row, 152, 1);
    ctx.restore();
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.22);
    ctx.strokeStyle = '#ffffff50';
    ctx.setLineDash([2, 5]);
    ctx.beginPath();
    ctx.ellipse(0, 0, 117, 34, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = INK.white;
    ctx.fillRect(-105, -3, 4, 4);
    ctx.fillRect(82, 20, 3, 3);
    ctx.restore();
    ctx.fillStyle = '#e4e4e49a';
    for (let i = 0; i < 7; i += 1) {
      const trail = (drift * 0.4 + i * 13) % 90;
      ctx.fillRect(139 - trail, y + 9 + i * 5 - (trail % 7), 3 + i % 3 * 3, 1);
    }
    birdSprite(ctx, birdFrames[Math.sin(time * 13) > 0 ? 1 : 0], x, y + Math.sin(time * 3.1) * 6, 5.4, -0.12);
  }

  function burst(x, y, count, energy, life) {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const force = energy * (0.25 + Math.random() * 0.75);
      particles.push({
        x, y, dx: Math.cos(angle) * force, dy: Math.sin(angle) * force,
        size: 1 + Math.random() * 3, life, maxLife: life,
      });
    }
  }

  function event(type, x, y, combo) {
    switch (type) {
      case 'reset':
        particles = [];
        popups = [];
        flash = shake = wing = drift = 0;
        break;
      case 'flap':
        wing = 0.17;
        if (!reduceMotion) burst(x - 11, y + 4, 6, 46, 0.3);
        break;
      case 'point':
      case 'perfect':
        if (!reduceMotion) burst(x + 3, y, type === 'perfect' ? 15 : 7, 105, 0.55);
        popups.push({ x: x + 13, y: y - 14, text: combo ? (combo > 1 ? `PERFECT ×${combo}` : 'PERFECT +1') : '+1', life: 0.85 });
        break;
      case 'crash':
        if (!reduceMotion) {
          burst(x, y, 27, 190, 0.62);
          shake = 7;
          flash = 0.22;
        }
        break;
      case 'clear':
        if (!reduceMotion) burst(x, y, 32, 195, 0.8);
        break;
    }
  }

  function effects(dt) {
    for (const dot of particles) {
      dot.life -= dt;
      dot.x += dot.dx * dt;
      dot.y += dot.dy * dt;
      dot.dy += dt * 120;
      ctx.globalAlpha = Math.max(0, dot.life / dot.maxLife);
      ctx.fillStyle = dot.size > 2.4 ? INK.white : INK.silver;
      ctx.fillRect(Math.round(dot.x), Math.round(dot.y), Math.ceil(dot.size), Math.ceil(dot.size));
    }
    particles = particles.filter((dot) => dot.life > 0);
    ctx.font = '900 11px monospace';
    ctx.fillStyle = INK.white;
    ctx.shadowColor = INK.black;
    ctx.shadowBlur = 5;
    for (const popup of popups) {
      popup.life -= dt;
      if (!reduceMotion) popup.y -= dt * 26;
      ctx.globalAlpha = Math.max(0, Math.min(1, popup.life * 3));
      ctx.fillText(popup.text, popup.x, popup.y);
    }
    popups = popups.filter((popup) => popup.life > 0);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  function draw(run, dt) {
    if (run.phase === 'paused') dt = 0;
    if (!reduceMotion) time += dt;
    if (run.phase === 'playing') drift = run.tick * FLIGHT.step * run.stage.speed;
    if (run.phase === 'title' && !reduceMotion) drift += 36 * dt;
    wing = Math.max(0, wing - dt);
    shake = Math.max(0, shake - dt * 31);
    flash = Math.max(0, flash - dt * 1.5);
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(backdrop, 0, 0);
    ctx.save();
    if (shake > 0) ctx.translate(Math.sin(time * 121) * shake, Math.cos(time * 85) * shake * 0.6);
    drawMotes();
    runway();

    if (run.phase === 'title') {
      titleArt();
    } else {
      run.gates.forEach((gate, index) => {
        if (gate.x > width + 10 || gate.x + FLIGHT.pipeWidth < -10) return;
        const finish = index === run.gates.length - 1;
        pipe(gate.x, gate.center - run.stage.gap / 2, true, finish);
        pipe(gate.x, gate.center + run.stage.gap / 2, false, finish);
      });
      if (run.phase !== 'gameover') {
        const angle = Math.max(-0.32, Math.min(0.75, run.bird.vy * 0.0015));
        birdSprite(ctx, birdFrames[wing > 0.045 ? 1 : 0], run.bird.x, run.bird.y, 2, angle);
      }
    }
    effects(dt);
    ctx.restore();
    if (flash > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${flash})`;
      ctx.fillRect(0, 0, width, height);
    }
  }
  return { draw, event };
}
