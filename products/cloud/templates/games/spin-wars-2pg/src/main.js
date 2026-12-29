import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PLAYERS, RULES, VIEW } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { ArenaAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('game');
const title = byId('title-screen');
const hud = byId('hud');
const dialog = byId('dialog');
const primary = byId('continue');
const audio = new ArenaAudio();
const renderer = new Renderer(canvas);
const game = new Game((event) => {
  renderer.event(event);
  audio.event(event);
});
const pointers = new Map();
const held = new Set();
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const MOVEMENT = [
  { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS', dash: 'Space' },
  { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', dash: 'Enter' },
];
const movementCodes = new Set(MOVEMENT.flatMap(Object.values));

function stateOf(source) {
  const [cyan, ember] = source.players;
  const phase = PHASES[source.phase];
  return {
    selfId: 'player-1',
    players: {
      'player-1': { connected: true, x: cyan.x, z: cyan.z },
      'player-2': { connected: true, x: ember.x, z: ember.z },
    },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function statsOf(source) {
  return {
    score: source.score, level: source.index + 1, tick: source.tick,
    time: source.time, player1Spin: Math.max(0, source.players[0].spin),
    player2Spin: Math.max(0, source.players[1].spin),
    player1Hits: source.players[0].hits, player2Hits: source.players[1].hits,
  };
}

function applyAction(source, action) {
  const request = typeof action === 'string' ? { type: action } : action;
  if (!request || typeof request !== 'object') return false;
  const { type } = request;
  const index = request.player === 2 || request.player === 'player-2' ? 1 : 0;
  const x = Number.isFinite(request.x) ? request.x : 0;
  const z = Number.isFinite(request.z) ? request.z : Number.isFinite(request.y) ? request.y : 0;

  switch (type) {
    case 'start':
      if (source.phase === 'playing' || source.phase === 'paused') return false;
      source.start();
      return true;
    case 'restart':
      source.start();
      return true;
    case 'pause':
      if (source.phase !== 'playing') return false;
      source.clearInput();
      source.phase = 'paused';
      return true;
    case 'resume':
      if (source.phase !== 'paused') return false;
      source.phase = 'playing';
      return true;
    case 'next_level':
      source.select(source.index + 1);
      source.start();
      return true;
    case 'tap':
    case 'swipe':
    case 'dash':
      return source.dash(index, x, z);
    case 'move':
    case 'steer':
      return source.steer(index, x, z);
    case 'release':
      return source.steer(index, 0, 0);
    default:
      return false;
  }
}

function clearInput() {
  for (const id of pointers.keys()) {
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  pointers.clear();
  held.clear();
  game.clearInput();
}

function selectStage(index) {
  clearInput();
  game.select(index);
  renderer.reset();
  showPhase();
}

function dispatch(action) {
  const oldPhase = game.phase;
  const type = typeof action === 'string' ? action : action?.type;
  const resets = ['start', 'restart', 'next_level'].includes(type);
  if (resets || type === 'resume') audio.unlock();
  if (!applyAction(game, action)) return false;
  if (resets || oldPhase !== game.phase) {
    clearInput();
    if (resets) renderer.reset();
    showPhase();
  }
  return true;
}

function selfTests() {
  const checks = {};
  const test = (name, detail, run) => {
    try {
      checks[name] = { pass: Boolean(run(new Game())), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error) };
    }
  };
  const simulate = (model, count) => {
    for (let i = 0; i < count; i += 1) model.step(RULES.step);
  };
  const launch = (model) => {
    applyAction(model, 'start');
    simulate(model, 241);
  };
  test('readyContract', 'Player identities, coordinates and ready phase are available before play.', (model) => {
    const state = stateOf(model);
    return state.selfId === 'player-1' && state.phase === 'ready' && state.result === null &&
      Object.values(state.players).every((player) => player.connected && Number.isFinite(player.x) && Number.isFinite(player.z));
  });
  test('tickAndPause', 'Reads do not advance ticks, while active simulation does and pause freezes it.', (model) => {
    const before = statsOf(model).tick;
    launch(model);
    const playing = statsOf(model).tick;
    applyAction(model, 'pause');
    simulate(model, 30);
    const paused = statsOf(model).tick;
    applyAction(model, 'resume');
    simulate(model, 1);
    return before === 0 && playing === 241 && paused === playing && statsOf(model).tick === paused + 1;
  });
  test('twoPlayerSteer', 'Both players can steer with independent inputs.', (model) => {
    launch(model);
    applyAction(model, { type: 'steer', x: -1 });
    applyAction(model, { type: 'steer', player: 2, x: 1 });
    simulate(model, 24);
    return model.players[0].x < -4 && model.players[1].x > 4;
  });
  test('dashCooldown', 'A dash is immediate and its cooldown prevents repeated boosts.', (model) => {
    launch(model);
    return applyAction(model, 'dash') && model.players[0].vz < -200 && !applyAction(model, 'dash');
  });
  test('collisionScoring', 'A direct strike separates the spinners, drains the defender and scores.', (model) => {
    launch(model);
    applyAction(model, 'tap');
    simulate(model, 110);
    return model.players[0].hits > 0 && model.score > 0 && model.players[1].spin < model.players[0].spin;
  });
  test('roundResult', 'Either local player can win, and the bridge reports the result for player one.', (model) => {
    launch(model);
    model.players[1].spin = 0;
    simulate(model, 1);
    const win = stateOf(model);
    launch(model);
    model.players[0].spin = 0;
    simulate(model, 1);
    const loss = stateOf(model);
    return win.phase === 'win' && win.result === 'win' && loss.phase === 'loss' && loss.result === 'loss';
  });
  test('stageAndRestart', 'Stage advance wraps, and restart clears round data while preserving live tick history.', (model) => {
    model.select(LEVELS.length - 1);
    applyAction(model, 'next_level');
    simulate(model, 12);
    model.score = 100;
    const tick = model.tick;
    applyAction(model, 'restart');
    return model.index === 0 && model.score === 0 && model.tick === tick && model.launch === RULES.launchTime;
  });
  return checks;
}

window.__omGame = Object.freeze({
  getState: () => stateOf(game),
  getStats: () => statsOf(game),
  sendAction: dispatch,
  runSelfTests: selfTests,
});

const stageNumber = () => String(game.index + 1).padStart(2, '0');
const fields = game.players.map((_, index) => {
  const number = index + 1;
  return { bar: byId(`spin-${number}`), meter: byId(`meter-${number}`), boost: byId(`boost-${number}`) };
});
const stage = byId('round-stage');
const timer = byId('timer');
let shownPhase;

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function updateHud() {
  setText(stage, game.overtime ? 'SUDDEN DEATH' : game.level.name.toUpperCase());
  setText(timer, game.overtime ? 'OT' : String(Math.ceil(game.time)).padStart(2, '0'));
  for (const player of game.players) {
    const { bar, meter, boost } = fields[player.index];
    const spin = Math.max(0, Math.min(100, Math.round(player.spin)));
    if (meter.getAttribute('aria-valuenow') !== String(spin)) {
      meter.setAttribute('aria-valuenow', spin);
      bar.style.transform = `scaleX(${spin / 100})`;
    }
    setText(boost, player.cooldown > 0 ? 'DASH RECHARGING' : 'DASH READY');
  }
}

function showPhase() {
  const previousPhase = shownPhase;
  shownPhase = game.phase;
  title.hidden = game.phase !== 'title';
  hud.hidden = game.phase === 'title';
  dialog.hidden = game.phase === 'title' || game.phase === 'playing';
  hud.inert = !dialog.hidden;
  if (game.phase === 'title') {
    setText(byId('stage-number'), `STAGE ${stageNumber()} / ${LEVELS.length}`);
    setText(byId('stage-name'), game.level.name);
    setText(byId('stage-guide'), game.level.guide);
    if (previousPhase && previousPhase !== 'title') byId('play').focus();
  } else {
    updateHud();
  }
  if (dialog.hidden) {
    if (game.phase === 'playing' && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    return;
  }
  const paused = game.phase === 'paused';
  const winner = PLAYERS[game.winner];
  setText(byId('dialog-label'), paused ? `STAGE ${stageNumber()}` : 'ROUND COMPLETE');
  setText(byId('dialog-title'), paused ? 'Paused' : `${winner.name} wins`);
  setText(byId('dialog-detail'), paused ? 'Take a breather. Both spinners will wait.' : game.reason);
  setText(primary, paused ? 'RESUME' : 'NEXT STAGE');
  byId('dialog-title').style.color = winner?.light || '';
  primary.focus();
}

byId('previous').onclick = () => selectStage(game.index - 1);
byId('following').onclick = () => selectStage(game.index + 1);
byId('play').onclick = () => dispatch('start');
byId('pause').onclick = () => dispatch('pause');
byId('retry').onclick = () => dispatch('restart');
byId('stages').onclick = () => selectStage(game.index);
primary.onclick = () => dispatch(game.phase === 'paused' ? 'resume' : 'next_level');
byId('sound').onclick = (event) => {
  audio.unlock();
  audio.setMuted(!audio.muted);
  event.currentTarget.setAttribute('aria-pressed', String(audio.muted));
  event.currentTarget.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  setText(event.currentTarget.firstElementChild, audio.muted ? 'OFF' : 'VOL');
  event.currentTarget.blur();
};

function localPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * VIEW.width / rect.width, z: (event.clientY - rect.top) * VIEW.height / rect.height };
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  const point = localPoint(event);
  const player = point.z < VIEW.y ? 1 : 0;
  if ([...pointers.values()].some((pointer) => pointer.player === player)) return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, { ...point, player });
});

canvas.addEventListener('pointermove', (event) => {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  const point = localPoint(event);
  game.steer(pointer.player, (point.x - pointer.x) / 32, (point.z - pointer.z) / 32);
});

function updateKeys(index) {
  const map = MOVEMENT[index];
  if ([...pointers.values()].some((pointer) => pointer.player === index)) return;
  const x = Number(held.has(map.right)) - Number(held.has(map.left));
  const z = Number(held.has(map.down)) - Number(held.has(map.up));
  game.steer(index, x, z);
}

function finishPointer(event) {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  pointers.delete(event.pointerId);
  if (event.type === 'pointerup') {
    const point = localPoint(event);
    const dx = point.x - pointer.x;
    const dz = point.z - pointer.z;
    if (Math.hypot(dx, dz) > 10) game.dash(pointer.player, dx, dz);
    else game.dash(pointer.player);
  }
  updateKeys(pointer.player);
}

for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, finishPointer);
canvas.addEventListener('contextmenu', (event) => event.preventDefault());

window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape' && ['paused', 'playing'].includes(game.phase)) {
    event.preventDefault();
    if (!event.repeat) dispatch(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (event.code === 'Tab' && !dialog.hidden) {
    const buttons = [...dialog.querySelectorAll('button')];
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
    return;
  }
  if (game.phase !== 'playing' || !movementCodes.has(event.code)) return;
  if (event.target instanceof HTMLButtonElement && ['Enter', 'Space'].includes(event.code)) return;
  event.preventDefault();
  held.add(event.code);
  const index = MOVEMENT.findIndex((map) => Object.values(map).includes(event.code));
  updateKeys(index);
  if (!event.repeat && event.code === MOVEMENT[index].dash) {
    audio.unlock();
    const player = game.players[index];
    game.dash(index, player.dx, player.dz);
  }
});

window.addEventListener('keyup', (event) => {
  if (!held.delete(event.code)) return;
  const index = MOVEMENT.findIndex((map) => Object.values(map).includes(event.code));
  updateKeys(index);
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
});

let previous = 0;
let accumulator = 0;
function frame(now) {
  const dt = previous ? Math.min(0.05, Math.max(0, (now - previous) / 1000)) : 0;
  previous = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      game.step(RULES.step);
      accumulator -= RULES.step;
    }
    updateHud();
  } else {
    accumulator = 0;
  }
  if (shownPhase !== game.phase) {
    clearInput();
    showPhase();
  }
  renderer.paint(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

showPhase();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('spin-wars-2pg');
