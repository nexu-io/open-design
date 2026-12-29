import { BOARD, PALETTE as P, RULES, trayX } from './config.js';
import { isOpen } from './game.js';

const { width: W, height: H } = BOARD;
const sans = 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
const serif = 'Georgia, "Songti SC", "STSong", serif';
const motes = Array.from({ length: 26 }, (_, i) => ({
  x: (i * 137.51) % W, y: (i * 73.3) % H, radius: 0.7 + (i % 5) * .32,
}));

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = new Image();
  background.src = './assets/bg.jpg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const particles = [];
  const popups = [];
  const flights = [];
  let time = 0;
  let shake = 0;
  let reject = null;
  let lastWidth = 0;
  let lastHeight = 0;
  let viewScale = 1;

  function rounded(x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function oval(x, y, rx, ry, color, rotation = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function gradient(y, h, colors) {
    const fill = ctx.createLinearGradient(0, y, 0, y + h);
    colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
    return fill;
  }

  function label(value, x, y, size, color, family = sans, weight = 700) {
    ctx.font = `${weight} ${size}px ${family}`;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x, y);
  }

  function leaf(x, y, angle, color, size = 8) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(size * .73, -size, size * 2, -size * .25);
    ctx.quadraticCurveTo(size, size * .43, 0, 0);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  function sparkle(x, y, radius, color) {
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.quadraticCurveTo(x + 1, y - 1, x + radius, y);
    ctx.quadraticCurveTo(x + 1, y + 1, x, y + radius);
    ctx.quadraticCurveTo(x - 1, y + 1, x - radius, y);
    ctx.quadraticCurveTo(x - 1, y - 1, x, y - radius);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function scenery(title) {
    ctx.fillStyle = gradient(0, H, ['#a5d9dd', '#e7edc4', '#8fb76a']);
    ctx.fillRect(0, 0, W, H);
    if (background.complete && background.naturalWidth) {
      const scale = Math.max(W / background.naturalWidth, H / background.naturalHeight);
      const width = background.naturalWidth * scale;
      const height = background.naturalHeight * scale;
      ctx.drawImage(background, (W - width) / 2, (H - height) / 2, width, height);
    }
    ctx.fillStyle = gradient(0, H, title
      ? ['#fff6d761', '#fff0c100', '#163c2985']
      : ['#fffae291', '#fff7d53b', '#335a4366']);
    ctx.fillRect(0, 0, W, H);

    for (const mote of motes) {
      const y = (mote.y + H - (time * (6 + mote.radius * 2)) % H) % H;
      const x = mote.x + Math.sin(time * .55 + mote.y) * 12;
      const opacity = .24 + .22 * Math.sin(time * 1.4 + mote.x);
      oval(x, y, mote.radius, mote.radius, `rgba(255,252,208,${opacity})`);
    }
  }

  function tileFace(char, x, y, options = {}) {
    const { layer = 0, open = true, scale = 1, active = false, amber = false } = options;
    const w = BOARD.tileWidth;
    const h = BOARD.tileHeight;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const edge = amber ? P.amber : P.edge[Math.min(layer, P.edge.length - 1)];
    if (open) { ctx.shadowColor = '#29483f56'; ctx.shadowBlur = 9; ctx.shadowOffsetY = 4; }
    rounded(-w / 2, -h / 2 + 3, w, h + 3, 9, edge);
    ctx.shadowColor = 'transparent';
    const face = open
      ? (amber ? ['#fff6ce', '#f9dea2', '#edb561'] : ['#fffef2', '#fff1bc', '#efdc96'])
      : P.blocked;
    rounded(-w / 2, -h / 2, w, h, 9, gradient(-h / 2, h, face));
    ctx.lineWidth = 1;
    rounded(-w / 2 + 2.5, -h / 2 + 2.5, w - 5, h - 5, 7, null, open ? '#fffceb' : '#eef0c152');
    if (open) {
      rounded(-w / 2 + 6, -h / 2 + 4, w - 12, 5, 3, '#fffef4ae');
      leaf(-w / 2 + 6, h / 2 - 6, -.55, amber ? '#bf7d46' : '#8c985d', 3.1);
      oval(w / 2 - 8, h / 2 - 8, 1.7, 1.7, amber ? '#d89c54' : '#adb477');
    }
    label(char, 0, 1, 29, open ? P.ink : '#4d6045', serif, 750);
    if (active) {
      ctx.lineWidth = 2.4;
      ctx.shadowColor = '#ffe161';
      ctx.shadowBlur = 13;
      rounded(-w / 2 - 2, -h / 2 - 2, w + 4, h + 8, 10, null, '#f4a748');
    }
    ctx.restore();
  }

  function sheep() {
    const bob = Math.sin(time * 2) * 4;
    ctx.save();
    ctx.translate(195, 374 + bob);
    const halo = ctx.createRadialGradient(0, -9, 15, 0, -9, 121);
    halo.addColorStop(0, '#fff5c7b5');
    halo.addColorStop(1, '#fff8ce00');
    oval(0, -9, 121, 121, halo);
    oval(0, 61, 70, 13, '#4a725b32');
    for (const x of [-34, 34]) {
      rounded(x - 7, 33, 14, 23, 6, P.darkJade);
      oval(x + 1, 53, 10, 6, '#224c3b');
    }
    oval(-52, -16, 25, 12, '#b38052', -.42);
    oval(52, -16, 25, 12, '#b38052', .42);
    oval(-54, -17, 19, 7, '#e5b277', -.42);
    oval(54, -17, 19, 7, '#e5b277', .42);
    const wool = gradient(-70, 112, ['#ffffec', '#fff2c4', '#e0b977']);
    ctx.shadowColor = '#355f4940';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 7;
    oval(0, -7, 60, 51, wool);
    ctx.shadowColor = 'transparent';
    for (const [x, y, r] of [[-48, -25, 18], [-37, -42, 23], [-17, -53, 20], [6, -55, 23], [31, -45, 21], [49, -30, 17], [49, 18, 15], [-48, 20, 16]]) {
      oval(x, y, r, r, wool);
    }
    oval(0, 5, 36, 31, gradient(-27, 60, ['#eecd94', '#f6d6a1', '#d5a169']));
    oval(0, -24, 26, 11, '#fff9d9', -.1);
    const blink = time % 5.1 > 4.92;
    for (const x of [-13, 13]) {
      oval(x, 0, 3.4, blink ? 1 : 4.3, '#343d2b');
      if (!blink) oval(x + .9, -1.1, 1, 1, '#fff6d9');
      oval(x * 1.57, 9, 5, 2.8, '#d78b74aa');
    }
    ctx.strokeStyle = '#79563d';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-5, 10);
    ctx.quadraticCurveTo(0, 17, 5, 10);
    ctx.stroke();
    ctx.restore();

    for (const side of [-1, 1]) {
      const x = 195 + side * 95;
      leaf(x, 422, side < 0 ? -1.1 : -1.95, '#5c9164', 14);
      leaf(x - side * 8, 420, side < 0 ? -2.35 : -.55, '#a7b765', 10);
      sparkle(x - side * 13, 349 + bob, 8, '#fff6bf');
      sparkle(x + side * 9, 387 - bob, 5, '#fff5ca');
    }
    Array.from('画龙点睛').forEach((char, i) => {
      ctx.save();
      ctx.translate(108 + i * 58, 482 + Math.abs(i - 1.5) * 8 + bob * .45);
      ctx.rotate((i - 1.5) * .105);
      tileFace(char, 0, 0, { scale: 1.02, amber: i === 3 });
      ctx.restore();
    });
  }

  function boardFixture(game) {
    ctx.save();
    ctx.shadowColor = '#2b583f30';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 10;
    rounded(15, 244, 360, 362, 28, gradient(244, 362, ['#fffbe6bb', '#e4e9bfb0', '#d5dfae8a']));
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 1;
    rounded(22, 251, 346, 348, 23, null, '#fff8dfb0');
    for (const x of [33, W - 33]) {
      for (const y of [263, 586]) sparkle(x, y, 4, '#708e5d91');
    }
    label(`${game.tiles.filter(tile => tile.status === 'board').length} TILES LEFT`, 195, 590, 10, '#386047', sans, 790);
    ctx.restore();
  }

  function tray(game) {
    const danger = game.tray.length >= RULES.capacity - 1;
    const y = BOARD.trayY;
    const edge = danger ? '#773f37' : '#153e33';
    ctx.save();
    ctx.shadowBlur = 17;
    ctx.shadowOffsetY = 7;
    ctx.shadowColor = '#28433755';
    rounded(22, y - 46, W - 44, 85, 21, edge);
    ctx.shadowColor = 'transparent';
    rounded(22, y - 47, W - 44, 80, 21, gradient(y - 47, 80, danger
      ? ['#a5624a', '#793f39'] : ['#498468', '#255847', '#245344']), '#fff8d067');
    label(`TRAY   ${game.tray.length} / ${RULES.capacity}`, 195, y - 32, 10, P.cream, sans, 800);
    for (let i = 0; i < RULES.capacity; i++) {
      const x = trayX(i);
      rounded(x - 19, y - 22, 38, 46, 7, '#122f2a70', '#fbf2c32b');
      if (game.tray[i] === undefined) oval(x, y + 1, 1.8, 1.8, '#f4e9b76e');
      const tile = game.tiles[game.tray[i]];
      if (tile && !flights.some(flight => flight.id === tile.id && flight.destination === 'tray')) {
        tileFace(tile.char, x, y, { scale: .66, amber: true });
      }
    }
    ctx.restore();
  }

  function drawEffects() {
    for (const flight of flights) {
      const t = Math.min(1, flight.age / flight.life);
      const ease = 1 - (1 - t) ** 3;
      const x = flight.x + (flight.endX - flight.x) * ease;
      const y = flight.y + (flight.endY - flight.y) * ease - Math.sin(t * Math.PI) * 23;
      ctx.save();
      if (flight.destination === 'burst') ctx.globalAlpha = 1 - t * t;
      tileFace(flight.char, x, y, { scale: flight.scale + (flight.endScale - flight.scale) * ease, amber: true });
      ctx.restore();
    }
    for (const particle of particles) {
      ctx.globalAlpha = 1 - particle.age / particle.life;
      if (particle.petal) leaf(particle.x, particle.y, particle.age * 5, particle.color, particle.size);
      else sparkle(particle.x, particle.y, particle.size, particle.color);
    }
    for (const popup of popups) {
      const y = popup.y - popup.age * 37;
      ctx.globalAlpha = Math.min(1, (popup.life - popup.age) * 4);
      rounded(107, y - 34, 176, 62, 17, '#174d40eb', '#f8d882cc');
      label(popup.word, 195, y - 11, 22, P.paper, serif, 750);
      label(`+${popup.points}${popup.combo > 1 ? `   ·   CHAIN ×${popup.combo}` : ''}`, 195, y + 13, 11, P.gold, sans, 810);
    }
    ctx.globalAlpha = 1;
  }

  function render(game, dt) {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const h = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (w !== lastWidth || h !== lastHeight) {
      canvas.width = lastWidth = w;
      canvas.height = lastHeight = h;
      viewScale = Math.min(w / W, h / H);
    }
    const xOffset = (w - W * viewScale) / 2;
    const yOffset = (h - H * viewScale) / 2;
    ctx.setTransform(viewScale, 0, 0, viewScale, xOffset, yOffset);
    const moving = reducedMotion ? 0 : dt;
    time += moving;
    const effectTime = game.phase === 'paused' ? 0 : dt;
    shake = Math.max(0, shake - effectTime * 34);
    if (reject) {
      reject.life -= effectTime;
      if (reject.life <= 0) reject = null;
    }
    for (const collection of [particles, flights, popups]) {
      for (let i = collection.length - 1; i >= 0; i--) {
        const effect = collection[i];
        effect.age += effectTime;
        if (effect.age >= effect.life) collection.splice(i, 1);
      }
    }
    for (const particle of particles) {
      particle.x += particle.vx * effectTime;
      particle.y += particle.vy * effectTime;
      particle.vy += 145 * effectTime;
    }
    scenery(game.phase === 'ready');
    if (game.phase === 'ready') {
      sheep();
      return;
    }
    ctx.save();
    if (shake > 0 && !reducedMotion) ctx.translate(Math.sin(time * 104) * shake, Math.cos(time * 91) * shake * .42);
    boardFixture(game);
    for (const tile of game.tiles) {
      if (tile.status !== 'board') continue;
      const open = isOpen(game, tile);
      const wobble = reject?.id === tile.id && !reducedMotion ? Math.sin(time * 75) * reject.life * 12 : 0;
      const active = game.focus === tile.id || game.hint === tile.id ||
        (game.level === 0 && !game.moves && tile.id === game.route[0]);
      tileFace(tile.char, tile.x + wobble, tile.y, { layer: tile.layer, open, active, amber: active });
    }
    tray(game);
    ctx.restore();
    drawEffects();
  }

  function launch(tile, index) {
    if (reducedMotion) return;
    flights.push({ id: tile.id, char: tile.char, x: tile.x, y: tile.y, endX: trayX(index),
      endY: BOARD.trayY, scale: 1, endScale: .66, age: 0, life: .18, destination: 'tray' });
  }

  function burst(effect, game) {
    // Only the newest match may own the prominent score popup.
    popups.length = 0;
    popups.push({ word: effect.word.text, points: effect.points, combo: effect.combo, y: 610, age: 0, life: 1.2 });
    if (reducedMotion) return;
    shake = 4.5;
    for (const [i, char] of Array.from(effect.word.text).entries()) {
      const x = trayX(effect.slots[i]);
      const y = BOARD.trayY;
      flights.push({ char, x, y, endX: x + (i - 1.5) * 23, endY: y - 44,
        scale: .66, endScale: .38, age: 0, life: .38, destination: 'burst' });
      for (let k = 0; k < 10; k++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 47 + Math.random() * 108;
        particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 32,
          color: [P.gold, P.paper, '#87c59b', '#e9a654'][k % 4], size: 1.8 + Math.random() * 3.8,
          age: 0, life: .35 + Math.random() * .55, petal: k % 3 === 0 });
      }
    }
    // Compaction can shift pending characters to different slots.
    for (let i = flights.length - 1; i >= 0; i--) {
      const flight = flights[i];
      if (flight.destination !== 'tray') continue;
      const index = game.tray.indexOf(flight.id);
      if (index < 0) flights.splice(i, 1);
      else flight.endX = trayX(index);
    }
  }

  return {
    render,
    launch,
    burst,
    reject(tile) { reject = { id: tile.id, life: .24 }; },
    clearFlight(id) {
      const index = flights.findIndex(flight => flight.id === id);
      if (index >= 0) flights.splice(index, 1);
    },
    reset() { particles.length = popups.length = flights.length = 0; shake = 0; reject = null; },
    toBoard(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const scale = Math.min(rect.width / W, rect.height / H);
      return { x: (clientX - rect.left - (rect.width - W * scale) / 2) / scale,
        y: (clientY - rect.top - (rect.height - H * scale) / 2) / scale };
    },
  };
}
