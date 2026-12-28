import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, LEVELS, RULES } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { ReefAudio } from './audio.js';

const game = new Game();
const canvas = document.getElementById('ocean');
const get = id => document.getElementById(id);
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

function stateOf(simulation) {
  const phase = phaseNames[simulation.phase];
  const active = phase !== 'ready';
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: active ? simulation.player.x : 0, z: active ? simulation.player.y : 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function statsOf(simulation) {
  return {
    score: simulation.score, level: simulation.levelIndex + 1, tick: simulation.tick,
    lives: simulation.lives, collected: simulation.collected, goal: simulation.level.goal,
    combo: simulation.combo, evolution: simulation.player.evolution, elapsed: simulation.elapsed,
  };
}

function runSelfTests() {
  const complete = simulation => {
    for (let frame = 0; frame < simulation.level.goal && simulation.phase === 'playing'; frame++) {
      simulation.food = [{ ...simulation.makeFood(0), x: simulation.player.x, y: simulation.player.y }];
      simulation.step(.016);
    }
  };
  const checks = {
    'Ready bridge state': simulation => {
      const state = stateOf(simulation);
      return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected && state.players[state.selfId].x === 0;
    },
    'All ten stages start with valid food and waves': simulation => LEVELS.length === 10 &&
      LEVELS.every((level, index) => {
        simulation.action('title');
        return simulation.action('start', { level: index + 1 }) && simulation.level.goal === level.goal &&
          simulation.food.length >= 7 && level.waves.every(entry => entry[0] < level.cycle);
      }),
    'Steering stays in bounds': simulation => {
      simulation.action('start');
      const before = simulation.player.x;
      if (simulation.aim(Infinity, 0) || !simulation.aim(FIELD.width * 2, FIELD.height * 2)) return false;
      for (let frame = 0; frame < 90; frame++) simulation.step(.016);
      return simulation.player.x > before && simulation.player.x <= FIELD.width - 18 && simulation.player.y <= FIELD.floor;
    },
    'Tick advances with simulation and freezes during pause': simulation => {
      const idle = statsOf(simulation).tick;
      simulation.step(.016);
      simulation.action('start');
      simulation.step(.016);
      const live = statsOf(simulation).tick;
      simulation.action('pause');
      simulation.step(.016);
      const paused = statsOf(simulation).tick;
      simulation.action('resume');
      simulation.step(.016);
      return idle === 0 && live === 1 && paused === live && statsOf(simulation).tick === live + 1;
    },
    'Plankton scores, evolves and advances the campaign': simulation => {
      simulation.action('start');
      complete(simulation);
      const scored = simulation.score;
      return stateOf(simulation).result === 'win' && simulation.player.evolution > 0 && scored > 0 &&
        simulation.action('next_level') && simulation.levelIndex === 1 && simulation.score === scored && !simulation.collected;
    },
    'Predator damage, loss and retry': simulation => {
      simulation.action('start');
      const { x, y } = simulation.player;
      simulation.predators = [{ x, y, laneY: y, facing: 1, type: 'hunter', age: 1, phase: 0 }];
      simulation.step(.016);
      simulation.step(.016);
      if (simulation.lives !== RULES.lives - 1) return false;
      for (let hit = 1; hit < RULES.lives; hit++) {
        Object.assign(simulation.predators[0], { x, y });
        simulation.player.invincible = 0;
        simulation.step(.016);
      }
      return stateOf(simulation).result === 'loss' && simulation.action('restart') &&
        simulation.lives === RULES.lives && simulation.phase === 'playing' && !simulation.predators.length;
    },
    'Final stage finishes the campaign': simulation => {
      simulation.action('start', { level: LEVELS.length });
      complete(simulation);
      return stateOf(simulation).phase === 'win' && !simulation.action('next_level') && simulation.levelIndex === LEVELS.length - 1;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = check(new Game());
      return [name, { pass, detail: pass ? 'Verified on a fresh simulation.' : 'Expected simulation state was not reached.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}

window.__omGame = {
  getState: () => stateOf(game),
  getStats: () => statsOf(game),
  sendAction: dispatch,
  runSelfTests,
};

const renderer = new Renderer(canvas);
const audio = new ReefAudio();
const stage = get('stage');
const title = get('title-screen');
const hud = get('hud');
const overlay = get('overlay');
const pause = get('pause');
const sound = get('sound');
const primary = get('overlay-primary');
const keys = new Set();
const movement = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1] };
const scoreFormat = new Intl.NumberFormat('en-US');
const STORE_SLOT = 'pixel-fish-ocean:muted';
let muted = false;
let pointer = null;
let previousTime = 0;
let lastHud = '';
let overlayAction = 'resume';

try { muted = sdkStorage.getItem(STORE_SLOT) === '1'; } catch { /* Storage may be unavailable in embedded previews. */ }

for (const [index, level] of LEVELS.entries()) {
  const label = String(index + 1).padStart(2, '0');
  stage.add(new Option(label + '  ·  ' + level.name, String(index)));
}

function updateSound() {
  const label = muted ? 'Unmute sound' : 'Mute sound';
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', label);
  sound.title = label;
}

function updateScreen(focus = false) {
  const phase = game.phase;
  const ready = phase === 'title';
  const playing = phase === 'playing';
  title.hidden = !ready;
  hud.hidden = ready;
  overlay.hidden = ready || playing;
  pause.hidden = !playing;
  stage.value = game.levelIndex;
  get('stage-index').textContent = String(game.levelIndex + 1).padStart(2, '0');
  get('stage-name').textContent = game.level.name;
  if (playing) {
    lastHud = '';
    updateHud();
    if (focus && document.activeElement !== document.body) document.activeElement.blur();
  } else if (ready) {
    renderer.clearEffects();
    if (focus) get('play').focus();
  } else {
    const finished = game.levelIndex === LEVELS.length - 1;
    const paused = phase === 'paused';
    const won = phase === 'victory';
    get('overlay-kicker').textContent = game.level.name;
    get('overlay-title').textContent = paused ? 'Taking a breather?' : won ? (finished ? 'Ocean conquered!' : 'Reef cleared!') : 'Out of lives';
    get('overlay-text').textContent = paused ? 'Your fish is right where you left it.' : scoreFormat.format(game.score) + ' points';
    overlayAction = paused ? 'resume' : won && !finished ? 'next_level' : 'restart';
    primary.textContent = paused ? 'Resume' : won && !finished ? 'Next stage' : 'Play again';
    if (focus) primary.focus();
  }
}

function updateHud() {
  const stamp = [game.score, game.collected, game.lives, game.elapsed < 4 && !game.player.target && !keys.size].join(':');
  if (stamp === lastHud) return;
  lastHud = stamp;
  get('score').textContent = scoreFormat.format(game.score);
  const lives = get('lives');
  lives.setAttribute('aria-label', game.lives + (game.lives === 1 ? ' life' : ' lives'));
  [...lives.children].forEach((heart, index) => heart.classList.toggle('spent', index >= game.lives));
  get('area').textContent = game.level.name;
  get('progress-label').textContent = game.collected + ' / ' + game.level.goal + ' plankton';
  const meter = get('meter');
  meter.setAttribute('aria-valuemin', '0');
  meter.setAttribute('aria-valuenow', game.collected);
  meter.setAttribute('aria-valuemax', game.level.goal);
  get('progress').style.width = game.collected / game.level.goal * 100 + '%';
  get('play-hint').hidden = game.elapsed >= 4 || Boolean(game.player.target) || keys.size > 0;
}

function dispatch(action, payload = {}) {
  const input = typeof action === 'string' ? { ...payload, type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const type = input.type ?? input.action;
  if (type === 'select_level') {
    const selected = game.select(input.level - 1);
    if (selected) updateScreen();
    return selected;
  }
  if (type === 'move' || type === 'tap' || type === 'drag' || type === 'swim') return game.action('move', input);
  if (!game.action(type, input)) return false;
  if (type === 'start' || type === 'restart' || type === 'next_level') audio.unlock();
  if (game.phase !== 'playing') {
    keys.clear();
    pointer = null;
  }
  updateScreen(true);
  return true;
}

function aimAtPointer(event) {
  const bounds = canvas.getBoundingClientRect();
  game.aim((event.clientX - bounds.left) / bounds.width * FIELD.width,
    (event.clientY - bounds.top) / bounds.height * FIELD.height);
}

stage.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stage.value) + 1 }));
get('play').addEventListener('click', () => dispatch('start'));
pause.addEventListener('click', () => dispatch('pause'));
primary.addEventListener('click', () => dispatch(overlayAction));
get('overlay-secondary').addEventListener('click', () => dispatch('title'));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.mute(muted);
  updateSound();
  try { sdkStorage.setItem(STORE_SLOT, muted ? '1' : '0'); } catch { /* The current session still honors the setting. */ }
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  aimAtPointer(event);
});
canvas.addEventListener('pointermove', event => {
  if (pointer === event.pointerId) aimAtPointer(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer === event.pointerId) pointer = null;
  });
}

window.addEventListener('keydown', event => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') dispatch('pause');
    else if (game.phase === 'paused') dispatch('resume');
  }
  if (game.phase !== 'playing' || !Object.hasOwn(movement, key) || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  keys.add(key);
});
window.addEventListener('keyup', event => keys.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
window.addEventListener('blur', () => { keys.clear(); pointer = null; });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') dispatch('pause');
  previousTime = 0;
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

function frame(now) {
  const dt = previousTime ? Math.min(.04, Math.max(0, (now - previousTime) / 1000)) : 0;
  previousTime = now;
  const previousPhase = game.phase;
  if (previousPhase === 'playing') {
    const direction = { x: 0, y: 0 };
    for (const key of keys) {
      direction.x += movement[key][0];
      direction.y += movement[key][1];
    }
    game.step(dt, direction);
    audio.drift(game.elapsed);
    updateHud();
  }
  const events = game.drainEvents();
  renderer.react(events);
  audio.react(events);
  if (game.phase !== previousPhase) {
    pointer = null;
    keys.clear();
    updateScreen(true);
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

if (muted) audio.mute(true);
updateSound();
updateScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('pixel-fish-ocean');
