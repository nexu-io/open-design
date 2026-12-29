import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const game = createGame();
const audio = createAudio();
const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'world', 'world-labels', 'title-view', 'stage-index', 'stage-name', 'previous', 'following', 'play',
  'hud', 'shift-index', 'shift-name', 'coins', 'timer', 'time', 'sales', 'progress-fill', 'play-tools',
  'objective', 'carry', 'joystick', 'thumb', 'pause', 'sound', 'dialog', 'dialog-kicker', 'dialog-title',
  'dialog-copy', 'dialog-primary', 'dialog-secondary', 'render-error',
].map(id => [id, byId(id)]));

let renderer;
let shownPhase;
let renderedState;
let dialogAction = 'resume';
let pointer = null;
let muted = false;
const held = new Set();
const track = ui['progress-fill'].parentElement;
const pad = ui.joystick;
const thumb = ui.thumb;
const motion = {
  w: [0, -1], arrowup: [0, -1], a: [-1, 0], arrowleft: [-1, 0],
  s: [0, 1], arrowdown: [0, 1], d: [1, 0], arrowright: [1, 0],
};
const number = value => String(value).padStart(2, '0');

function write(node, value) {
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function paintHud(hint = game.guidance()) {
  const state = game.state;
  const { phase, recipe, level } = state;
  const outcome = phase === 'win' || phase === 'loss';
  const stageNumber = number(level + 1);
  if (phase !== shownPhase || state !== renderedState) {
    const phaseChanged = phase !== shownPhase;
    ui['title-view'].hidden = phase !== 'ready';
    ui.hud.hidden = phase === 'ready';
    ui['play-tools'].hidden = phase !== 'playing';
    ui.dialog.hidden = !outcome && phase !== 'paused';
    write(ui['stage-index'], `STAGE ${stageNumber} / ${LEVELS.length}`);
    write(ui['stage-name'], recipe.name);
    ui.previous.disabled = level === 0;
    ui.following.disabled = level === LEVELS.length - 1;
    write(ui['shift-index'], `SHIFT ${stageNumber}`);
    write(ui['shift-name'], recipe.name);
    if (!ui.dialog.hidden) {
      const won = phase === 'win';
      const final = won && level === LEVELS.length - 1;
      write(ui['dialog-kicker'], `SHIFT ${stageNumber} · ${recipe.name.toUpperCase()}`);
      write(ui['dialog-title'], final ? 'Market champion!' : won ? 'Shift complete!' : outcome ? 'Closing time!' : 'Shift paused');
      write(ui['dialog-copy'], won ? `${state.sales} shoppers served and ${state.coins} coins earned.`
        : outcome ? `You served ${state.sales} of ${recipe.sales} shoppers before closing.` : 'Pick up right where you left off.');
      dialogAction = phase === 'paused' ? 'resume' : won && !final ? 'next_level' : 'restart';
      write(ui['dialog-primary'], phase === 'paused' ? 'Resume' : won && !final ? 'Next stage' : 'Play again');
      if (phaseChanged) ui['dialog-primary'].focus({ preventScroll: true });
    } else if (shownPhase === 'paused' || shownPhase === 'win' || shownPhase === 'loss') {
      (phase === 'ready' ? ui.play : ui.pause).focus({ preventScroll: true });
    }
    shownPhase = phase;
    renderedState = state;
  }

  if (phase === 'ready') return;
  const seconds = Math.ceil(state.remaining);
  write(ui.coins, state.coins);
  write(ui.time, `${Math.floor(seconds / 60)}:${number(seconds % 60)}`);
  ui.timer.classList.toggle('urgent', seconds <= 15);
  write(ui.sales, `${state.sales} / ${recipe.sales} shoppers`);
  write(ui.objective, hint.text);
  write(ui.carry, `${state.player.carry} / ${RULES.carry}`);
  ui['progress-fill'].style.width = `${100 * state.sales / recipe.sales}%`;
  track.setAttribute('aria-valuemax', recipe.sales);
  track.setAttribute('aria-valuenow', state.sales);
}

function sendAction(action) {
  const before = game.state;
  const phase = before.phase;
  const accepted = game.action(action);
  if (accepted && (before !== game.state || phase !== game.state.phase)) {
    clearInput();
    if (before !== game.state) renderer?.clearEffects();
    paintHud();
  }
  return accepted;
}

window.__omGame = { getState: game.getState, getStats: game.getStats, sendAction, runSelfTests };

function resetPad() {
  if (pointer?.element.hasPointerCapture(pointer.id)) pointer.element.releasePointerCapture(pointer.id);
  pointer = null;
  pad.classList.remove('floating');
  pad.style.left = '';
  pad.style.top = '';
  thumb.style.transform = '';
}

function keyVector() {
  let x = 0;
  let z = 0;
  for (const key of held) {
    x += motion[key][0];
    z += motion[key][1];
  }
  game.action({ type: 'move', x, z });
}

function clearInput() {
  held.clear();
  resetPad();
  keyVector();
}

function steer(event) {
  if (event.pointerId !== pointer?.id) return;
  const dx = event.clientX - pointer.x;
  const dz = event.clientY - pointer.y;
  const radius = 33;
  const range = Math.max(radius, Math.hypot(dx, dz));
  const x = dx / range;
  const z = dz / range;
  thumb.style.transform = `translate(${x * radius}px, ${z * radius}px)`;
  game.action({ type: 'move', x, z });
}

function startDrag(event) {
  if (game.state.phase !== 'playing' || pointer || event.button !== 0) return;
  event.preventDefault();
  const element = event.currentTarget;
  const fixed = element === pad;
  const bounds = pad.getBoundingClientRect();
  pointer = {
    element, id: event.pointerId,
    x: fixed ? bounds.left + bounds.width / 2 : event.clientX,
    y: fixed ? bounds.top + bounds.height / 2 : event.clientY,
  };
  element.setPointerCapture(event.pointerId);
  if (!fixed) {
    pad.classList.add('floating');
    pad.style.left = `${pointer.x}px`;
    pad.style.top = `${pointer.y}px`;
  }
  audio.enable();
  steer(event);
}

function endDrag(event) {
  if (event.pointerId !== pointer?.id) return;
  resetPad();
  keyVector();
}

for (const element of [ui.world, pad]) {
  element.addEventListener('pointerdown', startDrag);
  element.addEventListener('pointermove', steer);
  element.addEventListener('pointerup', endDrag);
  element.addEventListener('pointercancel', endDrag);
  element.addEventListener('lostpointercapture', endDrag);
}

window.addEventListener('keydown', event => {
  const key = event.key.toLowerCase();
  if (key === 'escape') {
    if (!event.repeat) sendAction(game.state.phase === 'paused' ? 'resume' : 'pause');
  } else if (key in motion && game.state.phase === 'playing') {
    event.preventDefault();
    held.add(key);
    if (!pointer) keyVector();
  }
});
window.addEventListener('keyup', event => {
  if (held.delete(event.key.toLowerCase()) && !pointer) keyVector();
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

ui.previous.onclick = () => sendAction({ type: 'select_level', level: game.state.level });
ui.following.onclick = () => sendAction({ type: 'select_level', level: game.state.level + 2 });
ui.play.onclick = () => { audio.enable(); sendAction('start'); };
ui.pause.onclick = () => sendAction('pause');
ui.sound.onclick = () => {
  muted = !muted;
  audio.mute(muted);
  audio.enable();
  ui.sound.setAttribute('aria-pressed', muted);
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
};
ui['dialog-primary'].onclick = () => { audio.enable(); sendAction(dialogAction); };
ui['dialog-secondary'].onclick = () => sendAction('title');
ui.dialog.addEventListener('keydown', event => {
  if (event.key !== 'Tab') return;
  const primary = ui['dialog-primary'];
  const secondary = ui['dialog-secondary'];
  if ((event.shiftKey && document.activeElement === primary) || (!event.shiftKey && document.activeElement === secondary)) {
    event.preventDefault();
    (event.shiftKey ? secondary : primary).focus();
  }
});

paintHud();
try {
  renderer = createRenderer(ui.world, ui['world-labels']);
} catch (error) {
  console.error('Unable to initialize the market renderer.', error);
  ui['render-error'].hidden = false;
}

let previousTime = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  game.update(dt);
  for (const event of game.drain()) {
    renderer?.effect(event);
    audio.play(event.type, event.combo);
  }
  if (game.state.phase !== 'playing' && pointer) clearInput();
  const hint = game.guidance();
  paintHud(hint);
  audio.update(game.state.phase === 'playing');
  renderer?.draw(game.state, hint, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('monkey-mart-idle');
