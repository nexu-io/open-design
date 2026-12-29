import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { Jigsaw, runSelfTests } from './game.js';
import { DioramaView } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('world');
const tray = byId('pieces');
const slotLayer = byId('slots');
const stagePicker = byId('stage');
const modal = byId('modal');
const modalMain = byId('modal-main');
const dragImage = byId('drag-piece');
const instruction = byId('instruction');
const game = new Jigsaw();
const audio = createAudio();
let view;
let gesture;
let trayButtons = [];
let slotButtons = [];
let displayedPhase;
let displayedStage;
let wrongSlot = null;
let wrongUntil = 0;
let revealAt = 0;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

function sendAction(action, payload = {}) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const data = typeof action === 'object' && action ? action : payload;
  if (type === 'rotate') {
    if (!view || !Number.isFinite(data.radians) || !['ready', 'playing'].includes(game.phase)) return false;
    view.orbit(Math.max(-Math.PI, Math.min(Math.PI, data.radians)));
    return true;
  }
  const response = game.action(type, data);
  if (response?.type === 'snap') {
    audio.play('snap', response.combo);
    view?.snap(response);
    announce(game.stage.parts[response.slot].label + ' snapped into place.');
    if (response.complete) {
      revealAt = performance.now() + (view?.reducedMotion ? 0 : 720);
    }
  } else if (response?.type === 'miss') {
    audio.play('miss');
    wrongSlot = response.slot;
    wrongUntil = performance.now() + 440;
    announce('Different slot. Try another fit.');
  } else if (response && type === 'select_piece') {
    audio.play('lift');
    wrongSlot = null;
    announce(game.stage.parts[game.selected].label + ' selected.');
  } else if (response && ['start', 'restart', 'next_level', 'select_level', 'menu'].includes(type)) {
    if (type !== 'menu') audio.play('start');
    clearGesture();
    revealAt = 0;
    wrongSlot = null;
    displayedStage = undefined;
  } else if (response && type === 'pause') {
    clearGesture();
  }
  if (response && view) sync();
  return Boolean(response && response.type !== 'miss');
}

function announce(message) {
  byId('announcement').textContent = message;
}

function label(index) {
  return String(index + 1).padStart(2, '0');
}

function buildLayout() {
  const { stage, level } = game;
  view.build(stage);
  stagePicker.value = level;
  byId('stage-count').textContent = 'DIORAMA ' + label(level) + ' / ' + LEVELS.length;
  byId('stage-name').textContent = stage.name;
  byId('phase-stage').textContent = 'DIORAMA ' + label(level);
  byId('playing-name').textContent = stage.name;
  tray.style.setProperty('--columns', Math.min(5, stage.parts.length));
  tray.style.setProperty('--total', stage.parts.length);
  root.dataset.dense = String(stage.parts.length > 5);
  trayButtons = [];
  slotButtons = [];

  tray.replaceChildren(...game.order.map(index => {
    const part = stage.parts[index];
    const button = document.createElement('button');
    button.className = 'piece';
    button.title = part.label;
    button.dataset.piece = index;
    const image = new Image();
    image.src = view.thumbnail(part.kind);
    image.alt = '';
    image.draggable = false;
    const text = document.createElement('span');
    text.textContent = part.label;
    button.append(image, text);
    trayButtons[index] = button;
    return button;
  }));

  slotLayer.replaceChildren(...stage.parts.map((_, index) => {
    const button = document.createElement('button');
    button.className = 'slot';
    button.dataset.slot = index;
    button.setAttribute('aria-label', 'Empty slot ' + (index + 1));
    slotButtons.push(button);
    return button;
  }));
}

function updateTray() {
  const { placed, total, score } = game.getStats();
  byId('piece-count').textContent = placed + ' / ' + total;
  byId('score').textContent = score.toLocaleString();
  const progress = byId('progress');
  progress.style.width = (placed / total * 100) + '%';
  progress.parentElement.setAttribute('aria-valuenow', placed);
  progress.parentElement.setAttribute('aria-valuemax', total);

  instruction.textContent = wrongSlot !== null
    ? 'Different slot. Try another fit.'
    : game.selected === null ? 'Drag a piece to its matching slot.' : 'Find the fit for: ' + game.stage.parts[game.selected].label;

  trayButtons.forEach((button, index) => {
    button.disabled = game.placed.has(index);
    button.setAttribute('aria-pressed', game.selected === index);
  });
  slotButtons.forEach((button, index) => {
    button.hidden = game.placed.has(index);
    button.dataset.wrong = String(wrongSlot === index);
    button.title = game.selected === null ? 'Pick a part from the tray' : 'Try this slot';
  });
}

function sync() {
  const newLayout = displayedStage !== game.level;
  const phaseChanged = displayedPhase !== game.phase;
  if (newLayout) {
    buildLayout();
    displayedStage = game.level;
  }
  root.dataset.phase = game.phase;
  if (phaseChanged || newLayout) {
    if (game.phase !== 'paused') modal.hidden = true;
    if (game.phase === 'paused') showModal('pause');
    if (phaseChanged && displayedPhase === 'paused' && game.phase === 'playing') byId('pause').focus();
    if (phaseChanged && game.phase === 'ready') byId('play').focus();
    if (game.phase === 'playing' && newLayout && displayedPhase !== undefined) {
      trayButtons[game.order[0]].focus({ preventScroll: true });
    }
    displayedPhase = game.phase;
    view.resize();
  }
  updateTray();
}

function showModal(kind) {
  const paused = kind === 'pause';
  modal.dataset.kind = kind;
  byId('modal-kicker').textContent = paused ? 'WORKBENCH PAUSED' : 'DIORAMA COMPLETE';
  byId('modal-title').textContent = paused ? 'Take a breather' : game.stage.name;
  byId('modal-copy').textContent = paused ? game.stage.subtitle : game.score.toLocaleString() + ' points · ' + game.bestCombo + ' best streak';
  modalMain.textContent = paused ? 'Resume' : game.level === LEVELS.length - 1 ? 'Back to collection' : 'Next diorama';
  modal.hidden = false;
  modalMain.focus({ preventScroll: true });
  if (!paused) {
    audio.play('complete');
    announce(game.stage.name + ' complete. ' + game.score + ' points.');
  }
}

function chooseRelative(step) {
  sendAction('select_level', { level: (game.level + step + LEVELS.length) % LEVELS.length });
}

function local(event) {
  const { left, top } = root.getBoundingClientRect();
  return { x: event.clientX - left, y: event.clientY - top };
}

function nearestSlot(point) {
  const radius = Math.max(24, Math.min(33, root.clientWidth * .075));
  let best = radius;
  let result = null;
  view.slots.forEach(({ screen }, index) => {
    if (game.placed.has(index)) return;
    const distance = Math.hypot(point.x - screen.x, point.y - screen.y);
    if (distance >= best) return;
    best = distance;
    result = index;
  });
  return result;
}

function setHover(index) {
  slotButtons.forEach((button, slot) => {
    if (slot === index) button.dataset.hover = 'true';
    else delete button.dataset.hover;
  });
}

function clearGesture() {
  if (!gesture) return;
  const { target, id } = gesture;
  gesture = undefined;
  if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
  dragImage.hidden = true;
  setHover(null);
}

function bindControls() {
  byId('play').addEventListener('click', () => {
    audio.wake();
    sendAction('start');
  });
  byId('previous').addEventListener('click', () => chooseRelative(-1));
  byId('forward').addEventListener('click', () => chooseRelative(1));
  stagePicker.addEventListener('change', () => sendAction('select_level', { level: Number(stagePicker.value) }));
  byId('pause').addEventListener('click', () => sendAction('pause'));
  byId('sound').addEventListener('click', event => {
    audio.wake();
    const muted = audio.toggle();
    event.currentTarget.setAttribute('aria-pressed', muted);
    event.currentTarget.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    if (!muted) audio.play('lift');
  });
  byId('turn-left').addEventListener('click', () => sendAction('rotate', { radians: -.58 }));
  byId('turn-right').addEventListener('click', () => sendAction('rotate', { radians: .58 }));
  modalMain.addEventListener('click', () => {
    if (game.phase === 'paused') sendAction('resume');
    else if (game.level === LEVELS.length - 1) sendAction('select_level', { level: 0 });
    else sendAction('next_level');
  });
  byId('replay').addEventListener('click', () => sendAction('restart'));
  byId('menu').addEventListener('click', () => sendAction('menu'));

  tray.addEventListener('pointerdown', event => {
    const tile = event.target.closest('.piece');
    if (!tile || gesture || event.button !== 0) return;
    audio.wake();
    const piece = Number(tile.dataset.piece);
    if (!sendAction('select_piece', { piece })) return;
    gesture = { type: 'part', id: event.pointerId, target: tile, start: local(event), moved: false };
    tile.setPointerCapture(event.pointerId);
    dragImage.src = view.thumbnail(game.stage.parts[piece].kind);
  });
  tray.addEventListener('click', event => {
    const tile = event.target.closest('.piece');
    if (!tile || event.detail !== 0) return;
    audio.wake();
    if (sendAction('select_piece', { piece: Number(tile.dataset.piece) })) {
      slotButtons.find(button => !button.hidden)?.focus();
    }
  });
  slotLayer.addEventListener('click', event => {
    const button = event.target.closest('.slot');
    if (!button) return;
    if (game.selected === null) {
      announce('Pick a part from the tray first.');
      if (event.detail === 0) trayButtons.find(tile => !tile.disabled)?.focus();
      return;
    }
    const placed = sendAction('place_piece', { slot: Number(button.dataset.slot) });
    if (placed && event.detail === 0 && game.phase === 'playing') {
      game.order.map(index => trayButtons[index]).find(tile => !tile.disabled)?.focus();
    }
  });
  canvas.addEventListener('pointerdown', event => {
    if (gesture || event.button !== 0 || !['ready', 'playing'].includes(game.phase)) return;
    gesture = { type: 'orbit', id: event.pointerId, target: canvas, x: event.clientX };
    canvas.setPointerCapture(event.pointerId);
  });

  root.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    if (gesture.type === 'orbit') {
      view.orbit((gesture.x - event.clientX) * RULES.orbitSpeed);
      gesture.x = event.clientX;
      return;
    }
    const point = local(event);
    gesture.moved ||= Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) > RULES.dragThreshold;
    if (!gesture.moved) return;
    dragImage.hidden = false;
    dragImage.style.transform = 'translate3d(' + (point.x - 51) + 'px,' + (point.y - 67) + 'px,0)';
    setHover(nearestSlot(point));
  });
  root.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    const slot = gesture.type === 'part' && gesture.moved ? nearestSlot(local(event)) : null;
    clearGesture();
    if (slot !== null) sendAction('place_piece', { slot });
  });
  function cancelPointer(event) {
    if (gesture?.id === event.pointerId) clearGesture();
  }
  root.addEventListener('pointercancel', cancelPointer);
  root.addEventListener('lostpointercapture', cancelPointer);
  window.addEventListener('blur', clearGesture);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (game.phase === 'playing') sendAction('pause');
      else if (game.phase === 'paused') sendAction('resume');
    }
    if (event.key !== 'Tab' || modal.hidden) return;
    const first = modalMain;
    const last = byId('menu');
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
}

function frame(now) {
  const dt = Math.min(RULES.maxStep, Math.max(0, (now - frame.previous) / 1000));
  frame.previous = now;
  game.update(dt);
  view.draw(game, dt);
  if (game.phase === 'playing') {
    slotButtons.forEach((button, index) => {
      const { x, y } = view.slots[index].screen;
      button.style.transform = 'translate3d(' + (x - 17) + 'px,' + (y - 17) + 'px,0)';
    });
  }
  if (wrongSlot !== null && now >= wrongUntil) {
    wrongSlot = null;
    updateTray();
  }
  if (revealAt && now >= revealAt && game.phase === 'win') {
    revealAt = 0;
    showModal('win');
  }
  requestAnimationFrame(frame);
}

function init() {
  try {
    view = new DioramaView(canvas, byId('effects'), byId('composition'));
    LEVELS.forEach((stage, index) => stagePicker.add(new Option(label(index) + ' · ' + stage.name, index)));
    sync();
    bindControls();
    new ResizeObserver(() => view.resize()).observe(root);
    window.addEventListener('resize', () => view.resize());
    frame.previous = performance.now();
    requestAnimationFrame(frame);
  } catch (error) {
    byId('error').hidden = false;
    byId('play').disabled = true;
    console.error(error);
  }
}

init();
bootstrapGameSdk('model-jigsaw-3d');
