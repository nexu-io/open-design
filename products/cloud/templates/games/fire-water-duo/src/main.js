import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, LEVELS, STEP, WIDTH } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('world');
const audio = createAudio();
const renderer = createRenderer(canvas);
const game = createGame((kind, data) => {
  renderer.effect(kind, data);
  audio.play(kind, data);
});
const { state } = game;
const keys = new Set();
const pointers = new Map();
const remote = { left: false, right: false, axis: 0, tap: 0, time: 0 };
let jumpQueued = false;
let accumulator = 0;
let lastFrame;
let previousPhase;
let previousStage;
let hudSignature;

const publicPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
window.__omGame = {
  getState() {
    const phase = publicPhase[state.phase];
    const { x, y } = state.heroes[state.active];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z: y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: state.score, level: state.index + 1, tick: state.tick,
      gems: state.collected, elapsed: state.elapsed,
      gates: state.gates.filter((gate) => gate.open).length,
      arrived: Number(state.heroes.fire.docked) + Number(state.heroes.water.docked),
    };
  },
  sendAction,
  runSelfTests,
};

const ui = Object.fromEntries([
  'hud', 'stage-count', 'stage-name', 'gem-count', 'score', 'status', 'active', 'hint',
  'overlay', 'headline', 'caption', 'picker', 'level', 'primary', 'secondary', 'pause', 'sound', 'touch',
].map((id) => [id, byId(id)]));
const touchButtons = [...ui.touch.querySelectorAll('[data-input]')];
for (const [index, level] of LEVELS.entries()) {
  ui.level.add(new Option(`${index + 1}. ${level.name}`, index));
}

function clearInput() {
  keys.clear();
  for (const button of touchButtons) delete button.dataset.held;
  pointers.clear();
  Object.assign(remote, { left: false, right: false, axis: 0, tap: 0, time: 0 });
  jumpQueued = false;
  accumulator = 0;
}

function sendAction(action) {
  const command = typeof action === 'string' ? { type: action } : action ?? {};
  const { type, pressed } = command;
  let changed;
  switch (type) {
    case 'start':
      changed = state.phase === 'title' && game.start();
      break;
    case 'restart':
      changed = game.restart();
      break;
    case 'pause':
      changed = game.setPause(true);
      break;
    case 'resume':
      changed = game.setPause(false);
      break;
    case 'next_level':
      changed = game.next();
      break;
    case 'stage_select':
      changed = game.title();
      break;
    case 'select_level':
      changed = game.select(command.index);
      break;
    default:
      if (state.phase !== 'playing') return false;
      switch (type) {
        case 'switch':
        case 'switch_hero':
        case 'switch_character':
          return pressed === false ? false : game.switchHero();
        case 'jump':
          if (pressed !== false) jumpQueued = true;
          return true;
        case 'left':
        case 'right':
        case 'move_left':
        case 'move_right': {
          const direction = type.endsWith('left') ? 'left' : 'right';
          if (typeof pressed === 'boolean') remote[direction] = pressed;
          else {
            remote.tap = direction === 'left' ? -1 : 1;
            remote.time = .16;
          }
          return true;
        }
        case 'move':
          if (typeof command.axis === 'number' && Number.isFinite(command.axis)) {
            remote.axis = pressed === false ? 0 : Math.sign(command.axis);
          } else if (command.direction === 'left' || command.direction === 'right') {
            return sendAction({ type: command.direction, pressed });
          } else if (pressed === false) {
            Object.assign(remote, { left: false, right: false, axis: 0, time: 0 });
          } else return false;
          return true;
        default:
          return false;
      }
  }
  if (changed) {
    clearInput();
    paintUI();
  }
  return Boolean(changed);
}

function paintUI() {
  const { phase, stage, index, active } = state;
  if (phase !== previousPhase || stage !== previousStage) {
    const phaseChanged = phase !== previousPhase;
    previousPhase = phase;
    previousStage = stage;
    const title = phase === 'title';
    const playing = phase === 'playing';
    const paused = phase === 'paused';
    const won = phase === 'victory';
    const complete = won && index === LEVELS.length - 1;
    ui.overlay.hidden = playing;
    ui.hud.hidden = title;
    ui.status.hidden = !playing;
    ui.touch.hidden = !playing;
    ui.picker.hidden = !title;
    ui.secondary.hidden = title || playing;
    ui.pause.disabled = !playing && !paused;
    ui.pause.textContent = paused ? 'Resume' : 'Pause';
    ui.level.value = index;
    ui['stage-count'].textContent = `${String(index + 1).padStart(2, '0')} / ${LEVELS.length}`;
    ui['stage-name'].textContent = stage.name;
    ui.hint.textContent = stage.hint;

    if (title) {
      ui.headline.innerHTML = '<span>Fire</span> <b>&amp;</b> <em>Water</em> Duo';
      ui.caption.textContent = 'Two heroes. One way out.';
      ui.primary.textContent = 'PLAY';
    } else if (!playing) {
      ui.headline.textContent = paused ? 'Paused' : complete ? 'Temple restored' : won ? 'Stage cleared' : 'The temple holds';
      ui.caption.textContent = paused ? stage.name : won
        ? `${state.score.toLocaleString('en-US')} points · ${state.collected}/${state.gems.length} gems`
        : state.lossCause;
      ui.primary.textContent = paused ? 'RESUME' : complete ? 'STAGE SELECT' : won ? 'NEXT STAGE' : 'TRY AGAIN';
      ui.secondary.textContent = complete ? 'Replay final stage' : 'Stage select';
    }
    if (phaseChanged && phase === 'playing' && ui.overlay.contains(document.activeElement)) document.activeElement.blur();
    if (phaseChanged && !title && !playing) ui.primary.focus({ preventScroll: true });
  }
  const signature = `${index}:${active}:${state.collected}:${state.score}:${state.heroes.fire.docked}:${state.heroes.water.docked}`;
  if (signature === hudSignature) return;
  hudSignature = signature;
  ui['gem-count'].textContent = `${state.collected}/${state.gems.length}`;
  ui.score.textContent = state.score.toLocaleString('en-US');
  ui.active.dataset.element = active;
  const element = active === 'fire' ? 'Fire' : 'Water';
  const arrived = state.heroes.fire.docked || state.heroes.water.docked;
  ui.active.textContent = arrived ? `${element} · 1/2 home` : element;
}

function primary() {
  audio.unlock();
  if (state.phase === 'title') return sendAction('start');
  if (state.phase === 'paused') return sendAction('resume');
  if (state.phase === 'gameover') return sendAction('restart');
  if (state.phase === 'victory') return sendAction(state.index + 1 === LEVELS.length ? 'stage_select' : 'next_level');
}

ui.primary.addEventListener('click', primary);
ui.secondary.addEventListener('click', () => sendAction(
  state.phase === 'victory' && state.index === LEVELS.length - 1 ? 'restart' : 'stage_select',
));
ui.level.addEventListener('change', () => sendAction({ type: 'select_level', index: Number(ui.level.value) }));
ui.pause.addEventListener('click', () => sendAction(state.phase === 'paused' ? 'resume' : 'pause'));
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  ui.sound.textContent = muted ? 'Sound off' : 'Sound on';
  ui.sound.setAttribute('aria-pressed', String(muted));
});

const leftCodes = ['KeyA', 'ArrowLeft'];
const rightCodes = ['KeyD', 'ArrowRight'];
const jumpCodes = ['Space', 'KeyW', 'ArrowUp'];
const switchCodes = ['ShiftLeft', 'ShiftRight', 'KeyQ'];
window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.target instanceof HTMLSelectElement) return;
  const { code } = event;
  if (code === 'Escape' || code === 'KeyP') {
    if (!event.repeat && (state.phase === 'playing' || state.phase === 'paused')) {
      event.preventDefault();
      sendAction(state.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (state.phase !== 'playing') {
    if (code === 'Enter' && !event.repeat && !(event.target instanceof HTMLButtonElement)) primary();
    return;
  }
  // Tab remains available for normal keyboard navigation. Shift and Q switch heroes.
  if (![...leftCodes, ...rightCodes, ...jumpCodes, ...switchCodes].includes(code)) return;
  if (event.target instanceof HTMLButtonElement && code === 'Space') return;
  event.preventDefault();
  audio.unlock();
  keys.add(code);
  if (event.repeat) return;
  if (jumpCodes.includes(code)) sendAction('jump');
  if (switchCodes.includes(code)) sendAction('switch');
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearInput(); });

for (const button of touchButtons) {
  const { input } = button.dataset;
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || state.phase !== 'playing') return;
    event.preventDefault();
    audio.unlock();
    button.setPointerCapture(event.pointerId);
    if (input === 'left' || input === 'right') {
      pointers.set(event.pointerId, input);
      button.dataset.held = 'true';
    } else sendAction(input);
  });
  for (const type of ['lostpointercapture', 'pointerup', 'pointercancel']) {
    button.addEventListener(type, (event) => {
      pointers.delete(event.pointerId);
      if (![...pointers.values()].includes(input)) delete button.dataset.held;
    });
  }
  button.addEventListener('click', (event) => {
    if (event.detail === 0) {
      audio.unlock();
      sendAction(input);
    }
  });
}

function resize() {
  const scale = Math.min(devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(canvas.clientWidth * scale));
  const height = Math.round(width * HEIGHT / WIDTH);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

function inputAxis() {
  const left = leftCodes.some((code) => keys.has(code)) || remote.left;
  const right = rightCodes.some((code) => keys.has(code)) || remote.right;
  let touchLeft = false;
  let touchRight = false;
  for (const input of pointers.values()) {
    if (input === 'left') touchLeft = true;
    if (input === 'right') touchRight = true;
  }
  return Math.sign(Number(right || touchRight) - Number(left || touchLeft)
    + remote.axis + (remote.time > 0 ? remote.tap : 0));
}

function frame(now) {
  const dt = Math.min(.05, (now - (lastFrame ?? now)) / 1000);
  lastFrame = now;
  if (state.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= STEP && state.phase === 'playing') {
      const axis = inputAxis();
      game.step(STEP, axis, jumpQueued);
      remote.time = Math.max(0, remote.time - STEP);
      jumpQueued = false;
      accumulator -= STEP;
    }
    if (state.phase !== 'playing') clearInput();
  }
  paintUI();
  renderer.draw(state, now / 1000);
  requestAnimationFrame(frame);
}

new ResizeObserver(resize).observe(canvas);
resize();
paintUI();
requestAnimationFrame(frame);
bootstrapGameSdk('fire-water-duo');
