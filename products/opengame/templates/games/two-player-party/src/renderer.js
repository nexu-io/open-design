import { ARENA_WIDTH as WIDTH, LANES, PALETTE } from './config.js';
import { angleDistance } from './game.js';

const FULL = Math.PI * 2;
const INK = '#081326';
const GOLD = '#ffc977';

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const backdropCtx = backdrop.getContext('2d');
  const image = new Image();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const motes = Array.from({ length: 36 }, (_, i) => ({ x: (i * 97.31) % WIDTH, y: (i * .617) % 1, speed: 7 + (i % 6) * 3, size: .7 + (i % 3) * .55 }));
  const particles = [];
  const pops = [];
  const flashes = [0, 0];
  let shake = 0;
  let height = 700;
  let scale = 1;
  let dirty = true;
  let lastTime = 0;
  let eventTime = 0;
  image.onload = () => { dirty = true; };
  image.src = './assets/bg.jpg';

  function resize() {
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(box.width * dpr);
    const h = Math.round(box.height * dpr);
    if (canvas.width === w && canvas.height === h && !dirty) return;
    canvas.width = backdrop.width = w;
    canvas.height = backdrop.height = h;
    scale = w / WIDTH;
    height = h / scale;
    bakeBackground();
    dirty = false;
  }

  function bakeBackground() {
    const bg = backdropCtx;
    bg.setTransform(scale, 0, 0, scale, 0, 0);
    const gradient = bg.createLinearGradient(0, 0, WIDTH, height);
    gradient.addColorStop(0, '#111e35');
    gradient.addColorStop(.52, '#253e56');
    gradient.addColorStop(1, '#080f20');
    bg.fillStyle = gradient;
    bg.fillRect(0, 0, WIDTH, height);
    if (image.naturalWidth) {
      const fit = Math.max(WIDTH / image.naturalWidth, height / image.naturalHeight);
      const w = image.naturalWidth * fit;
      const h = image.naturalHeight * fit;
      bg.globalAlpha = .32;
      bg.drawImage(image, (WIDTH - w) / 2, (height - h) / 2, w, h);
      bg.globalAlpha = 1;
    }
    const veil = bg.createLinearGradient(0, 0, 0, height);
    veil.addColorStop(0, '#081020ed');
    veil.addColorStop(.45, '#0b20376e');
    veil.addColorStop(.68, '#101f3782');
    veil.addColorStop(1, '#070d1ef5');
    bg.fillStyle = veil;
    bg.fillRect(0, 0, WIDTH, height);
    bg.strokeStyle = '#b4d9ff16';
    bg.lineWidth = 1;
    bg.strokeRect(9.5, 9.5, WIDTH - 19, height - 19);
    for (let y = 54; y < height - 26; y += 24) {
      bg.fillStyle = y % 48 === 6 ? '#9bc8ed48' : '#9bc8ed2b';
      bg.fillRect(11, y, 4, 1);
      bg.fillRect(WIDTH - 15, y, 4, 1);
    }
  }

  function box(x, y, w, h, radius, color, edge) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = color;
    ctx.fill();
    if (edge) {
      ctx.strokeStyle = edge;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function disc(x, y, radius, color) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, FULL);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function arc(x, y, radius, from, to, color, width = 1) {
    ctx.beginPath();
    ctx.arc(x, y, radius, from, to);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function label(words, x, y, size, color, weight = 850) {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(words, x, y);
  }

  function glow(x, y, radius, color, strength = '36') {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color + strength);
    gradient.addColorStop(1, color + '00');
    disc(x, y, radius, gradient);
  }

  function glyph(type, r, color) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = r * .10;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    if (type === 'spark') {
      ctx.moveTo(r * .07, -r * .49); ctx.lineTo(-r * .33, r * .04); ctx.lineTo(-r * .04, r * .04);
      ctx.lineTo(-r * .10, r * .49); ctx.lineTo(r * .34, -r * .11); ctx.lineTo(r * .05, -r * .11);
      ctx.closePath(); ctx.fill();
    } else if (type === 'cross') {
      ctx.moveTo(-r * .25, -r * .25); ctx.lineTo(r * .25, r * .25);
      ctx.moveTo(r * .25, -r * .25); ctx.lineTo(-r * .25, r * .25); ctx.stroke();
    } else if (type === 'up') {
      ctx.moveTo(-r * .29, r * .05); ctx.lineTo(0, -r * .24); ctx.lineTo(r * .29, r * .05);
      ctx.moveTo(0, -r * .24); ctx.lineTo(0, r * .31); ctx.stroke();
    } else if (type === 'check') {
      ctx.moveTo(-r * .29, 0); ctx.lineTo(-r * .08, r * .22); ctx.lineTo(r * .31, -r * .24); ctx.stroke();
    } else {
      ctx.moveTo(0, -r * .37); ctx.lineTo(r * .37, 0); ctx.lineTo(0, r * .37); ctx.lineTo(-r * .37, 0);
      ctx.closePath(); ctx.stroke();
    }
  }

  function puck(x, y, r, palette, type, tilt = 0, power = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(1, .87);
    ctx.shadowColor = '#020512';
    ctx.shadowBlur = r * .31;
    ctx.shadowOffsetY = r * .24;
    disc(0, r * .12, r, palette.dark);
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    const metal = ctx.createLinearGradient(0, -r, 0, r);
    metal.addColorStop(0, palette.light);
    metal.addColorStop(.33, palette.bright);
    metal.addColorStop(.69, palette.dark);
    metal.addColorStop(1, palette.base);
    disc(0, 0, r, metal);
    disc(0, 0, r * .91, INK);
    const face = ctx.createLinearGradient(-r * .46, -r, r * .4, r);
    face.addColorStop(0, palette.light);
    face.addColorStop(.27, palette.bright);
    face.addColorStop(.70, palette.base);
    face.addColorStop(1, palette.dark);
    disc(0, 0, r * .80, face);
    arc(0, 0, r * .70, Math.PI * 1.08, Math.PI * 1.79, '#ffffffaf', Math.max(1, r * .035));
    arc(0, 0, r * .75, .17, 1.66, '#0611265c', Math.max(1, r * .03));
    if (power > 0) disc(0, 0, r * .79, `rgba(255,255,255,${power * .35})`);
    glyph(type, r, INK);
    ctx.restore();
  }

  function titleArt(t, state) {
    const short = height < 400;
    const x = short ? 96 : WIDTH / 2;
    const y = height * (short ? .73 : .48);
    const size = Math.min(short ? .64 : 1, height / 755);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    glow(-77, -14, 139, PALETTE[0].glow, '45');
    glow(80, 14, 139, PALETTE[1].glow, '50');
    ctx.save();
    ctx.scale(1, .68);
    disc(0, 0, 139, '#071326a9');
    arc(0, 0, 173, 0, FULL, '#9ac8ef30');
    arc(0, 0, 139, 0, FULL, '#c5e4ff57', 2);
    arc(0, 0, 122, 0, FULL, '#8fc1de24');
    ctx.setLineDash([2, 7]);
    arc(0, 0, 154, 0, FULL, '#d4efff64', 2);
    ctx.setLineDash([]);
    arc(0, 0, 139, -2.9 + t * .22, -1.65 + t * .22, PALETTE[0].bright, 3.5);
    arc(0, 0, 139, .22 + t * .22, 1.45 + t * .22, PALETTE[1].bright, 3.5);
    ctx.restore();
    const sway = Math.sin(t * 2.2) * 5;
    puck(-84, -13 + sway, 62, PALETTE[0], 'spark', -.20, .15);
    puck(84, 13 - sway, 62, PALETTE[1], 'diamond', .18, .10);
    ctx.save();
    ctx.rotate(-.19);
    box(-22, -18, 44, 36, 9, '#111d32', '#a2c0d59c');
    label('VS', 0, 0, 17, '#f0f6ff', 950);
    ctx.restore();
    if (!short) {
      label('P1', -84, 76, 12, PALETTE[0].light, 900);
      label(state.mode === 'bot' ? 'BOT' : 'P2', 84, 76, 12, PALETTE[1].light, 900);
    }
    ctx.restore();
  }

  function playfield(t, state) {
    const top = height * .30;
    const bottom = height * .84;
    const laneW = WIDTH * .41;
    for (let side = 0; side < 2; side++) {
      const x = LANES[side];
      const color = PALETTE[side];
      const floor = ctx.createLinearGradient(0, top, 0, bottom);
      floor.addColorStop(0, '#101e3379');
      floor.addColorStop(.64, '#0c1729e0');
      floor.addColorStop(1, color.dark + 'ce');
      box(x - laneW / 2, top, laneW, bottom - top, 18, floor, color.glow + '4a');
      ctx.save();
      ctx.clip();
      glow(x, height * .59, 117, color.glow, flashes[side] > 0 ? '58' : '2a');
      ctx.beginPath();
      for (let dx = -68; dx <= 68; dx += 17) {
        ctx.moveTo(x + dx * .65, top);
        ctx.lineTo(x + dx * 1.45, bottom);
      }
      for (let i = 0; i < 11; i++) {
        const y = top + (bottom - top) * (i / 11) ** 1.25;
        ctx.moveTo(x - laneW / 2, y);
        ctx.lineTo(x + laneW / 2, y);
      }
      ctx.lineWidth = 1;
      ctx.strokeStyle = color.bright + '17';
      ctx.stroke();
      ctx.restore();
      for (let i = 0; i < 3; i++) box(x - 16 + i * 12, bottom - 12, 8, 2, 1, color.bright + '79');
    }
    ctx.setLineDash([4, 10]);
    ctx.lineDashOffset = t * -14;
    ctx.beginPath();
    ctx.moveTo(WIDTH / 2, top + 10);
    ctx.lineTo(WIDTH / 2, bottom - 10);
    ctx.lineWidth = 1;
    ctx.strokeStyle = state.overtime ? GOLD : '#d1e6ff84';
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function reflexField(state, y, t) {
    const signal = state.countdown > 0 ? 'wait' : state.signal;
    const ready = signal === 'go';
    const fake = signal === 'false';
    const resolved = signal === 'hit';
    const color = ready ? PALETTE[0].bright : fake ? PALETTE[1].bright : GOLD;
    const beaconY = height * .47;
    glow(WIDTH / 2, beaconY, 72, color, ready ? 'a3' : '35');
    box(WIDTH / 2 - 52, beaconY - 21, 104, 42, 16, '#091526', color + 'a0');
    label(ready ? 'GO!' : fake ? 'FAKE' : resolved ? 'LOCKED' : 'WAIT', WIDTH / 2, beaconY, 18, color, 950);
    state.players.forEach((lane, side) => {
      const x = LANES[side];
      const blocked = state.blocked[side];
      puck(x, y + 20, 47, PALETTE[side], blocked ? 'cross' : 'spark', 0, ready ? .29 + .14 * Math.sin(t * 9) : flashes[side]);
      label(blocked ? 'EARLY' : 'REFLEX PAD', x, y + 80, 10, blocked ? GOLD : PALETTE[side].light);
    });
  }

  function burstField(state, y) {
    state.players.forEach((lane, side) => {
      const x = LANES[side];
      const color = PALETTE[side];
      arc(x, y, 61, -.5 * Math.PI, 1.5 * Math.PI, color.dark, 8);
      if (lane.heat > 0) arc(x, y, 61, -.5 * Math.PI, (-.5 + lane.heat * 2) * Math.PI, lane.heat > .71 ? GOLD : color.bright, 8);
      puck(x, y, 48, color, lane.lock ? 'cross' : 'spark', 0, flashes[side]);
      label(lane.lock ? 'COOLING' : `${Math.round(lane.heat * 100)}% HEAT`, x, y + 80, 10, lane.lock ? GOLD : color.light);
    });
  }

  function orbitField(state, stage, y) {
    state.players.forEach((lane, side) => {
      const x = LANES[side];
      const color = PALETTE[side];
      const inside = angleDistance(lane.angle, lane.target) <= stage.window;
      disc(x, y, 56, '#0a1527');
      arc(x, y, 45, 0, FULL, color.dark, 4);
      arc(x, y, 56, 0, FULL, color.bright + '54');
      arc(x, y, 45, lane.target - stage.window, lane.target + stage.window, inside ? '#f2fff8' : color.bright, 10);
      const dotX = x + Math.cos(lane.angle) * 45;
      const dotY = y + Math.sin(lane.angle) * 45;
      glow(dotX, dotY, 24, color.glow, 'b0');
      disc(dotX, dotY, 6, color.light);
      puck(x, y, 27, color, inside ? 'check' : 'diamond', 0, flashes[side]);
      label(inside ? 'TAP NOW' : 'HIT THE ARC', x, y + 77, 10, color.light);
    });
  }

  function reboundField(state, stage, y) {
    const floor = y + 48;
    state.players.forEach((lane, side) => {
      const x = LANES[side];
      const color = PALETTE[side];
      box(x - 60, floor - 1, 120, 3, 1, color.bright + 'c0');
      box(x - 54, floor + 3, 108, 12, 4, color.dark);
      ctx.save();
      ctx.translate(x, floor + 2);
      ctx.scale(1, .24);
      disc(0, 0, 30 - lane.z * .15, '#020611a0');
      ctx.restore();
      for (const block of state.obstacles) {
        const offset = (block.remaining / stage.travel) * 145;
        const trackY = floor - offset;
        const size = 1 - Math.max(0, offset) / 260;
        const width = 48 * size;
        const tall = 20 * size;
        box(x - width / 2, trackY - tall, width, tall, 4, '#b94652', '#ffd79a');
        box(x - width / 2 + 3, trackY - tall + 2, width - 6, 4, 2, GOLD);
        for (const stripe of [-9, 0, 9]) box(x + stripe * size - 1, trackY - tall * .53, 3 * size, tall * .33, 1, '#542441');
      }
      puck(x, floor - 23 - lane.z, 29, color, 'up', 0, flashes[side]);
      label('JUMP PAD', x, floor + 30, 10, color.light);
    });
  }

  function playArt(t, state, stage) {
    playfield(t, state);
    const y = height * .635;
    if (stage.game === 'reflex') reflexField(state, y, t);
    if (stage.game === 'burst') burstField(state, y);
    if (stage.game === 'orbit') orbitField(state, stage, y);
    if (stage.game === 'rebound') reboundField(state, stage, y);
  }

  function event({ type, side, label: words }) {
    if (side < 0 || (type !== 'point' && type !== 'miss' && type !== 'jump')) return;
    const win = type === 'point';
    const color = win || type === 'jump' ? PALETTE[side].bright : GOLD;
    const x = LANES[side];
    const y = height * .61;
    flashes[side] = win ? 1 : .6;
    if (words) pops.push({ x, y: y - 36, text: words, color, at: eventTime });
    if (reducedMotion.matches) return;
    shake = Math.max(shake, win ? 3 : type === 'miss' ? 1.8 : 0);
    const count = win ? 18 : 8;
    for (let i = 0; i < count; i++) {
      const theta = FULL * (i + Math.random()) / count;
      const speed = 55 + Math.random() * 120;
      particles.push({ x, y, vx: Math.cos(theta) * speed, vy: Math.sin(theta) * speed - 24, color, life: .28 + Math.random() * .41, size: 1 + Math.random() * 3 });
    }
  }

  function drawEffects(dt, clock) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += dt * 115;
      ctx.globalAlpha = Math.min(1, p.life * 3.5);
      box(p.x, p.y, p.size, p.size, 1, p.color);
    }
    for (let i = pops.length - 1; i >= 0; i--) {
      const p = pops[i];
      const age = clock - p.at;
      if (age >= .8) { pops.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, (.8 - age) * 3.7);
      const y = p.y - (reducedMotion.matches ? 0 : age * 53);
      ctx.shadowColor = '#061020';
      ctx.shadowBlur = 9;
      label(p.text, p.x, y, p.text.length > 3 ? 13 : 25, p.color, 950);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }

  function render(clock, state, stage) {
    if (dirty) resize();
    const dt = Math.min(.05, Math.max(0, clock - lastTime));
    lastTime = eventTime = clock;
    const t = reducedMotion.matches ? 0 : clock;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(backdrop, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.save();
    if (shake > 0) {
      ctx.translate(Math.sin(t * 103) * shake, Math.cos(t * 85) * shake * .7);
      shake = Math.max(0, shake - dt * 24);
    }
    for (const mote of motes) {
      const y = (height + (mote.y * height - t * mote.speed) % height) % height;
      const color = mote.x < WIDTH / 2 ? PALETTE[0].glow : PALETTE[1].glow;
      disc(mote.x + Math.sin(t + mote.x) * 9, y, mote.size, color + '6f');
    }
    if (state.phase === 'title') titleArt(t, state);
    else playArt(t, state, stage);
    drawEffects(dt, clock);
    ctx.restore();
    for (let side = 0; side < 2; side++) flashes[side] = Math.max(0, flashes[side] - dt * 3);
  }

  function clear() {
    particles.length = pops.length = 0;
    flashes.fill(0);
    shake = 0;
  }

  resize();
  return { render, resize, event, clear };
}
