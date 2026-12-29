import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, TUNING } from './config.js';
import { Game, PHASES, runSelfTests } from './game.js';
import { createAudio } from './audio.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'workshop', 'game-canvas', 'effects', 'title-screen', 'hud', 'launch', 'tools', 'stage-label',
  'stage-name', 'plate-count', 'moves-left', 'score', 'stage-select', 'play', 'pause', 'retry', 'sound',
  'overlay', 'overlay-kicker', 'overlay-title', 'overlay-summary', 'overlay-primary', 'stage-menu', 'error', 'hint',
].map(id => [id, byId(id)]));
const canvas = ui['game-canvas'];
const game = new Game();
const audio = createAudio();
const number = new Intl.NumberFormat();
let renderer;
let muted = false;
let focus = -1;
let previousPhase;
let message = '';
let messageUntil = 0;

const show = (id, shown) => { ui[id].hidden = !shown; };
const write = (id, text) => { if (ui[id].textContent !== text) ui[id].textContent = text; };
const focusOn = id => ui[id].focus({ preventScroll: true });
const levelNumber = index => String(index + 1).padStart(2, '0');

function refresh() {
  const { phase, level } = game;
  const modal = phase === 'paused' || phase === 'victory' || phase === 'gameover';
  const title = phase === 'title';
  ui.workshop.dataset.phase = phase;
  show('title-screen', title);
  show('launch', title && !!renderer);
  show('hud', !title);
  show('tools', phase === 'playing');
  show('overlay', modal);
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  canvas.inert = modal;
  ui['stage-select'].value = level;
  write('stage-label', `Stage ${levelNumber(level)} / ${LEVELS.length}`);
  write('stage-name', game.layout.name);
  write('plate-count', `${game.plates.filter(plate => !plate.released).length} / ${game.plates.length}`);
  const left = game.layout.moves - game.moves;
  write('moves-left', left);
  ui['moves-left'].dataset.low = String(left <= 3);
  write('score', number.format(game.score));
  const hint = game.finishIn !== null ? (left === 0 && game.plates.some(plate => !plate.released) ? 'Out of moves.' : 'Clearing the board…') :
    message && performance.now() < messageUntil ? message :
    game.selected !== null ? 'Tap a glowing hole to move the bolt.' :
    game.moves === 0 ? 'Tap a bolt to lift it. Use the parking holes below.' :
    'Lift a bolt to free the plates it holds.';
  write('hint', hint);

  if (!modal || previousPhase === phase) {
    previousPhase = phase;
    return;
  }
  if (phase === 'paused') {
    write('overlay-kicker', `Stage ${levelNumber(level)}`);
    write('overlay-title', 'On hold');
    write('overlay-summary', 'Your board is ready when you are.');
    write('overlay-primary', 'RESUME');
  } else if (phase === 'victory') {
    const last = level === LEVELS.length - 1;
    write('overlay-kicker', last ? 'Final assembly complete' : `Stage ${levelNumber(level)} cleared`);
    write('overlay-title', last ? 'Run complete' : 'Steel cleared');
    write('overlay-summary', `${number.format(game.score)} points · ${game.moves} moves · ${left} spare`);
    write('overlay-primary', last ? 'PLAY AGAIN' : 'NEXT STAGE');
  } else {
    write('overlay-kicker', `Stage ${levelNumber(level)}`);
    write('overlay-title', 'Out of moves');
    write('overlay-summary', 'Try using the parking holes and clearing a short plate first.');
    write('overlay-primary', 'TRY AGAIN');
  }
  previousPhase = phase;
  focusOn('overlay-primary');
}

function load(level, phase = 'playing', moveFocus = true) {
  game.load(level, phase);
  focus = -1;
  message = '';
  renderer?.load(game);
  ui.effects.replaceChildren();
  refresh();
  if (moveFocus) focusOn(phase === 'title' ? 'stage-select' : 'game-canvas');
}

function popup(event) {
  if (!renderer) return;
  const group = renderer.plates[event.plates[0].id].group;
  const point = renderer.project(group.position.x, group.position.y, group.position.z + 0.25);
  const label = document.createElement('div');
  label.className = 'popup';
  label.style.left = `${point.x}px`;
  label.style.top = `${point.y}px`;
  label.textContent = `+${event.points}`;
  if (event.plates.length > 1) {
    const count = document.createElement('b');
    count.textContent = `${event.plates.length}× PLATE COMBO`;
    label.append(count);
  }
  label.addEventListener('animationend', () => label.remove(), { once: true });
  ui.effects.append(label);
}

function dispatchEvents() {
  for (const event of game.takeEvents()) {
    renderer?.react(event, game);
    audio.play(event.type, event.plates?.length);
    if (event.type === 'drop') popup(event);
    if (event.type === 'miss') {
      message = 'Lift a bolt before choosing an empty hole.';
      messageUntil = performance.now() + 1300;
    } else if (event.type === 'lift' || event.type === 'place') message = '';
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const index = action?.level;
  const requested = Number.isInteger(index) && index >= 1 && index <= LEVELS.length ? index - 1 : game.level;
  let accepted = true;
  if (type === 'start') load(requested);
  else if (type === 'restart') load(game.level);
  else if (type === 'next_level' && game.phase === 'victory' && game.level + 1 < LEVELS.length) load(game.level + 1);
  else if (type === 'stage_select') load(requested, 'title');
  else if (type === 'pause' && game.phase === 'playing') game.phase = 'paused';
  else if (type === 'resume' && game.phase === 'paused') game.phase = 'playing';
  else if (type === 'tap' || type === 'tap_hole') accepted = game.tap(action?.hole ?? action?.id);
  else if (type === 'cancel') accepted = game.cancel();
  else accepted = false;
  dispatchEvents();
  refresh();
  if (accepted && type === 'resume') focusOn('game-canvas');
  return accepted;
}

window.__omGame = {
  getState() {
    const phase = PHASES[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick,
      level: game.level + 1,
      score: game.score,
      moves: game.moves,
      movesLeft: game.layout.moves - game.moves,
      platesLeft: game.plates.filter(plate => !plate.released).length,
      combo: game.combo,
    };
  },
  sendAction,
  runSelfTests,
};

for (const [i, level] of LEVELS.entries()) {
  ui['stage-select'].add(new Option(`${levelNumber(i)}  ·  ${level.name}`, i));
}
ui['stage-select'].addEventListener('change', event => load(Number(event.target.value), 'title', false));
function bind(id, action) {
  ui[id].addEventListener('click', () => {
    audio.unlock();
    sendAction(typeof action === 'function' ? action() : action);
  });
}
bind('play', 'start');
bind('pause', 'pause');
bind('retry', 'restart');
bind('stage-menu', 'stage_select');
bind('overlay-primary', () => {
  if (game.phase === 'paused') return 'resume';
  if (game.phase === 'victory') return game.level + 1 < LEVELS.length ? 'next_level' : { type: 'start', level: 1 };
  return 'restart';
});
ui.sound.addEventListener('click', () => {
  muted = !muted;
  audio.mute(muted);
  ui.sound.setAttribute('aria-pressed', String(!muted));
  write('sound', muted ? 'Sound off' : 'Sound on');
});
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.phase !== 'playing' || !renderer) return;
  event.preventDefault();
  audio.unlock();
  const rect = canvas.getBoundingClientRect();
  const id = renderer.pick(game, event.clientX - rect.left, event.clientY - rect.top);
  renderer.focusHole = null;
  if (id !== null) sendAction({ type: 'tap', hole: id });
});
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const holes = game.layout.holes;
  const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
  if (direction) {
    event.preventDefault();
    const origin = holes[focus];
    if (!origin) focus = 0;
    else {
      const [dx, dy] = direction;
      let best = Infinity;
      holes.forEach((hole, index) => {
        const forward = (hole.x - origin.x) * dx + (hole.y - origin.y) * dy;
        if (forward <= 0.01) return;
        const sideways = Math.abs((hole.x - origin.x) * dy - (hole.y - origin.y) * dx);
        const weight = forward + sideways * 2.2;
        if (weight < best) {
          best = weight;
          focus = index;
        }
      });
    }
    if (renderer) renderer.focusHole = holes[focus].id;
    return;
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (focus < 0) focus = 0;
    if (renderer) renderer.focusHole = holes[focus].id;
    sendAction({ type: 'tap', hole: holes[focus].id });
  }
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing' && game.selected !== null) sendAction('cancel');
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  } else if (event.key === 'Tab' && !ui.overlay.hidden) {
    event.preventDefault();
    focusOn(document.activeElement === ui['overlay-primary'] ? 'stage-menu' : 'overlay-primary');
  }
});

try {
  renderer = new Renderer(canvas);
  renderer.load(game);
} catch (error) {
  console.error(error);
  show('error', true);
}
refresh();
let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(TUNING.maxFrame, (now - previous) / 1000));
  previous = now;
  const phase = game.phase;
  game.update(dt);
  dispatchEvents();
  if (game.phase !== phase || (message && now >= messageUntil)) {
    if (now >= messageUntil) message = '';
    refresh();
  }
  renderer?.update(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('unscrew-bolts-3d');
