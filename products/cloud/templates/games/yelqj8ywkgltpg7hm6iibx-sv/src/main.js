import { bootstrapGameSdk } from './sdk.js';
import { WORLD, PHYSICS, LEVELS, FREE_PLAY } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { NetAudio } from './audio.js';

const el = id => document.getElementById(id);
const ui = Object.fromEntries([
  'field', 'intro', 'launch', 'stage', 'brief', 'play', 'tools', 'move', 'cut', 'reset',
  'pause', 'hud', 'stage-number', 'stage-name', 'score', 'cuts', 'instructions', 'shade',
  'dialog', 'outcome-label', 'outcome', 'outcome-detail', 'continue', 'menu',
].map(id => [id, el(id)]));
const game = new Game();
const renderer = new Renderer(ui.field);
const audio = new NetAudio();
const format = (number, length = 2) => String(number).padStart(length, '0');
const results = { victory: 'win', gameover: 'loss' };
let pointer = null;
let accumulator = 0;
let settle = 0;
let lastTime = performance.now();
let lastFocus = null;

window.__omGame = {
  getState() {
    const { x, y } = game.rider.hip;
    const result = results[game.phase] ?? null;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z: y } },
      phase: result ?? (game.phase === 'title' ? 'ready' : game.phase),
      result,
    };
  },
  getStats() {
    const { score, cuts, tick, combo, index, released } = game;
    return { score, cuts, tick, combo, level: index < LEVELS.length ? index + 1 : 0, released: Number(released) };
  },
  sendAction,
  runSelfTests,
};

function syncHUD() {
  const { index, level, score, cuts, mode, released } = game;
  ui['stage-number'].textContent = level.sandbox ? 'SANDBOX' : `STAGE ${format(index + 1)} / ${LEVELS.length}`;
  ui['stage-name'].textContent = level.name;
  ui.score.textContent = format(score, 4);
  ui.cuts.textContent = format(cuts);
  ui.instructions.textContent = level.sandbox ? (mode === 'cut' ? 'Swipe across any rope to slice it.' : 'Drag a knot to swing the net.')
    : released ? 'Rider free. Follow the drop into the landing bay.'
    : mode === 'cut' ? 'Swipe through the ropes to free your rider.'
    : index === 0 ? 'Drag to swing, or cut the two hangers to start the drop.' : level.brief;
  ui.move.setAttribute('aria-pressed', String(mode === 'move'));
  ui.cut.setAttribute('aria-pressed', String(mode === 'cut'));
  ui.field.dataset.mode = game.phase === 'playing' ? mode : 'idle';
}

function syncScreen() {
  const title = game.phase === 'title';
  ui.intro.hidden = !title;
  ui.launch.hidden = !title;
  ui.tools.hidden = title;
  ui.hud.hidden = title;
  ui.shade.hidden = true;
  ui.tools.inert = false;
  ui.stage.value = String(game.index);
  ui.brief.textContent = game.level.brief;
  syncHUD();
}

function showDialog() {
  if (!ui.shade.hidden) return;
  if (game.phase === 'paused') {
    ui['outcome-label'].textContent = 'ON HOLD';
    ui.outcome.textContent = 'Paused';
    ui['outcome-detail'].textContent = 'Pick up where you left off.';
    ui.continue.textContent = 'RESUME';
  } else if (game.phase === 'victory') {
    const final = game.index === LEVELS.length - 1;
    ui['outcome-label'].textContent = final ? 'FINAL STAGE COMPLETE' : `STAGE ${format(game.index + 1)} COMPLETE`;
    ui.outcome.textContent = 'Safe landing';
    ui['outcome-detail'].textContent = `${game.score} points · ${game.cuts} ${game.cuts === 1 ? 'cut' : 'cuts'}`;
    ui.continue.textContent = final ? 'STAGE SELECT' : 'NEXT STAGE';
    ui.menu.hidden = final;
  } else {
    ui['outcome-label'].textContent = 'MISSED LANDING';
    ui.outcome.textContent = 'Outside the bay';
    ui['outcome-detail'].textContent = 'Try a different swing or cut angle.';
    ui.continue.textContent = 'TRY AGAIN';
  }
  if (game.phase !== 'victory') ui.menu.hidden = false;
  lastFocus = document.activeElement;
  ui.shade.hidden = false;
  ui.tools.inert = true;
  ui.continue.focus({ preventScroll: true });
}

function stopPointer() {
  if (!pointer) return;
  const { id } = pointer;
  pointer = null;
  if (ui.field.hasPointerCapture(id)) ui.field.releasePointerCapture(id);
}

function loadStage(index, phase = 'playing') {
  stopPointer();
  game.load(index, phase);
  renderer.clear();
  accumulator = 0;
  settle = 0;
  syncScreen();
}

function position(payload) {
  return payload && Number.isFinite(payload.x) && Number.isFinite(payload.y)
    ? { x: payload.x, y: payload.y }
    : null;
}

function slice(from, to) {
  if (!from || !to || game.mode !== 'cut' || game.phase !== 'playing') return false;
  if (Math.hypot(to.x - from.x, to.y - from.y) < 0.1) return false;
  renderer.swipe(from, to);
  return game.slice(from, to) > 0;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start': {
      if (game.phase !== 'title') return false;
      const index = Number.isInteger(action?.level) && action.level >= 1 && action.level <= LEVELS.length
        ? action.level - 1 : game.index;
      loadStage(index);
      audio.unlock();
      game.events.push({ type: 'start', x: 200, y: 0 });
      return true;
    }
    case 'restart':
    case 'reset':
      loadStage(game.index);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      stopPointer();
      game.release();
      game.phase = 'paused';
      accumulator = 0;
      syncHUD();
      showDialog();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncScreen();
      (ui.tools.contains(lastFocus) ? lastFocus : ui.pause).focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || game.index >= LEVELS.length - 1) return false;
      loadStage(game.index + 1);
      return true;
    case 'menu':
      loadStage(game.index, 'title');
      ui.stage.focus({ preventScroll: true });
      return true;
    case 'move':
    case 'cut':
    case 'set_mode': {
      const mode = type === 'set_mode' ? action.mode : type;
      if (mode === 'cut' && action?.from && action?.to) {
        if (game.mode !== 'cut' && !sendAction('cut')) return false;
        return slice(position(action.from), position(action.to));
      }
      if (!game.setMode(mode)) return false;
      stopPointer();
      syncHUD();
      return true;
    }
    case 'grab':
      return Boolean(position(action) && game.grabAt(action.x, action.y));
    case 'drag':
      return Boolean(position(action) && game.dragTo(action.x, action.y));
    case 'release':
      return game.release();
    case 'swipe':
      return slice(position(action.from), position(action.to));
    default:
      return false;
  }
}

for (const [index, level] of [...LEVELS, FREE_PLAY].entries()) {
  const name = level.sandbox ? level.name : `${format(index + 1)} · ${level.name}`;
  ui.stage.add(new Option(name, String(index)));
}
ui.stage.addEventListener('change', () => loadStage(Number(ui.stage.value), 'title'));
for (const [button, action] of [
  [ui.play, 'start'], [ui.move, 'move'], [ui.cut, 'cut'], [ui.reset, 'restart'],
  [ui.pause, 'pause'], [ui.menu, 'menu'],
]) {
  button.addEventListener('click', () => {
    audio.unlock();
    sendAction(action);
  });
}
ui.continue.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory' && game.index === LEVELS.length - 1) sendAction('menu');
  else {
    sendAction(game.phase === 'victory' ? 'next_level' : 'restart');
    ui.move.focus({ preventScroll: true });
  }
});

function fieldPosition(event) {
  const rect = ui.field.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * WORLD.width / rect.width,
    y: (event.clientY - rect.top) * WORLD.height / rect.height,
  };
}
ui.field.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || pointer) return;
  audio.unlock();
  const point = fieldPosition(event);
  if (game.mode === 'move' && !game.grabAt(point.x, point.y)) return;
  pointer = { id: event.pointerId, point, mode: game.mode };
  ui.field.setPointerCapture(event.pointerId);
});
function movePointer(event) {
  if (pointer?.id !== event.pointerId) return;
  const point = fieldPosition(event);
  if (pointer.mode === 'cut') slice(pointer.point, point);
  else game.dragTo(point.x, point.y);
  pointer.point = point;
}
ui.field.addEventListener('pointermove', movePointer);
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.field.addEventListener(name, event => {
    if (pointer?.id !== event.pointerId) return;
    if (name === 'pointerup') movePointer(event);
    game.release();
    stopPointer();
  });
}

window.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === 'Tab' && !ui.shade.hidden) {
    event.preventDefault();
    const moveFocus = !ui.menu.hidden && document.activeElement === ui.continue;
    (moveFocus ? ui.menu : ui.continue).focus();
    return;
  }
  if (event.target instanceof HTMLSelectElement) return;
  const shortcuts = { m: 'move', '1': 'move', x: 'cut', '2': 'cut', r: 'restart', p: 'pause', escape: 'pause' };
  const action = shortcuts[event.key.toLowerCase()];
  if (game.phase === 'playing' && action) {
    event.preventDefault();
    audio.unlock();
    sendAction(action);
  } else if (game.phase === 'paused' && action === 'pause') {
    event.preventDefault();
    sendAction('resume');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
  lastTime = performance.now();
});

function frame(now) {
  const dt = Math.max(0, Math.min(PHYSICS.frameLimit, (now - lastTime) / 1000));
  lastTime = now;
  if (game.phase === 'playing' || game.phase === 'title') {
    accumulator += dt;
    while (accumulator >= PHYSICS.step) {
      accumulator -= PHYSICS.step;
      if (game.phase === 'title' && !renderer.reducedMotion) {
        game.integrate(PHYSICS.step, Math.sin(now / 640) * 112);
      } else {
        game.step(PHYSICS.step);
      }
    }
  }
  if (game.events.length) {
    for (const event of game.events.splice(0)) {
      if (event.type !== 'start') renderer.event(event);
      audio.play(event);
    }
    syncHUD();
  }
  if (results[game.phase]) {
    stopPointer();
    settle += dt;
    if (settle > 0.58) showDialog();
  }
  renderer.draw(game, now / 1000, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(ui.field);
syncScreen();
renderer.draw(game, 0, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('yelqj8ywkgltpg7hm6iibx-sv');
