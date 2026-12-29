import { bootstrapGameSdk } from './sdk.js';
import { WIDTH, HEIGHT, BOARD, CELL, COLS, STEP, LEVELS, PALETTE } from './config.js';
import { SandGame, runSelfTests } from './game.js';
import { SandRenderer } from './renderer.js';
import { SandAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('field');
const menu = byId('menu');
const selector = byId('stage');
const hud = byId('hud');
const rack = byId('rack');
const slots = [...rack.querySelectorAll('button')];
const hint = byId('hint');
const dialog = byId('dialog');
const dialogPrimary = byId('dialog-primary');
const dialogRestart = byId('dialog-restart');
const soundButton = byId('sound');
const announcement = byId('announcement');
const score = byId('score');
const label = byId('stage-label');
const bridges = byId('bridges');
const drops = byId('drops');
const progress = byId('progress');
const game = new SandGame();
const audio = new SandAudio();

let aim = null;
let pointer = null;
let finishDelay = 0;
let accumulator = 0;

function publish() {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] ?? game.phase;
  const falling = game.falling;
  return {
    selfId: 'player-1',
    players: { 'player-1': {
      connected: true,
      x: aim?.center ?? (falling ? falling.x + falling.piece.w / 2 : 0),
      z: falling?.y ?? 0,
    } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.levelIndex + 1, tick: game.tick,
    moves: game.moves, dropsLeft: game.level.moves - game.moves,
    clears: game.clears, goal: game.level.goal, combo: game.combo, bestCombo: game.bestCombo,
  };
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start':
    case 'restart':
    case 'next_level': {
      if (type === 'next_level' && (game.phase !== 'victory' || game.levelIndex >= LEVELS.length - 1)) return false;
      const index = type === 'next_level' ? game.levelIndex + 1
        : type === 'restart' ? game.levelIndex : action?.stage ?? action?.levelIndex ?? Number(selector.value);
      if (!Number.isInteger(index) || index < 0 || index >= LEVELS.length) return false;
      game.start(index);
      selector.value = index;
      clearAim();
      accumulator = finishDelay = 0;
      renderer.reset();
      audio.play({ type: 'start' });
      refreshScene(true);
      return true;
    }
    case 'pause':
    case 'resume': {
      const pausing = type === 'pause';
      if (game.phase !== (pausing ? 'playing' : 'paused')) return false;
      game.phase = pausing ? 'paused' : 'playing';
      clearAim();
      refreshScene(true);
      return true;
    }
    case 'drop':
    case 'place':
      return commit(action.slot ?? action.index ?? aim?.slot ?? 0, action.column ?? action.x ?? aim?.center ?? COLS / 2);
    case 'select':
      return selectBlock(action.slot ?? action.index);
    case 'aim':
      if (!aim || !Number.isFinite(action.column ?? action.x)) return false;
      aim.center = Math.max(0, Math.min(COLS, action.column ?? action.x));
      aim.onBoard = true;
      return true;
    case 'left':
    case 'right':
      return Boolean(aim) && sendAction({ type: 'aim', column: aim.center + (type === 'left' ? -2 : 2) });
    default:
      return false;
  }
}

window.__omGame = Object.freeze({ getState: publish, getStats, sendAction, runSelfTests });

const renderer = new SandRenderer(canvas);
for (const [index, stage] of LEVELS.entries()) {
  const number = String(index + 1).padStart(2, '0');
  selector.add(new Option(number + '  ·  ' + stage.name, index));
}

function clearAim() {
  if (pointer && pointer.element.hasPointerCapture(pointer.id)) pointer.element.releasePointerCapture(pointer.id);
  aim = pointer = null;
}

function refreshHud() {
  score.textContent = String(game.score).padStart(4, '0');
  label.textContent = String(game.levelIndex + 1).padStart(2, '0') + ' / ' + game.level.name;
  bridges.textContent = Math.min(game.clears, game.level.goal) + '/' + game.level.goal + ' bridges';
  drops.textContent = (game.level.moves - game.moves) + ' drops';
  progress.setAttribute('aria-valuemin', 0);
  progress.setAttribute('aria-valuemax', game.level.goal);
  progress.setAttribute('aria-valuenow', Math.min(game.clears, game.level.goal));
  progress.firstElementChild.style.width = Math.min(100, game.clears / game.level.goal * 100) + '%';

  slots.forEach((button, i) => {
    const piece = game.tray[i];
    button.setAttribute('aria-label', PALETTE[piece.color - 1].name + ' ' + piece.shape + ', block ' + (i + 1));
    button.setAttribute('aria-disabled', !game.canDrop);
  });
  hint.textContent = game.moves === 0 && game.level.hint
    ? game.level.hint : 'Connect one color from wall to wall.';
}

function refreshScene(focus = false) {
  const title = game.phase === 'title';
  const paused = game.phase === 'paused';
  const win = game.phase === 'victory';
  const loss = game.phase === 'gameover';
  const finalStage = game.levelIndex === LEVELS.length - 1;
  menu.hidden = !title;
  hud.hidden = rack.hidden = hint.hidden = title;
  dialog.hidden = !(paused || ((win || loss) && finishDelay <= 0));
  hud.inert = rack.inert = !dialog.hidden;
  refreshHud();

  if (!dialog.hidden) {
    byId('dialog-label').textContent = paused ? 'ON HOLD' : win ? 'STAGE CLEARED' : 'STAGE ENDED';
    byId('dialog-title').textContent = paused ? 'Paused' : win ? finalStage ? 'Horizon reached' : 'Bridge complete'
      : game.moves >= game.level.moves ? 'Out of drops' : 'Sand piled too high';
    byId('dialog-text').textContent = paused ? game.level.name
      : game.score.toLocaleString() + ' points · ' + game.clears + ' ' + (game.clears === 1 ? 'bridge' : 'bridges');
    dialogPrimary.textContent = paused ? 'RESUME' : win ? finalStage ? 'STAGES' : 'NEXT STAGE' : 'TRY AGAIN';
    dialogRestart.hidden = !paused;
    byId('home').hidden = win && finalStage;
    if (focus) dialogPrimary.focus({ preventScroll: true });
  } else if (focus) {
    (title ? byId('play') : slots[0]).focus({ preventScroll: true });
  }
}

function showTitle() {
  clearAim();
  renderer.reset();
  game.phase = 'title';
  refreshScene(true);
}

function selectBlock(slot) {
  if (!game.canDrop || !Number.isInteger(slot) || !game.tray[slot]) return false;
  aim = { slot, center: aim?.center ?? COLS / 2, onBoard: true };
  return true;
}

function commit(slot, center) {
  if (!game.drop(slot, center)) return false;
  clearAim();
  refreshHud();
  return true;
}

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) / rect.width * WIDTH,
    y: (event.clientY - rect.top) / rect.height * HEIGHT,
  };
}

function track(event) {
  const { x, y } = point(event);
  aim = {
    slot: pointer.slot,
    center: Math.max(0, Math.min(COLS, (x - BOARD.x) / CELL)),
    onBoard: x >= BOARD.x && x <= BOARD.x + BOARD.w && y >= BOARD.y && y <= BOARD.y + BOARD.h,
  };
}

slots.forEach((button, slot) => {
  button.addEventListener('pointerdown', (event) => {
    if (!game.canDrop || pointer || event.button !== 0) return;
    event.preventDefault();
    audio.unlock();
    pointer = { id: event.pointerId, element: button, slot, x: event.clientX, y: event.clientY };
    button.setPointerCapture(event.pointerId);
    track(event);
  });
  button.addEventListener('pointermove', (event) => {
    if (pointer?.id === event.pointerId) track(event);
  });
  button.addEventListener('pointerup', (event) => {
    if (pointer?.id !== event.pointerId) return;
    track(event);
    const tap = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 7;
    if (aim.onBoard && commit(slot, aim.center)) return;
    clearAim();
    if (tap) selectBlock(slot);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    button.addEventListener(type, (event) => {
      if (pointer?.id === event.pointerId) clearAim();
    });
  }
  button.addEventListener('click', (event) => {
    if (event.detail === 0) {
      audio.unlock();
      selectBlock(slot);
    }
  });
});

canvas.addEventListener('pointerdown', (event) => {
  if (!aim || pointer || event.button !== 0) return;
  const { x, y } = point(event);
  if (x >= BOARD.x && x <= BOARD.x + BOARD.w && y >= BOARD.y && y <= BOARD.y + BOARD.h) {
    audio.unlock();
    commit(aim.slot, (x - BOARD.x) / CELL);
  }
});

addEventListener('keydown', (event) => {
  if (event.altKey || event.metaKey || event.ctrlKey || event.target === selector) return;
  if (event.key === 'Tab' && !dialog.hidden) {
    const choices = [...dialog.querySelectorAll('button:not([hidden])')];
    const index = choices.indexOf(document.activeElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === choices.length - 1)) {
      event.preventDefault();
      choices[event.shiftKey ? choices.length - 1 : 0].focus();
    }
    return;
  }
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    if (aim) clearAim();
    else sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    event.preventDefault();
    return;
  }
  if (!game.canDrop || pointer) return;
  if (/^[1-3]$/.test(event.key)) {
    audio.unlock();
    selectBlock(Number(event.key) - 1);
  } else if (aim && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    sendAction(event.key === 'ArrowLeft' ? 'left' : 'right');
  } else if (aim && (event.key === 'Enter' || event.key === ' ') &&
    (!(event.target instanceof HTMLButtonElement) || rack.contains(event.target))) {
    audio.unlock();
    commit(aim.slot, aim.center);
  } else return;
  event.preventDefault();
});

byId('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('home').addEventListener('click', showTitle);
dialogRestart.addEventListener('click', () => {
  audio.unlock();
  sendAction('restart');
});
dialogPrimary.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') sendAction('restart');
  else if (game.levelIndex < LEVELS.length - 1) sendAction('next_level');
  else showTitle();
});
soundButton.addEventListener('click', () => {
  audio.unlock();
  audio.setMuted(!audio.muted);
  soundButton.textContent = audio.muted ? 'Sound off' : 'Sound on';
  soundButton.setAttribute('aria-pressed', audio.muted);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

const observer = new ResizeObserver(() => {
  renderer.resize();
  renderer.render(game, aim, 0);
});
observer.observe(canvas);
refreshScene();

let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(.05, (now - previous) / 1000));
  previous = now;
  if (game.phase === 'playing') {
    const wasReady = game.canDrop;
    game.frame();
    accumulator += dt;
    while (accumulator >= STEP && game.phase === 'playing') {
      game.step(STEP);
      accumulator -= STEP;
    }
    if (wasReady !== game.canDrop) refreshHud();
  }

  if (finishDelay > 0) {
    finishDelay -= dt;
    if (finishDelay <= 0) refreshScene(true);
  }
  for (const event of game.events.splice(0)) {
    renderer.animate(event);
    audio.play(event);
    if (event.type === 'clear') {
      refreshHud();
      announcement.textContent = event.combo > 1 ? 'Cascade times ' + event.combo : 'Bridge cleared';
    }
    if (event.type === 'victory' || event.type === 'gameover') {
      clearAim();
      finishDelay = .82;
    }
  }
  renderer.render(game, aim, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('sand-tetris');
