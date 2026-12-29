import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { DIRECTIONS, PALETTE, STAGES, TUNING } from './config.js';
import { createGame, runSelfTests, slideLimit } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'chamber-block-clear.v2';
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const game = createGame();
const { state } = game;
const audio = createAudio();
const format = new Intl.NumberFormat(document.documentElement.lang || undefined);
const twoDigits = number => String(number).padStart(2, '0');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let visual;
let drag = null;
let keyboardSelection = null;
let outcomeDelay = 0;
let nextOutcome = 'resume';
let popups = [];
let save = { muted: false, best: {} };

try {
  const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (data && typeof data === 'object') save = { muted: data.muted === true, best: data.best ?? {} };
} catch {
  // Local persistence is optional in sandboxed previews.
}

function persist() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(save)); }
  catch { /* The current session keeps its progress in memory. */ }
}

function updateSound() {
  audio.enabled = !save.muted;
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
  ui.sound.lastElementChild.textContent = audio.enabled ? 'Sound on' : 'Sound off';
}

function updateHud() {
  const { index, moves, tiles, score, total, phase } = state;
  const stage = STAGES[index];
  const onTitle = phase === 'title';
  ui.game.dataset.phase = phase;
  ui.intro.hidden = ui.lobby.hidden = !onTitle;
  ui.hud.hidden = ui.tools.hidden = onTitle;
  ui['stage-number'].textContent = `Stage ${twoDigits(index + 1)} / ${twoDigits(STAGES.length)}`;
  ui['stage-name'].textContent = stage.name;
  ui['lobby-number'].textContent = twoDigits(index + 1);
  ui['lobby-name'].textContent = stage.name;
  ui.moves.textContent = moves;
  ui.moves.classList.toggle('low', moves <= TUNING.lowMoves);
  ui.tiles.textContent = tiles;
  ui.score.textContent = format.format(score);
  ui['progress-fill'].style.transform = `scaleX(${1 - tiles / total})`;
  ui['chapter-count'].textContent = onTitle ? `${STAGES.length} chambers` : `${total - tiles} of ${total} cleared`;
  ui.scene.tabIndex = phase === 'playing' ? 0 : -1;
}

function selectStageOptions() {
  ui['stage-list'].replaceChildren(...STAGES.map((stage, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'stage-option';
    button.setAttribute('aria-current', String(index === state.index));
    const number = document.createElement('span');
    number.textContent = twoDigits(index + 1) + (save.best[index] ? ' · Cleared' : '');
    button.append(number, stage.name);
    button.addEventListener('click', () => {
      load(index, 'title');
      ui['stage-picker'].focus();
    });
    return button;
  }));
}

function releaseDrag() {
  if (!drag) return;
  const pointer = drag.pointer;
  drag = null;
  if (ui.scene.hasPointerCapture(pointer)) ui.scene.releasePointerCapture(pointer);
}

function load(index, phase) {
  if (!Number.isInteger(index) || !STAGES[index]) return false;
  releaseDrag();
  keyboardSelection = null;
  outcomeDelay = 0;
  ui.outcome.close();
  ui['select-stage'].close();
  ui.effects.replaceChildren();
  popups = [];
  game.load(index, phase);
  updateHud();
  visual?.makeBoard(state.board);
  if (phase === 'playing') {
    ui.scene.focus({ preventScroll: true });
    audio.play('open');
  }
  return true;
}

function showOutcome() {
  const last = state.index === STAGES.length - 1;
  const paused = state.phase === 'paused';
  const victory = state.phase === 'victory';
  ui['outcome-kicker'].textContent = victory && last ? 'All chambers cleared' : STAGES[state.index].name;
  ui['outcome-title'].textContent = paused ? 'Paused' : victory ? 'Chamber clear' : 'Out of moves';
  ui['outcome-detail'].textContent = paused
    ? `${state.moves} moves left`
    : victory ? `${format.format(state.score)} points · ${state.moves} moves left`
    : `${state.tiles} ${state.tiles === 1 ? 'tile' : 'tiles'} left in the chamber`;
  nextOutcome = paused ? 'resume' : victory ? (last ? 'menu' : 'next_level') : 'restart';
  ui['outcome-primary'].textContent = paused ? 'Resume' : victory ? (last ? 'Choose a stage' : 'Next stage') : 'Try again';
  ui['outcome-retry'].hidden = !paused;
  ui['outcome-menu'].hidden = victory && last;
  if (!ui.outcome.open) ui.outcome.showModal();
  ui['outcome-primary'].focus();
}

function popup(center, result) {
  const element = document.createElement('span');
  element.className = 'popup';
  const tint = '#' + PALETTE[result.block.id].light.toString(16).padStart(6, '0');
  element.style.color = tint;
  element.textContent = `+${result.points}`;
  if (result.combo > 1) {
    const combo = document.createElement('small');
    combo.textContent = `Combo ×${result.combo}`;
    element.append(combo);
  }
  ui.effects.append(element);
  popups.push({ element, center, age: 0 });
}

function attempt(id, direction, steps) {
  if (typeof direction !== 'string' || !Object.hasOwn(DIRECTIONS, direction)) return false;
  const result = game.move(id, direction, steps);
  if (!result) {
    if (state.phase === 'playing') audio.play('blocked');
    return false;
  }
  if (result.gate) {
    const center = visual?.flash(result.block, result.gate);
    if (center) popup(center, result);
    audio.play('clear', id, result.combo);
    if (keyboardSelection === id) keyboardSelection = state.board.blocks[0]?.id ?? null;
  } else {
    audio.play('slide');
  }
  if (state.phase === 'victory' || state.phase === 'gameover') {
    releaseDrag();
    outcomeDelay = reducedMotion ? 0.19 : 0.68;
    audio.play(state.phase === 'victory' ? 'win' : 'loss');
    if (state.phase === 'victory') {
      save.best[state.index] = Math.max(Number(save.best[state.index]) || 0, state.score);
      persist();
    }
  }
  updateHud();
  return true;
}

function sendAction(action, payload = {}) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  const data = action && typeof action === 'object' ? action : payload ?? {};
  switch (name) {
    case 'start':
    case 'restart':
      return load(data.level === undefined ? state.index : data.level - 1, 'playing');
    case 'select_stage':
      return load(data.level - 1, 'title');
    case 'next_level':
      return state.phase === 'victory' && load(state.index + 1, 'playing');
    case 'pause':
      if (state.phase !== 'playing') return false;
      releaseDrag();
      state.phase = 'paused';
      updateHud();
      showOutcome();
      return true;
    case 'resume':
      if (state.phase !== 'paused') return false;
      ui.outcome.close();
      state.phase = 'playing';
      updateHud();
      ui.scene.focus({ preventScroll: true });
      return true;
    case 'menu':
      if (!load(state.index, 'title')) return false;
      selectStageOptions();
      ui['select-stage'].showModal();
      return true;
    // Example: sendAction({ type: 'slide', id: 'A', direction: 'left', steps: 2 }).
    case 'move':
    case 'slide':
      return attempt(data.id ?? data.blockId, data.direction, data.steps ?? 1);
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const phase = phaseMap[state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: drag?.x ?? state.x, z: drag?.z ?? state.z } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: state.score, level: state.index + 1, moves: state.moves, tiles: state.tiles,
      cleared: state.total - state.tiles, combo: state.combo, bestCombo: state.bestCombo,
      tick: state.tick, elapsed: state.elapsed,
    };
  },
  sendAction, runSelfTests,
};

function jewelAt(point) {
  if (!point) return null;
  const x = Math.round(point.x);
  const z = Math.round(point.z);
  return state.board.blocks.find(block => block.shape.some(cell => block.x + cell.x === x && block.z + cell.z === z));
}

ui.scene.addEventListener('pointerdown', event => {
  if (!visual || drag || state.phase !== 'playing' || event.button !== 0) return;
  if (event.clientX > innerWidth - 104 && event.clientY < 48) return;
  const start = visual.ground(event.clientX, event.clientY);
  const block = jewelAt(start);
  if (!block) return;
  event.preventDefault();
  ui.scene.focus({ preventScroll: true });
  audio.unlock();
  audio.play('pick', block.id);
  keyboardSelection = null;
  drag = { id: block.id, block, pointer: event.pointerId, start, axis: null, x: block.x, z: block.z, steps: 0 };
  ui.scene.setPointerCapture(event.pointerId);
});

function trackDrag(event) {
  if (!visual || !drag || drag.pointer !== event.pointerId) return;
  const point = visual.ground(event.clientX, event.clientY);
  if (!point) return;
  const dx = point.x - drag.start.x;
  const dz = point.z - drag.start.z;
  if (!drag.axis) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) < TUNING.dragDeadZone) return;
    drag.axis = Math.abs(dx) >= Math.abs(dz) ? 'x' : 'z';
  }
  const horizontal = drag.axis === 'x';
  const delta = horizontal ? dx : dz;
  const direction = horizontal ? (delta > 0 ? 'right' : 'left') : (delta > 0 ? 'down' : 'up');
  const limit = slideLimit(state.board, drag.block, direction).steps;
  const preview = Math.min(Math.abs(delta), limit);
  const { x, z } = DIRECTIONS[direction];
  drag.direction = direction;
  drag.steps = Math.min(limit, Math.floor(preview + 1 - TUNING.snapDistance));
  drag.x = drag.block.x + x * preview;
  drag.z = drag.block.z + z * preview;
  drag.blocked = Math.abs(delta) >= TUNING.snapDistance && !limit;
}

ui.scene.addEventListener('pointermove', event => {
  if (drag) {
    trackDrag(event);
    return;
  }
  if (!visual || state.phase !== 'playing' || event.pointerType === 'touch') return;
  const block = jewelAt(visual.ground(event.clientX, event.clientY));
  ui.scene.style.cursor = block ? 'grab' : '';
  visual.hover(block?.id);
});
ui.scene.addEventListener('pointerleave', () => visual?.hover(null));
ui.scene.addEventListener('pointerup', event => {
  if (!drag || drag.pointer !== event.pointerId) return;
  trackDrag(event);
  const { id, direction, steps, blocked } = drag;
  releaseDrag();
  if (steps > 0) attempt(id, direction, steps);
  else if (blocked) audio.play('blocked');
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  ui.scene.addEventListener(type, event => { if (drag?.pointer === event.pointerId) releaseDrag(); });
}

document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (state.phase === 'playing' && event.key === 'Escape') {
    event.preventDefault();
    sendAction('pause');
  }
  if (state.phase !== 'playing' || event.target !== ui.scene || drag) return;
  const blocks = state.board.blocks;
  const key = event.key.toLowerCase();
  const direction = { arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right' }[key];
  if (!direction && key !== 'q' && key !== 'e') return;
  event.preventDefault();
  audio.unlock();
  if (direction) {
    keyboardSelection ??= blocks[0]?.id;
    attempt(keyboardSelection, direction, 1);
  } else {
    const current = blocks.findIndex(block => block.id === keyboardSelection);
    const change = current === -1 ? (key === 'q' ? blocks.length : 1) : (key === 'q' ? -1 : 1);
    keyboardSelection = blocks[(current + change + blocks.length) % blocks.length]?.id ?? null;
    audio.play('pick', keyboardSelection);
  }
});

ui.play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
ui.retry.addEventListener('click', () => { audio.unlock(); sendAction('restart'); });
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.sound.addEventListener('click', () => {
  save.muted = !save.muted;
  updateSound();
  audio.unlock();
  persist();
});
ui['stage-picker'].addEventListener('click', () => {
  selectStageOptions();
  ui['select-stage'].showModal();
});
ui['close-picker'].addEventListener('click', () => ui['select-stage'].close());
ui['outcome-primary'].addEventListener('click', () => { audio.unlock(); sendAction(nextOutcome); });
ui['outcome-menu'].addEventListener('click', () => sendAction('menu'));
ui['outcome-retry'].addEventListener('click', () => { audio.unlock(); sendAction('restart'); });
ui.outcome.addEventListener('cancel', event => {
  event.preventDefault();
  if (state.phase === 'paused') sendAction('resume');
});

updateSound();
updateHud();
try {
  visual = createRenderer(ui.scene, ui['board-slot']);
  visual.makeBoard(state.board);
  new ResizeObserver(() => visual.resize()).observe(ui['board-slot']);
  window.addEventListener('resize', () => visual.resize());
} catch (error) {
  ui.notice.textContent = 'The 3D board needs WebGL. Enable hardware acceleration and reload.';
  ui.notice.hidden = false;
  console.error(error);
}

let lastTime;
document.addEventListener('visibilitychange', () => {
  lastTime = undefined;
  if (document.hidden) releaseDrag();
});
function frame(time) {
  const dt = Math.min(TUNING.maxDelta, Math.max(0, (time - (lastTime ?? time)) / 1000));
  lastTime = time;
  game.update(dt);
  if (visual) {
    visual.draw(dt, state.phase, drag, keyboardSelection);
    if (popups.length) {
      const rect = ui.effects.getBoundingClientRect();
      popups = popups.filter(item => {
        if (state.phase !== 'paused') item.age += dt;
        if (item.age >= 0.76) {
          item.element.remove();
          return false;
        }
        const point = visual.project(item.center.x, item.center.z);
        item.element.style.left = `${Math.max(18, Math.min(rect.width - 18, point.x - rect.left))}px`;
        item.element.style.top = `${point.y - rect.top - 12 - (reducedMotion ? 0 : item.age * 58)}px`;
        item.element.style.opacity = String(Math.min(1, (0.76 - item.age) * 5));
        return true;
      });
    }
  }
  if (outcomeDelay > 0) {
    outcomeDelay -= dt;
    if (outcomeDelay <= 0) showOutcome();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('chamber-block-clear');
