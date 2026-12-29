import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { COLORS, STAGES, WIDTH, HEIGHT } from './config.js';
import { Game, pinPosition, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { WorkshopAudio } from './audio.js';

const game = new Game();
const query = (selector) => document.querySelector(selector);
const machine = query('.machine');
const canvas = query('#board');
const title = query('#title-panel');
const list = query('#stage-list');
const tools = query('.tools');
const order = query('#work-order');
const utilities = query('.utilities');
const pause = query('#pause');
const mute = query('#mute');
const remaining = query('#remaining');
const modal = query('.modal-layer');
const modalPrimary = query('#modal-primary');
const retry = query('#retry');
const live = query('#announcement');
const renderer = new Renderer(canvas);
const audio = new WorkshopAudio();
let keyboardPin = null;
let shownState = '';
let previous = 0;
let modalAt = Infinity;
let announcement = '';

for (const [index, stage] of STAGES.entries()) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = index + 1;
  button.dataset.level = index + 1;
  button.setAttribute('aria-label', 'Stage ' + (index + 1) + ', ' + stage.name);
  button.title = stage.name;
  list.append(button);
}

function saveMute() {
  try { sdkStorage.setItem('screw-jam-muted', String(audio.muted)); }
  catch { /* The board remains playable with storage disabled. */ }
}

try { audio.setMuted(sdkStorage.getItem('screw-jam-muted') === 'true'); }
catch { /* Storage is optional in embedded previews. */ }

function setMuteLabel() {
  mute.textContent = audio.muted ? 'Sound off' : 'Sound on';
  mute.setAttribute('aria-pressed', String(audio.muted));
}

function sync() {
  const state = game.state;
  const isTitle = state === 'title';
  const isPlaying = state === 'playing';
  const showModal = state === 'paused' || game.clock >= modalAt;
  const opening = showModal && modal.hidden;
  const changed = shownState !== state;
  machine.dataset.state = state;
  title.hidden = !isTitle;
  order.hidden = isTitle;
  tools.hidden = isTitle;
  pause.hidden = !isPlaying;
  remaining.hidden = isTitle;
  canvas.tabIndex = isPlaying && !showModal ? 0 : -1;
  utilities.inert = showModal;
  tools.inert = showModal;
  modal.hidden = !showModal;

  if (isTitle) {
    query('#stage-name').textContent = game.stage.name;
    for (const button of list.children) button.setAttribute('aria-pressed', String(Number(button.dataset.level) === game.level));
  } else {
    const stats = game.stats();
    query('#shift').textContent = String(stats.level).padStart(2, '0');
    query('#shift-name').textContent = game.stage.name;
    remaining.textContent = stats.remaining + (stats.remaining === 1 ? ' screw left' : ' screws left');
    for (const button of tools.querySelectorAll('button')) {
      const name = button.dataset.action;
      const charges = game.boosters[name];
      button.querySelector('small').textContent = charges;
      button.disabled = !isPlaying || charges === 0;
      if (name === 'hammer') button.setAttribute('aria-pressed', String(game.armed));
    }
  }

  if (opening) {
    const victory = state === 'victory';
    const jam = state === 'gameover';
    const final = game.level === STAGES.length;
    const recoverable = jam && game.boosters.hole > 0;
    query('#modal-kicker').textContent = game.stage.name;
    query('#modal-title').textContent = victory ? (final ? 'All packed!' : 'Stage clear!') : jam ? 'Buffer jam!' : 'On a break';
    query('#modal-detail').textContent = victory
      ? game.sealed + ' boxes packed · ' + game.score.toLocaleString('en-US') + ' points'
      : jam ? 'All buffer holes are full. No exposed screw fits a box.' : 'Your board is ready when you are.';
    modalPrimary.textContent = victory ? (final ? 'Stage select' : 'Next stage') : jam ? (recoverable ? 'Use Extra Hole' : 'Try again') : 'Resume';
    modalPrimary.dataset.action = victory ? (final ? 'title' : 'next_level') : jam ? (recoverable ? 'hole' : 'restart') : 'resume';
    retry.hidden = (jam && !recoverable) || (victory && final);
    modal.querySelector('[data-action="title"]:last-child').hidden = victory && final;
    modalPrimary.focus({ preventScroll: true });
  } else if (changed && isPlaying) {
    canvas.focus({ preventScroll: true });
  } else if (changed && isTitle) {
    title.querySelector('[data-action="start"]').focus({ preventScroll: true });
  }
  shownState = state;
}

function consume() {
  if (!game.events.length) return;
  for (const event of game.events) {
    renderer.event(event, game.clock);
    audio.play(event);
    if (event.type === 'victory' || event.type === 'jam') {
      modalAt = game.clock + (event.type === 'victory' ? 0.92 : 0.29);
    }
    if (event.type === 'blocked') announcement = 'That screw is covered.';
    if (event.type === 'full') announcement = 'The buffer is full.';
    if (event.type === 'no_magnet') announcement = 'No exposed screw matches a box.';
    if (event.type === 'flight') {
      announcement = COLORS[event.color].label + (event.hole === undefined ? ' screw sorted into a box.' : ' screw held in the buffer.');
    }
  }
  game.events.length = 0;
  live.textContent = announcement;
  sync();
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const changed = game.action(action);
  if (changed && ['title', 'select_stage', 'start', 'restart', 'next_level'].includes(type)) {
    modalAt = Infinity;
    keyboardPin = null;
    renderer.reset();
    live.textContent = '';
  } else if (changed && type === 'hole') {
    modalAt = Infinity;
  }
  consume();
  sync();
  return changed;
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.state),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction,
  runSelfTests,
};

machine.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  audio.unlock();
  if (button === mute) {
    audio.setMuted(!audio.muted);
    if (!audio.muted) audio.unlock();
    setMuteLabel();
    saveMute();
    return;
  }
  if (button.dataset.level) sendAction({ type: 'select_stage', level: Number(button.dataset.level) });
  if (button.dataset.action) sendAction(button.dataset.action);
});

function boardPoint(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * WIDTH / bounds.width,
    y: (event.clientY - bounds.top) * HEIGHT / bounds.height,
  };
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.state !== 'playing' || !event.isPrimary || event.button !== 0) return;
  audio.unlock();
  keyboardPin = null;
  const hit = boardPoint(event);
  sendAction({ type: 'tap', ...hit });
});

canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch' || game.state !== 'playing') return;
  keyboardPin = null;
  renderer.pointer = boardPoint(event);
});
canvas.addEventListener('pointerleave', () => {
  if (keyboardPin === null) renderer.pointer = null;
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button')].filter(button => !button.hidden);
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
    return;
  }
  if (event.key === 'Escape' && (game.state === 'playing' || game.state === 'paused')) {
    event.preventDefault();
    sendAction(game.state === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (event.target !== canvas || game.state !== 'playing') return;
  const pins = game.armed ? game.plates.flatMap(plate => plate.pins.filter(pin => !pin.removed).map(pin => ({ plate, pin })))
    : game.exposedPins();
  if (!pins.length) return;
  const current = pins.findIndex(({ pin }) => pin.id === keyboardPin);
  const direction = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  if (direction) {
    event.preventDefault();
    const index = current === -1 ? (direction > 0 ? 0 : pins.length - 1) : (current + direction + pins.length) % pins.length;
    const { plate, pin } = pins[index];
    keyboardPin = pin.id;
    renderer.pointer = pinPosition(plate, pin);
    live.textContent = COLORS[pin.color].label + (game.match(pin.color) >= 0 ? ', matching box.' : ', buffer.');
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (current >= 0) {
      sendAction({ type: 'unscrew', id: keyboardPin });
      keyboardPin = null;
      renderer.pointer = null;
    }
  }
});

function frame(time) {
  const dt = Math.min(0.033, Math.max(0, (time - (previous || time)) / 1000));
  previous = time;
  game.update(dt);
  consume();
  if (modal.hidden && game.clock >= modalAt) sync();
  if (game.state === 'playing' && keyboardPin !== null) {
    const plate = game.plates[Math.floor(keyboardPin / 3)];
    renderer.pointer = pinPosition(plate, plate.pins[keyboardPin % 3]);
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

document.addEventListener('visibilitychange', () => { previous = 0; });
new ResizeObserver(() => renderer.resize()).observe(canvas);
setMuteLabel();
sync();
renderer.resize();
requestAnimationFrame(frame);
bootstrapGameSdk('screw-puzzle');
