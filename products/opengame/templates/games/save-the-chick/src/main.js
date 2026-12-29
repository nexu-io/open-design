import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { createAudio } from './audio.js';
import { RULES, STAGES, VIEW } from './config.js';
import { changePhase, controlsAt, createGame, interact, isSlider, nearestSlot, runSelfTests, stepGame } from './game.js';
import { createRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const root = byId('game');
const game = createGame();
const audio = createAudio();
const pointer = { drag: null, focus: null };
const storageSlot = 'opengame.save-the-chick.v2';
const nodes = {
  title: byId('title-screen'), picker: byId('stage-picker'), select: byId('stage-select'),
  grid: byId('stage-grid'), label: byId('stage-label'), choice: byId('stage-choice'),
  progress: byId('progress'), hud: byId('hud'), stage: byId('stage-number'),
  name: byId('stage-name'), rescue: byId('rescue-count'), hint: byId('hint'),
  overlay: byId('overlay'), heading: byId('overlay-title'), detail: byId('overlay-detail'),
  mark: byId('result-mark'), primary: byId('overlay-primary'), secondary: byId('overlay-secondary'),
  announcement: byId('announcement'),
};
const playButton = nodes.title.querySelector('[data-action="start"]');
const soundButtons = root.querySelectorAll('[data-action="sound"]');

let saved = { records: {}, muted: false };
try {
  const data = JSON.parse(sdkStorage.getItem(storageSlot));
  if (data?.records && typeof data.records === 'object') {
    saved = { records: data.records, muted: data.muted === true };
  }
} catch {
  // Progress remains usable in memory when browser storage is disabled.
}
let pickerOpen = false;
let renderedPhase;
let accumulator = 0;
let lastFrame;
let renderer;

function persist() {
  try { sdkStorage.setItem(storageSlot, JSON.stringify(saved)); } catch { /* Storage is optional. */ }
}

function syncSound() {
  soundButtons.forEach(button => {
    button.setAttribute('aria-pressed', String(saved.muted));
    button.setAttribute('aria-label', saved.muted ? 'Unmute sound' : 'Mute sound');
    if (!button.classList.contains('sound-button')) button.textContent = saved.muted ? 'Unmute' : 'Mute';
  });
}

function scoreVictory() {
  const record = saved.records[game.index];
  saved.records[game.index] = {
    score: Math.max(game.score, record?.score ?? 0),
    stars: Math.max(game.stars, record?.stars ?? 0),
  };
  persist();
}

const stageButtons = STAGES.map((stage, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.action = 'select_stage';
  button.dataset.stage = String(index + 1);
  button.append(String(index + 1), document.createElement('span'));
  nodes.grid.append(button);
  return button;
});

function focus(element) {
  element?.focus({ preventScroll: true });
}

function setPicker(open) {
  pickerOpen = open && game.phase === 'ready';
  syncView();
  focus(pickerOpen ? stageButtons[game.index] : nodes.select);
  return true;
}

function syncView() {
  const ready = game.phase === 'ready';
  const overlay = !ready && game.phase !== 'playing';
  const playing = game.phase === 'playing';
  const phaseChanged = renderedPhase !== game.phase;
  root.dataset.phase = game.phase;
  nodes.title.hidden = !ready;
  nodes.picker.hidden = !ready || !pickerOpen;
  nodes.hud.hidden = nodes.hint.hidden = ready;
  nodes.hud.inert = overlay;
  nodes.overlay.hidden = !overlay;
  canvas.tabIndex = playing ? 0 : -1;
  nodes.select.setAttribute('aria-expanded', String(pickerOpen));
  nodes.title.querySelector('.title-card').hidden = pickerOpen;
  if (game.phase === 'win' && phaseChanged) scoreVictory();

  const stageNumber = 'Stage ' + String(game.index + 1).padStart(2, '0');
  if (ready) {
    nodes.label.textContent = stageNumber + ' / ' + STAGES.length;
    nodes.choice.textContent = game.stage.name;
    const completed = STAGES.filter((_, index) => saved.records[index]?.stars > 0).length;
    nodes.progress.textContent = completed + ' of ' + STAGES.length + ' stages rescued';
    if (pickerOpen) stageButtons.forEach((button, index) => {
      const stars = Math.max(0, Math.min(3, Number(saved.records[index]?.stars) || 0));
      button.setAttribute('aria-current', String(game.index === index));
      button.setAttribute('aria-label', 'Stage ' + (index + 1) + ', ' + STAGES[index].name +
        (stars ? ', ' + stars + ' stars' : ''));
      button.lastChild.textContent = stars ? '★'.repeat(stars) : '';
    });
  } else {
    nodes.stage.textContent = stageNumber;
    nodes.name.textContent = game.stage.name;
    nodes.hint.textContent = game.stage.hint;
    nodes.rescue.textContent = game.rescued + '/' + game.chicks.length;
  }

  if (overlay) {
    const final = game.index === STAGES.length - 1;
    const content = {
      paused: ['Taking a breather?', game.stage.name, 'Resume', 'resume'],
      loss: ['Try another route', game.reason, 'Try again', 'restart'],
      win: [final ? 'Flock rescued!' : 'Safe and sound!', game.rescued + '/' + game.chicks.length +
        ' chicks home · ' + game.score + ' points', final ? 'Play again' : 'Next stage', final ? 'restart' : 'next_level'],
    }[game.phase];
    nodes.heading.textContent = content[0];
    nodes.detail.textContent = content[1];
    nodes.primary.textContent = content[2];
    nodes.primary.dataset.action = content[3];
    nodes.secondary.hidden = content[3] === 'restart';
    nodes.mark.textContent = game.phase === 'win' ? '★'.repeat(game.stars) + '☆'.repeat(3 - game.stars) : '';
    if (phaseChanged) focus(nodes.primary);
  }
  if (phaseChanged && ready) focus(playButton);
  if (phaseChanged && playing) focus(canvas);
  renderedPhase = game.phase;
}

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * VIEW.width / rect.width, y: (event.clientY - rect.top) * VIEW.height / rect.height };
}

function drainEvents() {
  for (const event of game.events.splice(0)) {
    renderer?.effect(event);
    audio.play(event.type, event.combo);
    if (event.type === 'rescue') {
      nodes.announcement.textContent = game.rescued + ' of ' + game.chicks.length + ' chicks rescued.';
    }
  }
}

function sendAction(action) {
  if (typeof action === 'string') action = { type: action };
  if (!action || typeof action !== 'object') return false;
  const type = action.type ?? action.action;
  if (type === 'sound') {
    saved.muted = !saved.muted;
    audio.setMuted(saved.muted);
    syncSound();
    persist();
    return true;
  }
  if (type === 'open_picker') return setPicker(true);
  if (type === 'close_picker') return setPicker(false);
  if (['interact', 'tap', 'drag', 'release', 'toggle', 'slide'].includes(type)) {
    const at = Number.isFinite(action.x) && Number.isFinite(action.y) ? controlsAt(game, action.x, action.y) : null;
    const id = action.id ?? action.target ?? at?.id ??
      (type === 'release' ? game.chicks.find(chick => chick.mode === 'waiting')?.id : undefined);
    const tile = game.tiles.find(tile => tile.id && tile.id === id);
    const destination = action.toX ?? action.x;
    const slot = action.slot ?? (type === 'drag' && isSlider(tile) && Number.isFinite(destination) ?
      nearestSlot(tile, destination) : undefined);
    const changed = interact(game, id, slot);
    if (changed) drainEvents();
    return changed;
  }
  const stage = action.stage === undefined ? game.index : Number(action.stage) - 1;
  if (!changePhase(game, type, stage)) return false;
  pickerOpen = false;
  pointer.focus = null;
  pointer.drag = null;
  accumulator = 0;
  if (type !== 'pause' && type !== 'resume') renderer?.reset();
  syncView();
  return true;
}

window.__omGame = {
  getState() {
    const liveChick = game.chicks.find(chick => chick.mode === 'falling' || chick.mode === 'sliding') ??
      game.chicks.find(chick => chick.mode === 'waiting');
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: liveChick?.x ?? 0, z: liveChick?.y ?? 0 } },
      phase: game.phase,
      result: game.result,
    };
  },
  getStats: () => ({
    score: game.score, level: game.index + 1, tick: game.tick, rescued: game.rescued,
    chicks: game.chicks.length, elapsed: game.elapsed, moves: game.moves, combo: game.combo, stars: game.stars,
  }),
  sendAction,
  runSelfTests,
};

renderer = createRenderer(canvas);
if (saved.muted) audio.setMuted(true);
syncSound();
syncView();
renderer.resize();
renderer.draw(game, 0, pointer);
new ResizeObserver(renderer.resize).observe(canvas);

root.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button === nodes.select) {
    setPicker(!pickerOpen);
    return;
  }
  audio.unlock();
  sendAction({ type: button.dataset.action, stage: button.dataset.stage });
  if (button.dataset.action === 'select_stage') focus(nodes.select);
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer.drag || event.button !== 0) return;
  const { x, y } = point(event);
  const hit = controlsAt(game, x, y);
  if (!hit) return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  pointer.drag = { id: hit.id, pointer: event.pointerId, startX: x, startY: y, x, moved: false };
  pointer.focus = hit.id;
});

canvas.addEventListener('pointermove', event => {
  const drag = pointer.drag;
  if (!drag || drag.pointer !== event.pointerId) return;
  const { x, y } = point(event);
  drag.x = x;
  drag.moved ||= Math.hypot(x - drag.startX, y - drag.startY) > 12;
});

canvas.addEventListener('pointerup', event => {
  const drag = pointer.drag;
  if (!drag || drag.pointer !== event.pointerId) return;
  const { x, y } = point(event);
  const moved = drag.moved || Math.hypot(x - drag.startX, y - drag.startY) > 12;
  pointer.drag = null;
  pointer.focus = null;
  sendAction({ type: moved ? 'drag' : 'tap', id: drag.id, toX: x });
});

function cancelDrag(event) {
  if (pointer.drag?.pointer !== event.pointerId) return;
  pointer.drag = null;
  pointer.focus = null;
}
canvas.addEventListener('pointercancel', cancelDrag);
canvas.addEventListener('lostpointercapture', cancelDrag);

root.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (pickerOpen) setPicker(false);
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    else return;
    event.preventDefault();
    return;
  }
  if (event.target !== canvas || game.phase !== 'playing') return;
  if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  const controls = [...game.chicks.filter(chick => chick.mode === 'waiting'), ...game.tiles.filter(tile => tile.id)];
  if (!controls.length) return;
  const index = controls.findIndex(control => control.id === pointer.focus);
  if (event.key === 'Enter' || event.key === ' ') {
    audio.unlock();
    sendAction({ type: 'interact', id: controls[Math.max(0, index)].id });
  } else {
    const move = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const next = controls[index < 0 ? (move > 0 ? 0 : controls.length - 1) :
      (index + move + controls.length) % controls.length];
    pointer.focus = next.id;
    const label = { fork: 'Ramp', gate: 'Gate', bridge: 'Plank' }[next.type];
    nodes.announcement.textContent = label ? label + ', row ' + (next.row + 1) : 'Release ' + next.id.replace('-', ' ');
  }
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const rescued = game.rescued;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      stepGame(game, RULES.step);
      accumulator -= RULES.step;
    }
  } else {
    accumulator = 0;
  }
  drainEvents();
  if (game.phase !== renderedPhase || rescued !== game.rescued) syncView();
  renderer.draw(game, dt, pointer);
  requestAnimationFrame(frame);
}

document.addEventListener('visibilitychange', () => { lastFrame = undefined; accumulator = 0; });
requestAnimationFrame(frame);
bootstrapGameSdk('save-the-chick');
