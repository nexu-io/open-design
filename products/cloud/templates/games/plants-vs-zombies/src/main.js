import { bootstrapGameSdk } from './sdk.js';
import { COLS, HEIGHT, ROWS, SEEDS, STAGES, TILE, WIDTH } from './config.js';
import { Garden, runSelfTests } from './game.js';
import { drawCardIcon, Renderer, tileAt } from './renderer.js';
import { GardenAudio } from './audio.js';

const element = id => document.getElementById(id);
const game = new Garden();
const canvas = element('garden');
const renderer = new Renderer(canvas);
const audio = new GardenAudio();
const stageButtons = [];
const cards = new Map();
const keys = Object.keys(SEEDS);
const number = new Intl.NumberFormat('en');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let hover = null;
let keyboardTile = { row: 2, col: 0 };
let visualTime = 0;
let lastTime = performance.now();
let lastPhase;
let lastStage;


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = Object.freeze({
  getState: () => __omStateObj(game.phase),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction: dispatch,
  runSelfTests,
});

const guide = 'Collect sunlight. Pick a seed, then tap a bed.';
const overlays = {
  paused: { kicker: 'Adventure paused', heading: 'Take a breather', copy: 'Your garden is right where you left it.', action: 'resume', button: 'Resume' },
  gameover: { kicker: 'Stage ended', heading: 'Overrun', action: 'restart', button: 'Try again' },
  victory: { kicker: 'Stage clear', heading: 'Garden saved!', action: 'next_level', button: 'Next stage' },
};

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function buildControls() {
  STAGES.forEach((stage, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = 'select_stage';
    button.dataset.stage = index;
    button.textContent = String(index + 1).padStart(2, '0');
    button.title = stage.name;
    button.setAttribute('aria-label', 'Stage ' + (index + 1) + ', ' + stage.name);
    element('stage-buttons').append(button);
    stageButtons.push(button);
  });
  [...keys, 'shovel'].forEach((seed, index) => {
    const config = SEEDS[seed];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'seed';
    button.dataset.action = config ? 'select_seed' : 'shovel';
    button.dataset.seed = seed;
    button.title = config ? config.tip + ' · ' + (index + 1) : 'Remove a planted defender · S';
    button.setAttribute('aria-label', config ? config.name + ', ' + config.cost + ' sunlight. ' + config.tip : 'Shovel. Remove a defender');
    const name = document.createElement('span');
    name.className = 'seed-name';
    name.textContent = config?.name ?? 'Shovel';
    const icon = document.createElement('canvas');
    icon.width = 96;
    icon.height = 96;
    icon.setAttribute('aria-hidden', 'true');
    drawCardIcon(icon, seed);
    const price = document.createElement('span');
    price.className = 'seed-price';
    price.textContent = config?.cost ?? 'Remove';
    const cooldown = document.createElement('i');
    cooldown.className = 'cooldown';
    cooldown.setAttribute('aria-hidden', 'true');
    button.append(name, icon, price, cooldown);
    element('seed-bar').append(button);
    cards.set(seed, button);
  });
}

function syncScreen() {
  const stage = STAGES[game.stage];
  const title = game.phase === 'title';
  const overlay = overlays[game.phase];
  if (game.stage !== lastStage) {
    renderer.previewStage = game.stage;
    setText(element('stage-name'), stage.name);
    setText(element('field-stage'), 'Adventure · ' + String(game.stage + 1).padStart(2, '0'));
    setText(element('field-name'), stage.name);
    stageButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === game.stage)));
    element('wave-track').replaceChildren(...stage.waves.map(() => document.createElement('i')));
    lastStage = game.stage;
  }
  if (game.phase === lastPhase) return;
  element('title-screen').hidden = !title;
  element('game-hud').hidden = title;
  element('game-hud').inert = Boolean(overlay);
  element('overlay').hidden = !overlay;
  canvas.inert = title || Boolean(overlay);
  if (overlay) {
    const final = game.stage === STAGES.length - 1 && game.phase === 'victory';
    setText(element('overlay-kicker'), final ? 'Adventure complete' : overlay.kicker);
    setText(element('overlay-heading'), final ? 'Yard reclaimed!' : overlay.heading);
    setText(element('overlay-copy'), overlay.copy ?? (stage.name + ' · ' + number.format(game.score) + ' points'));
    const primary = element('overlay-primary');
    primary.dataset.action = final ? 'title' : overlay.action;
    setText(primary, final ? 'Choose a stage' : overlay.button);
    element('overlay-restart').hidden = overlay.action === 'restart';
    element('overlay-title').hidden = final;
    primary.focus({ preventScroll: true });
  } else if (title && lastPhase) {
    element('play').focus({ preventScroll: true });
  } else if (!title) {
    canvas.focus({ preventScroll: true });
  }
  lastPhase = game.phase;
}

function syncHud() {
  if (game.phase === 'title') return;
  const stats = game.stats();
  setText(element('balance'), String(stats.sun));
  setText(element('score'), number.format(stats.score));
  setText(element('wave-count'), stats.wave ? 'Wave ' + stats.wave + ' / ' + stats.totalWaves : 'Get ready');
  setText(element('wave-clock'), game.waveDelay > 0 ? 'In ' + Math.ceil(game.waveDelay) + 's' : '');
  for (const [index, marker] of [...element('wave-track').children].entries()) {
    marker.dataset.status = index < stats.wave - 1 || game.phase === 'victory' ? 'done' : index === stats.wave - 1 ? 'current' : 'waiting';
  }
  for (const [seed, card] of cards) {
    const config = SEEDS[seed];
    card.setAttribute('aria-pressed', String(game.selected === seed));
    if (!config) continue;
    card.classList.toggle('blunt', game.sun < config.cost);
    card.style.setProperty('--cooldown', game.cooldowns[seed] / config.cooldown);
  }
  const selected = SEEDS[game.selected];
  const hint = selected ? selected.name + ' · ' + (game.sun < selected.cost ? 'Collect more sunlight.' :
    game.cooldowns[game.selected] > 0 ? 'Packet recharging.' : selected.tip + '. Choose an open bed.') :
    game.selected === 'shovel' ? 'Choose a planted bed to clear it.' : guide;
  setText(element('game-tip'), hint);
}

function tap(x, y) {
  if (game.phase !== 'playing' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  const id = renderer.findSun(game, x, y, visualTime);
  if (id !== null) return dispatch({ type: 'collect_sun', id });
  const tile = tileAt(x, y);
  if (!tile) return false;
  keyboardTile = tile;
  return game.selected !== null && dispatch({ type: 'tile', ...tile });
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (type === 'tap') return tap(action.x, action.y);
  if (type === 'mute') {
    const muted = audio.toggle();
    const button = element('mute');
    button.setAttribute('aria-pressed', String(muted));
    setText(button, muted ? 'Sound off' : 'Sound on');
    return true;
  }
  if (type === 'collect_sun' && action?.id == null) {
    const sorted = [...game.suns].sort((a, b) => {
      const distance = sun => Math.abs(sun.row - keyboardTile.row) + Math.abs(sun.x / TILE - keyboardTile.col);
      return distance(a) - distance(b);
    });
    action = { type, id: sorted[0]?.id };
  }
  const accepted = game.action(action);
  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(type)) {
    hover = null;
    keyboardTile = { row: 2, col: 0 };
    renderer.reset();
  }
  if (type === 'resume') lastTime = performance.now();
  syncScreen();
  syncHud();
  return true;
}

function pointer(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) * WIDTH / bounds.width, y: (event.clientY - bounds.top) * HEIGHT / bounds.height };
}

document.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  audio.unlock();
  const { action: type, stage, seed } = button.dataset;
  dispatch({ type, stage: Number(stage), seed });
});
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  audio.unlock();
  const { x, y } = pointer(event);
  tap(x, y);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerType === 'touch' || game.phase !== 'playing') return;
  const { x, y } = pointer(event);
  hover = tileAt(x, y);
  canvas.style.cursor = renderer.findSun(game, x, y, visualTime) !== null ? 'pointer' : hover ? 'crosshair' : 'default';
});
canvas.addEventListener('pointerleave', () => { hover = null; });
document.addEventListener('keydown', event => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === 'Escape') {
    if (game.selected && game.phase === 'playing') dispatch('cancel');
    else dispatch(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing') return;
  const key = event.key.toLowerCase();
  const seed = keys[Number(key) - 1];
  if (seed || key === 's' || key === 'c' || key === 'p') {
    audio.unlock();
    if (seed) dispatch({ type: 'select_seed', seed });
    else dispatch({ s: 'shovel', c: 'collect_sun', p: 'pause' }[key]);
    return;
  }
  if (event.target !== canvas) return;
  const moves = { arrowup: [-1, 0], arrowdown: [1, 0], arrowleft: [0, -1], arrowright: [0, 1] };
  if (Object.hasOwn(moves, key)) {
    event.preventDefault();
    const [dr, dc] = moves[key];
    keyboardTile = {
      row: Math.max(0, Math.min(ROWS - 1, keyboardTile.row + dr)),
      col: Math.max(0, Math.min(COLS - 1, keyboardTile.col + dc)),
    };
    hover = keyboardTile;
  } else if (key === 'enter' || key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (game.selected !== null) dispatch({ type: 'tile', ...keyboardTile });
  }
});
document.addEventListener('visibilitychange', () => {
  lastTime = performance.now();
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});

function resize() {
  const viewport = element('viewport');
  const scale = Math.min(viewport.clientWidth / WIDTH, viewport.clientHeight / HEIGHT);
  element('stage').style.setProperty('--game-scale', String(scale));
  const resolution = Math.min(2, scale * (window.devicePixelRatio || 1));
  canvas.width = Math.max(1, Math.round(WIDTH * resolution));
  canvas.height = Math.max(1, Math.round(HEIGHT * resolution));
  renderer.draw(game, visualTime, hover);
}

function frame(now) {
  const dt = Math.max(0, Math.min(0.05, (now - lastTime) / 1000));
  lastTime = now;
  const paused = game.phase === 'paused';
  if (!paused) visualTime += dt;
  game.step(dt);
  const events = game.drainEvents();
  renderer.ingest(events, visualTime);
  for (const event of events) audio.play(event.type);
  if (!paused) renderer.update(dt);
  syncScreen();
  syncHud();
  renderer.draw(game, reduced.matches && game.phase === 'title' ? 0 : visualTime, paused ? null : hover);
  requestAnimationFrame(frame);
}

buildControls();
syncScreen();
syncHud();
resize();
window.addEventListener('resize', resize);
requestAnimationFrame(frame);
bootstrapGameSdk('plants-vs-zombies');
