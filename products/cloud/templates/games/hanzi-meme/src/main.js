import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES, VIEW, slotLayout, tileLayout } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const titleScreen = byId('title-screen');
const gameScreen = byId('game-screen');
const stage = byId('stage');
const start = byId('start');
const overlay = byId('overlay');
const controls = byId('board-controls');
const primary = byId('panel-primary');
const menu = byId('panel-menu');
const sound = byId('sound');
const feedback = byId('feedback');
const meter = byId('ink-meter');
const audio = createAudio();
const game = createGame(effect => {
  if (effect.type === 'open') renderer.clear();
  renderer.event(effect);
  audio.play(effect);
});
const renderer = createRenderer(canvas, game);
const { state } = game;
let drag = null;
let panelAction;
let displayedRound;
let shownPhase;

function formatStage(index) {
  return String(index + 1).padStart(2, '0');
}

LEVELS.forEach((entry, index) => {
  stage.add(new Option(`${formatStage(index)} · ${entry.title}`, index + 1));
});

meter.setAttribute('aria-valuemax', RULES.attempts);
const inkDrops = Array.from({ length: RULES.attempts }, () => {
  const drop = document.createElement('span');
  drop.className = 'ink-drop';
  drop.setAttribute('aria-hidden', 'true');
  meter.append(drop);
  return drop;
});

function setText(element, value) {
  if (element.textContent !== String(value)) element.textContent = value;
}

function makeControl(rect, label, identifier, input) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'board-control';
  button.dataset.control = identifier;
  button.setAttribute('aria-label', label);
  Object.assign(button.style, {
    left: `${rect.x / VIEW.width * 100}%`, top: `${rect.y / VIEW.height * 100}%`,
    width: `${rect.w / VIEW.width * 100}%`, height: `${rect.h / VIEW.height * 100}%`,
  });
  button.addEventListener('click', () => dispatch(input));
  return button;
}

function syncControls() {
  const round = game.round();
  if (displayedRound !== round) {
    const buttons = tileLayout(round).map(tile =>
      makeControl(tile, `${tile.glyph} · ${tile.label}`, tile.id, { type: 'tap', id: tile.id }));
    slotLayout(round).forEach((slot, index) => {
      buttons.push(makeControl(slot, `落笔处 · ${slot.label}`, `slot-${index}`, { type: 'target', slot: index }));
    });
    controls.replaceChildren(...buttons);
    displayedRound = round;
  }
  for (const button of controls.children) {
    const id = button.dataset.control;
    const consumed = id.startsWith('slot-') ? state.filled[Number(id.slice(5))] : state.filled.includes(id);
    button.disabled = Boolean(consumed);
    if (state.selected === id) button.setAttribute('aria-pressed', 'true');
    else button.removeAttribute('aria-pressed');
  }
}

function sync() {
  const title = state.phase === 'title';
  const hasOverlay = !title && state.phase !== 'playing';
  titleScreen.hidden = !title;
  gameScreen.hidden = title;
  gameScreen.inert = hasOverlay;
  sound.inert = hasOverlay;
  overlay.hidden = !hasOverlay;

  if (title) {
    if (shownPhase && shownPhase !== 'title') start.focus({ preventScroll: true });
    shownPhase = state.phase;
    return;
  }

  const level = game.level();
  setText(byId('seal'), level.chapter[0]);
  setText(byId('progress'), `${formatStage(state.index)} / ${LEVELS.length}`);
  setText(byId('score'), state.score);
  setText(byId('chapter'), `第 ${formatStage(state.index)} 卷 · ${level.chapter}`);
  setText(byId('level-title'), level.title);
  setText(byId('clue'), level.clue);
  setText(feedback, state.feedback);
  meter.setAttribute('aria-valuenow', state.attempts);
  inkDrops.forEach((drop, index) => drop.classList.toggle('spent', index >= state.attempts));
  syncControls();

  if (hasOverlay) {
    const complete = state.index === LEVELS.length - 1;
    const panel = {
      paused: ['歇', '小歇片刻', '谜卷停在这一页。', '继续解谜', 'resume'],
      victory: ['解', complete ? '春卷题毕' : '谜底揭晓', level.reveal,
        complete ? '回看谜卷' : '翻到下一卷', complete ? 'title' : 'next_level'],
      gameover: ['再', '墨滴用尽', '蘸一笔新墨，再试这一卷。', '重开这卷', 'restart'],
    }[state.phase];
    const [seal, heading, copy, button, action] = panel;
    setText(byId('panel-seal'), seal);
    setText(byId('panel-title'), heading);
    setText(byId('panel-copy'), copy);
    setText(primary, button);
    menu.hidden = action === 'title';
    panelAction = action;
    if (shownPhase !== state.phase) primary.focus({ preventScroll: true });
  } else if (shownPhase && shownPhase !== state.phase && document.activeElement === document.body) {
    controls.firstElementChild?.focus({ preventScroll: true });
  }
  shownPhase = state.phase;
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (!['tap', 'place', 'target', 'hint'].includes(type)) drag = null;
  const accepted = game.action(action);
  if (state.phase !== 'playing') drag = null;
  sync();
  return accepted;
}

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction: dispatch,
  runSelfTests,
};

function at(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * VIEW.width / bounds.width,
    y: (event.clientY - bounds.top) * VIEW.height / bounds.height,
  };
}

function contains(rect, point) {
  return point.x >= rect.x && point.x <= rect.x + rect.w &&
    point.y >= rect.y && point.y <= rect.y + rect.h;
}

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || state.phase !== 'playing' || state.transition || drag) return;
  audio.unlock();
  const point = at(event);
  const round = game.round();
  const tile = tileLayout(round).find(entry => !state.filled.includes(entry.id) && contains(entry, point));
  const slot = slotLayout(round).findIndex(entry => contains(entry, point));
  if (!tile && slot < 0) return;
  event.preventDefault();
  drag = { ...point, id: tile?.id, slot, origin: point, pointer: event.pointerId, moved: false };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', event => {
  if (drag?.pointer !== event.pointerId || !drag.id || game.round().type !== 'place') return;
  const point = at(event);
  Object.assign(drag, point);
  drag.moved ||= Math.hypot(point.x - drag.origin.x, point.y - drag.origin.y) > 9;
  drag.slot = slotLayout(game.round()).findIndex(entry => contains(entry, point));
});

canvas.addEventListener('pointerup', event => {
  if (drag?.pointer !== event.pointerId) return;
  const { id, moved, origin } = drag;
  drag = null;
  const point = at(event);
  const slot = slotLayout(game.round()).findIndex(entry => contains(entry, point));
  if (id && (moved || (slot >= 0 && Math.hypot(point.x - origin.x, point.y - origin.y) > 9))) {
    if (slot >= 0) dispatch({ type: 'place', id, slot });
  } else if (id) {
    const tile = tileLayout(game.round()).find(entry => entry.id === id);
    if (tile && contains(tile, point)) dispatch({ type: 'tap', id });
  } else if (slot >= 0) dispatch({ type: 'target', slot });
});

function cancelPointer(event) {
  if (drag?.pointer === event.pointerId) drag = null;
}
// Pointer events own the gesture. Suppress the follow-up tap if it opened a dialog.
canvas.addEventListener('touchend', event => event.preventDefault(), { passive: false });
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);

document.addEventListener('click', event => {
  if (event.target.closest('button')) audio.unlock();
}, { capture: true });
start.addEventListener('click', () => dispatch({ type: 'start', level: Number(stage.value) }));
byId('hint').addEventListener('click', () => dispatch('hint'));
byId('pause').addEventListener('click', () => dispatch('pause'));
primary.addEventListener('click', () => dispatch(panelAction));
menu.addEventListener('click', () => dispatch('title'));
sound.addEventListener('click', () => {
  const muted = audio.toggle();
  sound.setAttribute('aria-pressed', String(muted));
  setText(sound.querySelector('span'), muted ? '关' : '开');
});
document.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (state.phase === 'playing' || state.phase === 'paused') {
      event.preventDefault();
      dispatch(state.phase === 'playing' ? 'pause' : 'resume');
    }
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const focusCycle = menu.hidden ? [primary] : [primary, menu];
    const index = focusCycle.indexOf(document.activeElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === focusCycle.length - 1)) {
      event.preventDefault();
      focusCycle[event.shiftKey ? focusCycle.length - 1 : 0].focus();
    }
  }
});

sync();
renderer.resize();
new ResizeObserver(renderer.resize).observe(canvas);
let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(RULES.maxDt, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.step(dt);
  if (state.phase === 'playing' && displayedRound !== game.round()) sync();
  const focused = document.activeElement?.matches(':focus-visible') ? document.activeElement.dataset.control : null;
  renderer.draw(dt, drag, focused);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('hanzi-meme');
