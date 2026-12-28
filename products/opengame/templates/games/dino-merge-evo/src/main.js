import { bootstrapGameSdk } from './sdk.js';
import { BOARD, DINOS, MODES, RULES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { HerdAudio } from './audio.js';

const game = new Game();
const sound = new HerdAudio();
const dom = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const root = document.querySelector('.game');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const scoreFormat = new Intl.NumberFormat('en');
let renderer;
let gesture = null;
let hover = null;
let keyboardCell = 0;
let lastFrame = null;
let lastScene;
let notice = '';
let noticeTime = 0;
let modalAction = '';

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: dispatch,
  runSelfTests,
};

function show(element, visible) { element.hidden = !visible; }

function write(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function dispatch(action) {
  const changed = game.sendAction(action);
  if (!changed) return false;
  const type = typeof action === 'string' ? action : action.type;
  if (['start', 'restart', 'next_level', 'title'].includes(type)) {
    noticeTime = 0;
    keyboardCell = 0;
  }
  if (game.scene !== 'planning') {
    gesture = null;
    hover = null;
  }
  updateHUD();
  return true;
}

function updateHUD() {
  const { scene, level, mode } = game;
  const stage = STAGES[level];
  const title = scene === 'title';
  const modal = ['paused', 'victory', 'gameover'].includes(scene);
  root.classList.toggle('in-match', !title);
  show(dom.title, title);
  show(dom.hud, !title);
  show(dom.modal, modal);
  dom.hud.inert = modal;
  dom.world.inert = title || modal;
  if (title) {
    write(dom['stage-number'], 'Stage ' + String(level + 1).padStart(2, '0') + ' / ' + STAGES.length + ' · ' + stage.biome);
    write(dom['stage-name'], stage.name);
    dom['stage-prev'].disabled = level === 0;
    dom['stage-next'].disabled = level === STAGES.length - 1;
    modeButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
  } else {
    const stats = game.getStats();
    const planning = scene === 'planning';
    write(dom['hud-stage'], 'Stage ' + (level + 1) + ' / ' + STAGES.length + ' · ' + MODES[mode].name);
    write(dom['hud-name'], stage.name);
    write(dom.score, scoreFormat.format(stats.score));
    write(dom.allies, String(stats.allies));
    write(dom.foes, String(stats.enemies));
    dom.fight.disabled = !planning;
    if ((dom.fight.dataset.state === 'planning') !== planning || !dom.fight.dataset.state) {
      dom.fight.dataset.state = planning ? 'planning' : 'other';
      dom.fight.textContent = planning ? 'Fight' : 'Auto-battle';
      if (planning) {
        const icon = document.createElement('i');
        icon.className = 'play-symbol';
        icon.setAttribute('aria-hidden', 'true');
        dom.fight.append(icon);
      }
    }
    const unit = game.allies[game.selected];
    const hint = planning
      ? (noticeTime > 0 ? notice : unit ? DINOS[unit.tier - 1].name + ' · Tap a matching dinosaur or an empty tile' : 'Drag matching dinosaurs together to evolve.')
      : scene === 'battle' ? 'Battle in progress · ' + Math.max(0, Math.ceil(RULES.battleSeconds - stats.elapsed)) + 's' : '';
    write(dom.hint, hint);
  }
  if (modal && scene !== lastScene) {
    const win = scene === 'victory';
    const paused = scene === 'paused';
    const last = level === STAGES.length - 1;
    write(dom['modal-kicker'], paused ? MODES[mode].name : stage.name);
    write(dom['modal-heading'], paused ? 'Paused' : win ? (last ? 'Apex of the wild' : 'Victory') : 'Herd defeated');
    write(dom['modal-detail'], paused ? 'Your herd is waiting.' : win
      ? scoreFormat.format(game.score) + ' points · ' + game.merges + (game.merges === 1 ? ' evolution' : ' evolutions')
      : 'Try merging into a higher tier, or move stronger dinosaurs to the front.');
    modalAction = paused ? 'resume' : win ? (last ? 'title' : 'next_level') : 'restart';
    write(dom['modal-main'], paused ? 'Resume' : win ? (last ? 'Stage select' : 'Next stage') : 'Try again');
    show(dom['modal-retry'], paused || win);
    show(dom['modal-title'], modalAction !== 'title');
    dom['modal-main'].focus();
  }
  if (scene !== lastScene && lastScene !== undefined && !modal) {
    if (title) dom.play.focus({ preventScroll: true });
    else if (scene === 'planning') dom.fight.focus({ preventScroll: true });
    else if (scene === 'battle') dom.pause.focus({ preventScroll: true });
  }
  lastScene = scene;
}

function bind(id, action) {
  dom[id].addEventListener('click', () => {
    sound.unlock();
    dispatch(typeof action === 'function' ? action() : action);
  });
}

bind('play', 'start');
bind('stage-prev', () => ({ type: 'select_stage', level: game.level }));
bind('stage-next', () => ({ type: 'select_stage', level: game.level + 2 }));
bind('fight', 'fight');
bind('pause', 'pause');
bind('modal-main', () => modalAction);
bind('modal-retry', 'restart');
bind('modal-title', 'title');
for (const button of modeButtons) {
  button.addEventListener('click', () => {
    sound.unlock();
    dispatch({ type: 'select_stage', level: game.level + 1, mode: button.dataset.mode });
  });
}
dom.sound.addEventListener('click', () => {
  sound.unlock();
  const muted = sound.toggle();
  dom.sound.setAttribute('aria-pressed', String(muted));
  dom.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

dom.world.addEventListener('pointerdown', event => {
  if (!renderer || game.scene !== 'planning' || gesture || event.button !== 0) return;
  const index = renderer.cellAt(event.clientX, event.clientY, game.allies);
  if (index < 0) return;
  sound.unlock();
  gesture = { id: event.pointerId, index, x: event.clientX, y: event.clientY };
  dom.world.setPointerCapture(event.pointerId);
  keyboardCell = index;
});

dom.world.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId || !game.allies[gesture.index]) return;
  if (!hover && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 7) return;
  hover = { from: gesture.index, ...renderer.dragPoint(event.clientX, event.clientY) };
});

dom.world.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const index = renderer.cellAt(event.clientX, event.clientY, hover ? null : game.allies);
  if (hover && index >= 0 && index !== gesture.index) {
    dispatch({ type: 'move', from: gesture.index, to: index });
  } else if (!hover && index >= 0) {
    dispatch({ type: 'select', index });
  }
  gesture = null;
  hover = null;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  dom.world.addEventListener(type, event => {
    if (gesture?.id !== event.pointerId) return;
    gesture = null;
    hover = null;
  });
}

dom.world.addEventListener('keydown', event => {
  if (game.scene !== 'planning') return;
  const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -BOARD.columns, ArrowDown: BOARD.columns };
  if (Object.hasOwn(offsets, event.key)) {
    event.preventDefault();
    keyboardCell = Math.max(0, Math.min(BOARD.columns * BOARD.rows - 1, keyboardCell + offsets[event.key]));
    return;
  }
  if (event.key === 'Enter' || event.code === 'Space') {
    event.preventDefault();
    sound.unlock();
    dispatch({ type: 'select', index: keyboardCell });
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.scene === 'paused') dispatch('resume');
    else if (game.phase === 'playing') dispatch('pause');
  }
  if (event.key !== 'Tab' || dom.modal.hidden) return;
  const buttons = [...dom.modal.querySelectorAll('button:not([hidden])')];
  if (event.shiftKey && document.activeElement === buttons[0]) {
    event.preventDefault();
    buttons.at(-1).focus();
  } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
    event.preventDefault();
    buttons[0].focus();
  }
});

function frame(time) {
  const dt = lastFrame === null ? 0 : Math.max(0, Math.min((time - lastFrame) / 1000, 0.05));
  lastFrame = time;
  game.step(dt);
  noticeTime = Math.max(0, noticeTime - dt);
  for (const event of game.drainEvents()) {
    if (event.type === 'merge') {
      notice = DINOS[event.unit.tier - 1].name + ' evolved!' + (event.combo > 1 ? '  ×' + event.combo + ' combo' : '');
      noticeTime = 2.5;
    } else if (event.type === 'reject') {
      notice = event.unit.tier === DINOS.length ? 'Ember Rex is the final evolution.' : 'Match two dinosaurs of the same tier.';
      noticeTime = 1.8;
    }
    sound.handle(event);
    renderer?.handle(event);
  }
  sound.pulse(game.scene);
  if (renderer) {
    if (reducedMotion.matches) renderer.shake = 0;
    renderer.render(game, game.scene === 'paused' ? 0 : dt, hover,
      document.activeElement === dom.world && dom.world.matches(':focus-visible') ? keyboardCell : -1);
  }
  updateHUD();
  requestAnimationFrame(frame);
}

try {
  renderer = new Renderer(dom.world, dom.effects);
} catch (error) {
  show(dom['render-error'], true);
  console.error(error);
}
updateHUD();
requestAnimationFrame(frame);
bootstrapGameSdk('dino-merge-evo');
