import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PulseAudio } from './audio.js';

const id = name => document.getElementById(name);
const ui = Object.fromEntries([
  'machine', 'arena', 'hud', 'score', 'stage-label', 'hud-stage-name', 'waves',
  'status', 'mute', 'session-controls', 'pause', 'restart', 'recall', 'title-screen',
  'campaign', 'endless', 'stage-picker', 'previous', 'selected-number', 'selected-name',
  'next', 'endless-description', 'play', 'dialog', 'dialog-stage', 'dialog-title',
  'dialog-description', 'results', 'result-score', 'result-chain', 'dialog-main',
  'dialog-restart', 'menu',
].map(name => [name, id(name)]));

const format = new Intl.NumberFormat('en-US');
const stageCode = level => String(level).padStart(2, '0');
const storageKey = 'ball-laser-bounce:mute';

function readMute() {
  try {
    return sdkStorage.getItem(storageKey) === 'true';
  } catch {
    return false;
  }
}

const audio = new PulseAudio(readMute());
const renderer = new Renderer(ui.arena);
const game = new Game(event => {
  renderer.event(event);
  audio.event(event);
});

let selectedStage = 0;
let selectedMode = 'campaign';
let pointer = null;
let keyboardAim = false;
let lastState = '';
let waveKey = '';
let dialogAction = '';
let rafPrevious = null;
let accumulated = 0;
const fixedStep = 1 / 120;

function show(node, visible) {
  if (node.hidden === visible) node.hidden = !visible;
}

function label(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function clearAim() {
  if (pointer !== null && ui.arena.hasPointerCapture(pointer)) ui.arena.releasePointerCapture(pointer);
  pointer = null;
  keyboardAim = false;
}

function setMute(muted) {
  audio.setMuted(muted);
  ui.mute.setAttribute('aria-pressed', String(muted));
  ui.mute.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
  label(ui.mute.querySelector('span'), muted ? 'Muted' : 'Sound');
  try {
    sdkStorage.setItem(storageKey, String(muted));
  } catch {
    // Storage can be unavailable in a sandboxed game preview.
  }
}

function changeCourse(mode = selectedMode, stage = selectedStage) {
  if (game.state !== 'title') return false;
  if (mode !== 'campaign' && mode !== 'endless') return false;
  selectedMode = mode;
  selectedStage = Math.min(STAGES.length - 1, Math.max(0, Number.isInteger(stage) ? stage : selectedStage));
  resetGame(selectedMode, selectedStage, 'title');
  return true;
}

function resetGame(mode, stage, state, carry = 0) {
  clearAim();
  renderer.reset();
  accumulated = 0;
  game.load(mode, stage, state, carry);
  if (state === 'playing') audio.event({ type: 'start' });
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  const type = data?.type ?? data?.action;
  let accepted = true;
  switch (type) {
    case 'start':
    case 'play': {
      const mode = data.mode === 'endless' || data.mode === 'campaign' ? data.mode : selectedMode;
      const index = Number.isInteger(data.level) ? data.level - 1 : selectedStage;
      audio.unlock();
      resetGame(mode, index, 'playing');
      selectedStage = game.stageIndex;
      selectedMode = game.mode;
      break;
    }
    case 'restart':
      audio.unlock();
      if (game.state === 'title') resetGame(selectedMode, selectedStage, 'playing');
      else resetGame(game.mode, game.stageIndex, 'playing', game.entryScore);
      break;
    case 'pause':
      if (game.state !== 'playing') return false;
      clearAim();
      game.state = 'paused';
      break;
    case 'resume':
      if (game.state !== 'paused') return false;
      audio.unlock();
      game.state = 'playing';
      break;
    case 'next_level':
      if (game.state !== 'victory' || game.stageIndex >= STAGES.length - 1) return false;
      audio.unlock();
      selectedStage = game.stageIndex + 1;
      resetGame('campaign', selectedStage, 'playing', game.score);
      break;
    case 'menu':
      resetGame(selectedMode, selectedStage, 'title');
      break;
    case 'select_mode':
      accepted = changeCourse(data.mode);
      break;
    case 'select_stage':
      accepted = changeCourse('campaign', Number.isInteger(data.level) ? data.level - 1 : selectedStage);
      break;
    case 'aim':
      accepted = data.angle === undefined ? game.aimAt(data.x, data.y) : game.aimAngle(data.angle);
      if (accepted) keyboardAim = true;
      break;
    case 'fire':
    case 'shoot':
    case 'launch':
    case 'primary':
      if (Number.isFinite(data.angle)) game.aimAngle(data.angle);
      else if (Number.isFinite(data.x) && Number.isFinite(data.y)) game.aimAt(data.x, data.y);
      audio.unlock();
      accepted = game.fire();
      if (accepted) clearAim();
      break;
    case 'recall':
    case 'fast_forward':
      accepted = game.recall();
      break;
    case 'mute':
    case 'toggle_mute':
      setMute(typeof data.value === 'boolean' ? data.value : !audio.muted);
      break;
    default:
      return false;
  }
  if (accepted) updateUI();
  return accepted;
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = Object.freeze({
  getState: () => __omStateObj(game.state),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction,
  runSelfTests,
});

function renderTitle() {
  const campaign = selectedMode === 'campaign';
  ui.campaign.setAttribute('aria-pressed', String(campaign));
  ui.endless.setAttribute('aria-pressed', String(!campaign));
  show(ui['stage-picker'], campaign);
  show(ui['endless-description'], !campaign);
  ui.previous.disabled = selectedStage === 0;
  ui.next.disabled = selectedStage === STAGES.length - 1;
  label(ui['selected-number'], 'Stage ' + stageCode(selectedStage + 1) + ' / ' + STAGES.length);
  label(ui['selected-name'], STAGES[selectedStage].name);
}

function renderDialog() {
  const paused = game.state === 'paused';
  const victory = game.state === 'victory';
  const complete = victory && game.stageIndex === STAGES.length - 1;
  label(ui['dialog-stage'], game.mode === 'endless' ? 'Endless · Turn ' + game.turn : game.stage.name);
  label(ui['dialog-title'], paused ? 'Paused' : complete ? 'Campaign clear' : victory ? 'Stage clear' : 'Game over');
  label(ui['dialog-description'], paused ? 'Your shot is right where you left it.'
    : complete ? 'All ten stages cleared.' : victory ? '+500 stage bonus'
      : 'A block reached the danger line.');
  label(ui['result-score'], format.format(game.score));
  label(ui['result-chain'], String(game.bestChain));
  show(ui.results, !paused);
  show(ui['dialog-restart'], paused || victory);
  dialogAction = paused ? 'resume' : complete ? 'menu' : victory ? 'next_level' : 'restart';
  label(ui['dialog-main'], paused ? 'Resume' : complete ? 'Stage select' : victory ? 'Next stage' : 'Try again');
}

function updateUI() {
  const title = game.state === 'title';
  const modal = !title && game.state !== 'playing';
  show(ui['title-screen'], title);
  show(ui.hud, !title);
  show(ui.status, !title);
  show(ui['session-controls'], !title);
  show(ui.dialog, modal);
  ui.mute.closest('footer').inert = modal;
  ui.arena.inert = modal || title;

  if (title) {
    renderTitle();
  } else {
    label(ui.score, format.format(game.score));
    const endless = game.mode === 'endless';
    label(ui['stage-label'], endless ? 'Endless' : 'Stage ' + stageCode(game.level));
    label(ui['hud-stage-name'], endless ? 'Sector ' + stageCode(game.level) : game.stage.name);
    const total = endless ? 0 : game.stage.rows.length;
    const key = total + ':' + game.deployed;
    if (key !== waveKey) {
      waveKey = key;
      const marks = Array.from({ length: total }, (_, i) => {
        const mark = document.createElement('i');
        mark.classList.toggle('live', i < game.deployed);
        return mark;
      });
      ui.waves.replaceChildren(...marks);
    }
    const status = game.phase === 'aim' ? 'Drag to aim · Release to fire'
      : game.phase === 'volley' ? 'Plasma in play · Turn ' + game.turn
        : game.phase === 'recall' ? 'Reeling in plasma' : 'Turn ' + game.turn + ' · Blocks advancing';
    label(ui.status, status);
    ui.recall.disabled = game.phase !== 'volley';
  }

  if (game.state === lastState) return;
  const previous = lastState;
  lastState = game.state;
  ui.machine.dataset.state = game.state;
  if (modal) {
    renderDialog();
    ui['dialog-main'].focus({ preventScroll: true });
  } else if (game.state === 'playing') {
    ui.arena.focus({ preventScroll: true });
  } else if (previous) {
    ui.play.focus({ preventScroll: true });
  }
}

const click = (name, action) => ui[name].addEventListener('click', action);
click('campaign', () => sendAction({ type: 'select_mode', mode: 'campaign' }));
click('endless', () => sendAction({ type: 'select_mode', mode: 'endless' }));
click('previous', () => sendAction({ type: 'select_stage', level: selectedStage }));
click('next', () => sendAction({ type: 'select_stage', level: selectedStage + 2 }));
for (const action of ['play', 'restart', 'pause', 'recall', 'mute', 'menu']) {
  click(action, () => sendAction(action));
}
click('dialog-main', () => sendAction(dialogAction));
click('dialog-restart', () => sendAction('restart'));

function aimPointer(event) {
  const rect = ui.arena.getBoundingClientRect();
  const x = (event.clientX - rect.left) * FIELD.width / rect.width;
  const y = (event.clientY - rect.top) * FIELD.height / rect.height;
  return game.aimAt(x, y);
}

ui.arena.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointer !== null || !aimPointer(event)) return;
  event.preventDefault();
  audio.unlock();
  pointer = event.pointerId;
  ui.arena.setPointerCapture(pointer);
  ui.arena.focus({ preventScroll: true });
});
ui.arena.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) aimPointer(event);
});
ui.arena.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  aimPointer(event);
  sendAction('fire');
  clearAim();
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  ui.arena.addEventListener(type, event => {
    if (event.pointerId === pointer) clearAim();
  });
}

document.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === 'Tab' && !ui.dialog.hidden) {
    const buttons = [...ui.dialog.querySelectorAll('button')].filter(button => !button.hidden);
    const current = buttons.indexOf(document.activeElement);
    if ((event.shiftKey && current <= 0) || (!event.shiftKey && current === buttons.length - 1)) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
    }
    return;
  }
  if ((event.key === 'Escape' || event.key.toLowerCase() === 'p') && !event.repeat) {
    if (sendAction(game.state === 'paused' ? 'resume' : 'pause')) event.preventDefault();
  } else if (game.state === 'playing') {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const direction = event.key === 'ArrowLeft' ? -1 : 1;
      sendAction({ type: 'aim', angle: game.angle + 0.055 * direction });
      ui.arena.focus({ preventScroll: true });
    } else if (event.code === 'Space' && !event.repeat && !event.target.closest('button')) {
      event.preventDefault();
      sendAction('fire');
    } else if (event.key.toLowerCase() === 'f' && !event.repeat) {
      if (sendAction('recall')) event.preventDefault();
    }
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  rafPrevious = null;
  accumulated = 0;
});

new ResizeObserver(() => renderer.resize()).observe(ui.arena);
setMute(audio.muted);
updateUI();
renderer.draw(game, false);

function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - (rafPrevious ?? now)) / 1000));
  rafPrevious = now;
  if (game.state === 'playing') {
    accumulated += dt;
    while (accumulated >= fixedStep && game.state === 'playing') {
      game.update(fixedStep);
      accumulated -= fixedStep;
    }
  } else {
    accumulated = 0;
  }
  renderer.update(game.state === 'paused' ? 0 : dt, game);
  renderer.draw(game, pointer !== null || keyboardAim);
  updateUI();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('ball-laser-bounce');
