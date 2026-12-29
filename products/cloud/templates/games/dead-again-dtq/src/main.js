import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, LEVELS, PLAYER, WEAPONS } from './config.js';
import { clock, createGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = createGame();
const { state } = game;
const shell = byId('game');
const canvas = byId('arena');
const renderer = createRenderer(canvas);
const RECORD_SLOT = 'dead-again-record-v2';
const SOUND_SLOT = 'dead-again-muted-v2';
function read(slot) {
  try { return sdkStorage.getItem(slot); } catch { return null; }
}
function save(slot, value) {
  try { sdkStorage.setItem(slot, value); } catch { /* Storage can be unavailable in embedded previews. */ }
}
let muted = read(SOUND_SLOT) === 'true';
let best = Math.max(0, Number(read(RECORD_SLOT)) || 0);
const audio = createAudio(muted);

const ui = Object.fromEntries([
  'title-panel', 'hud', 'run-panel', 'sound', 'play', 'stages', 'stage-count', 'stage-name', 'stage-call',
  'best', 'health', 'weapon', 'hud-stage', 'time', 'progress', 'score', 'burst', 'burst-text',
  'pause', 'run-kicker', 'run-title', 'run-summary', 'run-action', 'run-menu',
].map(id => [id, byId(id)]));
const digits = (value, places = 2) => String(value).padStart(places, '0');
const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
const pressed = new Set();
const moveCodes = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);
const health = Array.from({ length: PLAYER.health }, () => {
  const pip = document.createElement('i');
  pip.setAttribute('aria-hidden', 'true');
  ui.health.append(pip);
  return pip;
});
const stages = LEVELS.map((level, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stage-dot';
  button.setAttribute('aria-label', `Stage ${index + 1}, ${level.name}`);
  button.addEventListener('click', () => dispatch({ type: 'select_level', level: index }));
  ui.stages.append(button);
  return button;
});
ui.stages.style.setProperty('--stage-count', stages.length);

let phaseShown;
let stageShown = -1;
let pointerId = null;

function showSound() {
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
}

function updateScreen() {
  const { phase, level, player } = state;
  const stage = LEVELS[level];
  if (stageShown !== level) {
    stageShown = level;
    text(ui['stage-count'], `${digits(level + 1)} / ${digits(LEVELS.length)}`);
    text(ui['stage-name'], stage.name);
    text(ui['stage-call'], stage.call);
    text(ui['hud-stage'], stage.name);
    stages.forEach((button, index) => button.setAttribute('aria-pressed', String(index === level)));
  }
  if (phase !== phaseShown) {
    const previous = phaseShown;
    const modal = ['paused', 'victory', 'gameover'].includes(phase);
    phaseShown = phase;
    shell.dataset.phase = phase;
    ui['title-panel'].hidden = phase !== 'title';
    ui.hud.hidden = phase === 'title';
    ui.hud.inert = modal;
    ui['run-panel'].hidden = !modal;
    audio.ambience(phase === 'playing');
    if (modal) {
      const paused = phase === 'paused';
      const victory = phase === 'victory';
      text(ui['run-kicker'], paused ? stage.name : victory ? 'Stage cleared' : 'Run ended');
      text(ui['run-title'], paused ? 'Paused' : victory ? 'You survived' : 'Dead Again');
      text(ui['run-summary'], paused ? 'Catch your breath.' :
        `${clock(state.time)} survived · ${state.kills} defeated · ${state.score.toLocaleString()} pts`);
      text(ui['run-action'], paused ? 'Resume' : victory ? 'Next stage' : 'Try again');
      ui['run-action'].focus({ preventScroll: true });
    } else if (phase === 'title' && previous) {
      ui.play.focus({ preventScroll: true });
    } else if (phase === 'playing' && previous) {
      canvas.focus({ preventScroll: true });
    }
  }
  if (!player) { text(ui.best, digits(best, 6)); return; }
  const seconds = stage.time ? Math.ceil(Math.max(0, stage.time - state.time)) : state.time;
  text(ui.time, clock(seconds));
  text(ui.score, digits(state.score, 6));
  text(ui.weapon, WEAPONS[player.weapon].name);
  ui.progress.parentElement.hidden = !stage.time;
  ui.progress.style.transform = `scaleX(${stage.time ? Math.max(0, 1 - state.time / stage.time) : 0})`;
  ui.health.setAttribute('aria-label', `Health ${player.hp} of ${PLAYER.health}`);
  health.forEach((pip, i) => pip.classList.toggle('empty', i >= player.hp));
  ui.burst.setAttribute('aria-disabled', String(player.burst > 0));
  text(ui['burst-text'], player.burst > 0 ? `Burst ${Math.ceil(player.burst)}s` : 'Burst');
}

function dispatch(command) {
  const { type, ...data } = typeof command === 'string' ? { type: command } : command ?? {};
  const before = state.phase;
  const accepted = game.action(type, data);
  if (!accepted) return false;
  if (['start', 'restart', 'next_level'].includes(type)) renderer.clear();
  if (type === 'title') renderer.clear();
  if (before !== state.phase || ['restart', 'next_level'].includes(type)) {
    pressed.clear();
    pointerId = null;
  }
  updateScreen();
  return true;
}

function runSelfTests() {
  const report = {};
  const check = (name, detail, test) => {
    try {
      const trial = createGame(() => .5);
      report[name] = { pass: Boolean(test(trial)), detail };
    } catch (error) {
      report[name] = { pass: false, detail: `${detail} (${error.message})` };
    }
  };
  const enemy = (x, y, hp = 2) => ({ type: 'husk', x, y, hp, angle: 0, age: .1, pace: 1, seed: 0, hit: 0, knock: 0 });
  check('stage_selection', 'Nine escalating stages with a final endless mode.', trial =>
    LEVELS.length === 9 && LEVELS.slice(1, -1).every((level, i) => level.interval < LEVELS[i].interval) &&
    trial.action('select_level', { level: LEVELS.length - 1 }) && trial.action('start') &&
    trial.state.level === LEVELS.length - 1 && LEVELS.at(-1).time === 0);
  check('movement', 'Pointer targets move the player and clamp to the arena.', trial => {
    trial.action('start');
    trial.action('move', { x: 1500, y: -100 });
    trial.step(.03);
    return trial.state.player.x > 640 && trial.state.player.y < 390 &&
      trial.state.player.target.x === FIELD.right && trial.state.player.target.y === FIELD.top;
  });
  check('pause_and_tick', 'Simulation ticks advance only while playing.', trial => {
    trial.action('start'); trial.step(.03);
    trial.action('pause'); trial.step(.03);
    const paused = trial.state.tick === 1;
    trial.action('resume'); trial.step(.03);
    return paused && trial.state.tick === 2;
  });
  check('autofire_and_score', 'An automatic shot defeats a nearby husk and awards points.', trial => {
    trial.action('start');
    trial.state.player.reload = 0;
    trial.state.enemies.push(enemy(680, 390, 1));
    for (let i = 0; i < 5; i++) trial.step(.02);
    return trial.state.kills === 1 && trial.state.score === 100;
  });
  check('burst_cooldown', 'Burst defeats nearby foes and requires time to recharge.', trial => {
    trial.action('start');
    trial.state.enemies.push(enemy(678, 390), enemy(900, 390));
    return trial.action('burst') && !trial.action('burst') && trial.state.kills === 1 &&
      trial.state.enemies[1].hp === 2 && trial.state.player.burst === PLAYER.burstTime;
  });
  check('victory_and_next', 'Finishing the timer clears the stage and enables the next stage.', trial => {
    trial.action('start'); trial.state.time = LEVELS[0].time - .01;
    trial.step(.02);
    return trial.state.phase === 'victory' && trial.action('next_level') &&
      trial.state.level === 1 && trial.state.phase === 'playing' && trial.state.score === 0;
  });
  check('defeat_and_retry', 'Enemy contact can end the run and restart restores full health.', trial => {
    trial.action('start'); trial.state.player.hp = 1;
    trial.state.enemies.push(enemy(640, 390));
    trial.step(.02);
    return trial.state.phase === 'gameover' && trial.action('restart') &&
      trial.state.player.hp === PLAYER.health && trial.state.time === 0;
  });
  return report;
}

function snapshot() {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[state.phase] ?? state.phase;
  const player = state.player;
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: player?.x ?? 0, z: player?.y ?? 0 } },
    phase, result: phase === 'win' || phase === 'loss' ? phase : null };
}
window.__omGame = {
  getState: snapshot,
  getStats: () => ({ score: state.score, level: state.level + 1, tick: state.tick, kills: state.kills,
    combo: state.combo, elapsed: state.time, health: state.player?.hp ?? 0, best }),
  sendAction: dispatch,
  runSelfTests,
};

function act(type) {
  audio.unlock();
  return dispatch(type);
}
function cycle(delta) {
  const level = (state.level + delta + LEVELS.length) % LEVELS.length;
  dispatch({ type: 'select_level', level });
}
byId('prev').addEventListener('click', () => cycle(-1));
byId('next').addEventListener('click', () => cycle(1));
ui.play.addEventListener('click', () => act('start'));
ui.pause.addEventListener('click', () => act('pause'));
ui.burst.addEventListener('click', () => act('burst'));
ui['run-menu'].addEventListener('click', () => act('title'));
ui['run-action'].addEventListener('click', () => act(
  state.phase === 'paused' ? 'resume' : state.phase === 'victory' ? 'next_level' : 'restart',
));
ui.sound.addEventListener('click', () => {
  muted = !muted;
  audio.unlock();
  audio.mute(muted);
  audio.ambience(state.phase === 'playing');
  save(SOUND_SLOT, String(muted));
  showSound();
});

function aim(event) {
  const rect = canvas.getBoundingClientRect();
  game.action('move', {
    x: (event.clientX - rect.left) / rect.width * FIELD.width,
    y: (event.clientY - rect.top) / rect.height * FIELD.height,
  });
}
canvas.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || pointerId !== null || event.button !== 0) return;
  pointerId = event.pointerId;
  canvas.setPointerCapture(pointerId);
  canvas.focus({ preventScroll: true });
  aim(event);
});
canvas.addEventListener('pointermove', event => { if (pointerId === event.pointerId) aim(event); });
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => { if (pointerId === event.pointerId) pointerId = null; });
}

window.addEventListener('keydown', event => {
  const { code } = event;
  if (code === 'Tab' && !ui['run-panel'].hidden) {
    const atEdge = event.shiftKey ? document.activeElement === ui['run-action'] : document.activeElement === ui['run-menu'];
    if (atEdge) {
      event.preventDefault();
      (event.shiftKey ? ui['run-menu'] : ui['run-action']).focus();
    }
    return;
  }
  if (event.repeat && !moveCodes.has(code)) return;
  if ((code === 'Escape' || code === 'KeyP') && (state.phase === 'playing' || state.phase === 'paused')) {
    event.preventDefault();
    act(state.phase === 'paused' ? 'resume' : 'pause');
  } else if (state.phase === 'playing' && moveCodes.has(code)) {
    event.preventDefault();
    pressed.add(code);
  } else if (state.phase === 'playing' && code === 'Space' && !event.target.closest?.('button')) {
    event.preventDefault();
    act('burst');
  } else if (state.phase === 'title' && (code === 'ArrowLeft' || code === 'ArrowRight')) {
    event.preventDefault();
    cycle(code === 'ArrowLeft' ? -1 : 1);
  } else if (state.phase === 'title' && code === 'Enter' && !event.target.closest?.('button')) {
    event.preventDefault();
    act('start');
  }
});
window.addEventListener('keyup', event => pressed.delete(event.code));
window.addEventListener('blur', () => pressed.clear());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') dispatch('pause');
});

new ResizeObserver(() => {
  const bounds = canvas.getBoundingClientRect();
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.min(2560, Math.round(bounds.width * pixelRatio)));
  canvas.width = width;
  canvas.height = Math.max(1, Math.round(width * FIELD.height / FIELD.width));
}).observe(canvas);

let previousTime;
let visualTime = 0;
let nextHud = 0;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(.035, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  if (state.phase === 'playing') {
    game.step(dt, {
      x: Number(pressed.has('KeyD') || pressed.has('ArrowRight')) - Number(pressed.has('KeyA') || pressed.has('ArrowLeft')),
      y: Number(pressed.has('KeyS') || pressed.has('ArrowDown')) - Number(pressed.has('KeyW') || pressed.has('ArrowUp')),
    });
  }
  if (state.score > best) best = state.score;
  const events = game.drain();
  renderer.effects(events);
  for (const event of events) {
    audio.play(event);
    if (event.kind === 'kill' || event.kind === 'victory' || event.kind === 'gameover') save(RECORD_SLOT, String(best));
  }
  if (phaseShown !== state.phase || now >= nextHud) {
    updateScreen();
    nextHud = now + 75;
  }
  const animate = state.phase === 'playing' || state.phase === 'title';
  if (animate) visualTime += dt;
  renderer.draw(state, visualTime, state.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

showSound();
updateScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('dead-again-dtq');
