import { bootstrapGameSdk } from './sdk.js';
import { FIELD, GUNS, RULES, STAGES } from './config.js';
import { advance, buy, canMerge, createGame, mergeFirstPair, move, priceFor, runSelfTests } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const ids = ['game', 'field', 'sound', 'pause', 'title-screen', 'stage', 'threat', 'play', 'hud',
  'mission-id', 'mission-name', 'score', 'credits', 'health-meter', 'wave', 'remaining', 'wave-call',
  'buy', 'cost', 'armory-status', 'outcome', 'outcome-label', 'outcome-title', 'outcome-detail',
  'continue', 'replay', 'menu', 'announcement'];
const ui = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
const audio = createAudio();
const canvas = ui.field;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const format = new Intl.NumberFormat('en-US');
const numberFor = stage => String(stage + 1).padStart(2, '0');
let game = createGame();
let renderer;
let pointer = null;
let keyboardCell = 0;
let keyboardFrom = null;
let previousTime;
let beforePause = null;
let lastDisplayedPhase;
let animationTime = 0;

window.__omGame = Object.freeze({
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.heroX, z: FIELD.heroY } },
      phase: phases[game.phase], result: game.result,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.stage + 1, stageCount: STAGES.length, tick: game.tick,
      wave: game.wave + 1, waveCount: STAGES[game.stage].waves.length, health: game.health,
      credits: game.credits, kills: game.kills, combo: game.combo, bestCombo: game.bestCombo,
      merges: game.merges, weapons: game.slots.filter(Boolean).length,
      highestTier: Math.max(0, ...game.slots.map(gun => gun ? gun.tier + 1 : 0)),
      enemies: game.enemies.length, elapsed: game.elapsed,
    };
  },
  sendAction,
  runSelfTests,
});

function clearInput() {
  const id = pointer?.id;
  pointer = null;
  keyboardFrom = null;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function load(stage, phase) {
  if (!Number.isInteger(stage) || !STAGES[stage]) return false;
  clearInput();
  game = createGame(stage);
  game.phase = phase;
  keyboardCell = 0;
  beforePause = null;
  ui.stage.value = String(stage + 1);
  renderer?.reset();
  if (phase === 'playing') audio.play({ type: 'start' });
  sync();
  return true;
}

// The host uses one-based stage numbers and zero-based armory cell indices.
function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  const stage = request?.level === undefined ? game.stage : request.level - 1;
  let applied;
  switch (request?.type) {
    case 'start': return load(stage, 'playing');
    case 'restart': return load(game.stage, 'playing');
    case 'next_level': return load(game.stage + 1, 'playing');
    case 'select_stage': return load(stage, 'title');
    case 'title': return load(game.stage, 'title');
    case 'pause':
      if (game.phase !== 'playing') return false;
      beforePause = document.activeElement;
      clearInput();
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      sync();
      (beforePause?.isConnected && !beforePause.hidden ? beforePause : ui.pause).focus({ preventScroll: true });
      beforePause = null;
      return true;
    case 'buy':
    case 'buy_weapon':
      applied = buy(game);
      break;
    case 'merge':
      if (request.from === undefined && request.to === undefined) applied = mergeFirstPair(game);
      else applied = canMerge(game, request.from, request.to) && move(game, request.from, request.to);
      break;
    case 'move':
      applied = move(game, request.from, request.to);
      break;
    default: return false;
  }
  if (applied === false) return false;
  consumeEvents();
  sync();
  return true;
}

function copy(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function announce(message) { copy(ui.announcement, message); }

function consumeEvents() {
  for (const event of game.events) {
    renderer?.emit(event);
    audio.play(event);
    if (event.type === 'merge') announce(`Tier ${event.tier + 1} ${event.name} created.`);
    if (event.type === 'buy') announce('Scout purchased.');
    if (event.type === 'wave') announce(`Wave ${game.wave + 1}. ${event.bonus} supply credits earned.`);
    if (event.type === 'breach') announce(`Base hit. ${game.health} integrity remaining.`);
  }
  game.events.length = 0;
}

function sync() {
  const { phase } = game;
  const stage = STAGES[game.stage];
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const finished = !title && !playing && !paused;
  const phaseChanged = lastDisplayedPhase !== phase;
  if (phaseChanged) {
    ui.game.dataset.phase = phase;
    ui['title-screen'].hidden = !title;
    ui.hud.hidden = title;
    ui.hud.inert = !playing;
    ui.pause.hidden = !playing;
    ui.outcome.hidden = title || playing;
    canvas.tabIndex = playing ? 0 : -1;
    if (finished || paused) {
      clearInput();
      const last = game.stage === STAGES.length - 1;
      copy(ui['outcome-label'], paused ? `STAGE ${numberFor(game.stage)}` : won ? 'MISSION COMPLETE' : 'MISSION FAILED');
      copy(ui['outcome-title'], paused ? 'Paused' : won ? (last ? 'Campaign cleared' : 'Sector secured') : 'Base breached');
      copy(ui['outcome-detail'], paused ? stage.name : `${format.format(game.score)} score · ${game.kills} intercepted`);
      copy(ui.continue, paused ? 'RESUME' : won && !last ? 'NEXT STAGE' : won ? 'STAGE SELECT' : 'RETRY STAGE');
      ui.replay.hidden = !won || last;
      ui.menu.hidden = won && last;
      ui.continue.focus({ preventScroll: true });
    } else if (lastDisplayedPhase) {
      (title ? ui.play : ui.pause).focus({ preventScroll: true });
    }
    lastDisplayedPhase = phase;
  }

  if (title) {
    copy(ui.threat, `${stage.threat} threat`);
    return;
  }
  const wave = stage.waves[game.wave];
  const remaining = game.enemies.length + wave.slice(game.cursor).replaceAll(' ', '').length;
  copy(ui['mission-id'], `STAGE ${numberFor(game.stage)}`);
  copy(ui['mission-name'], stage.name);
  copy(ui.score, format.format(game.score));
  copy(ui.credits, game.credits);
  copy(ui.wave, `WAVE ${game.wave + 1} / ${stage.waves.length}`);
  copy(ui.remaining, `${remaining} INCOMING`);
  const health = String(game.health);
  const meter = ui['health-meter'];
  if (meter.getAttribute('aria-valuenow') !== health) meter.setAttribute('aria-valuenow', health);
  meter.toggleAttribute('data-low', game.health <= 3);
  meter.firstElementChild.style.width = `${game.health / RULES.baseHealth * 100}%`;
  copy(ui['wave-call'], playing && !game.cursor ? `WAVE ${game.wave + 1} IN ${Math.max(1, Math.ceil(game.spawnIn))}` : '');
  const cost = priceFor(game);
  const full = game.slots.every(Boolean);
  const missing = Math.max(0, cost - game.credits);
  ui.buy.disabled = !playing || full || missing > 0;
  copy(ui.cost, `${cost} CR`);
  copy(ui['armory-status'], full ? 'Armory full. Merge to make room.' : missing ? `Earn ${missing} more credits to buy a Scout.` : 'Each equipped weapon fires automatically.');
}

function point(event) {
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * FIELD.width / rect.width;
  const y = (event.clientY - rect.top) * FIELD.height / rect.height;
  const { x: left, y: top, w, h, gap, cols, rows } = FIELD.grid;
  const col = Math.floor((x - left) / (w + gap));
  const row = Math.floor((y - top) / (h + gap));
  const isCell = col >= 0 && col < cols && row >= 0 && row < rows &&
    (x - left) % (w + gap) <= w && (y - top) % (h + gap) <= h;
  return { x, y, to: isCell ? row * cols + col : null };
}

function relocate(from, to) {
  if (to === null || from === to) return;
  if (!sendAction({ type: 'move', from, to })) announce('Move to an empty cell or match the weapon tiers.');
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer?.id !== undefined || event.button !== 0) return;
  const at = point(event);
  if (at.to === null || !game.slots[at.to]) return;
  audio.unlock();
  keyboardFrom = null;
  pointer = { ...at, from: at.to, id: event.pointerId, dragging: false };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const at = point(event);
  if (!pointer.dragging && Math.hypot(at.x - pointer.x, at.y - pointer.y) < 5) return;
  Object.assign(pointer, at, { dragging: true });
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const { from } = pointer;
  const { to } = point(event);
  clearInput();
  relocate(from, to);
});
canvas.addEventListener('lostpointercapture', event => {
  if (pointer?.id === event.pointerId) clearInput();
});

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || pointer) return;
  const { cols, rows } = FIELD.grid;
  const col = keyboardCell % cols;
  const offsets = { ArrowLeft: col > 0 ? -1 : 0, ArrowRight: col < cols - 1 ? 1 : 0, ArrowUp: -cols, ArrowDown: cols };
  if (Object.hasOwn(offsets, event.key)) {
    event.preventDefault();
    keyboardCell = Math.max(0, Math.min(cols * rows - 1, keyboardCell + offsets[event.key]));
    const gun = game.slots[keyboardCell];
    announce(`Cell ${keyboardCell + 1}, ${gun ? `tier ${gun.tier + 1} ${GUNS[gun.tier].name}` : 'empty'}.`);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (keyboardFrom === null) {
      if (game.slots[keyboardCell]) {
        keyboardFrom = keyboardCell;
        announce(`Weapon selected in cell ${keyboardCell + 1}.`);
      }
    } else {
      relocate(keyboardFrom, keyboardCell);
      keyboardFrom = null;
    }
  }
});
canvas.addEventListener('blur', () => { keyboardFrom = null; });

STAGES.forEach((stage, index) => {
  const option = document.createElement('option');
  option.value = String(index + 1);
  option.textContent = `${numberFor(index)}  ·  ${stage.name}`;
  ui.stage.append(option);
});
ui.stage.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(ui.stage.value) }));
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
ui.play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
ui.buy.addEventListener('click', () => { audio.unlock(); sendAction('buy'); });
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.replay.addEventListener('click', () => sendAction('restart'));
ui.menu.addEventListener('click', () => sendAction('title'));
ui.continue.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') sendAction('restart');
  else if (!sendAction('next_level')) sendAction('title');
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (keyboardFrom !== null || pointer) clearInput();
    else if (game.phase === 'paused') sendAction('resume');
    else if (game.phase === 'playing') sendAction('pause');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
  previousTime = undefined;
});

function resize() {
  const rect = canvas.getBoundingClientRect();
  const resolution = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(rect.width * resolution));
  const height = Math.max(1, Math.round(rect.height * resolution));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.max(0, Math.min(.033, (now - previousTime) / 1000));
  previousTime = now;
  if (game.phase !== 'paused') animationTime += dt;
  if (game.phase === 'playing') {
    advance(game, dt);
    consumeEvents();
    sync();
  }
  const selection = canvas.matches(':focus-visible') && game.phase === 'playing'
    ? { from: keyboardFrom, to: keyboardCell, keyboard: true }
    : null;
  renderer.draw(game, game.phase === 'title' ? animationTime : game.elapsed, game.phase === 'paused' ? 0 : dt, pointer ?? selection, reducedMotion.matches);
  requestAnimationFrame(frame);
}

renderer = createRenderer(canvas);
new ResizeObserver(resize).observe(canvas);
resize();
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('all-star-gunner');
