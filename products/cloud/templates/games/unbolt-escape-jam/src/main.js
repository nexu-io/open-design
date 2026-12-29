import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { bayPoint, COLORS, LEVELS, pinPoint, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { LockAudio } from './audio.js';

const dom = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const game = new Game();
const renderer = new Renderer(dom.canvas, dom.apparatus);
const audio = new LockAudio();
const targets = [];
let message = '';
let messageUntil = 0;
let resultAt = 0;
let uiPhase = null;
let resultVisible = false;
let best = {};

try {
  const saved = JSON.parse(sdkStorage.getItem(RULES.storageSlot));
  if (saved && typeof saved === 'object') best = saved;
} catch {
  // Embeds can deny storage access.
}

const number = value => String(value).padStart(2, '0');
const stageIndex = index => Number.isInteger(index) && index >= 0 && index < LEVELS.length;

function fillStagePicker() {
  dom['stage-select'].replaceChildren(...LEVELS.map((level, index) => {
    const option = document.createElement('option');
    option.value = index;
    option.textContent = number(index + 1) + '  /  ' + level.name + (best[index] ? ' · Cleared' : '');
    return option;
  }));
  dom['stage-select'].value = game.index;
}

function positionTargets() {
  const { x, y, scale } = renderer.layout;
  for (const { button, point } of targets) {
    button.style.left = x + point.x * scale + 'px';
    button.style.top = y + point.y * scale + 'px';
    button.style.width = button.style.height = 47 * scale + 'px';
  }
}

function layout() {
  renderer.resize();
  positionTargets();
}

function addTarget(point, action, id) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'target';
  button.dataset[action] = id;
  button.addEventListener('click', () => act({ type: action, [action === 'bolt' ? 'id' : 'index']: id }));
  targets.push({ button, point, action, id });
  dom.targets.append(button);
}

function buildTargets() {
  targets.length = 0;
  dom.targets.replaceChildren();
  for (const id of game.pins.keys()) addTarget(pinPoint(id), 'bolt', id);
  for (let index = 0; index < game.bays.length; index++) addTarget(bayPoint(index, game.bays.length), 'socket', index);
}

function focusLater(node) {
  if (document.activeElement === document.body || document.activeElement?.hidden ||
      document.activeElement?.closest('[hidden]')) node?.focus({ preventScroll: true });
}

function updateHud(now = performance.now()) {
  const { phase, selected, index } = game;
  const ready = phase === 'ready';
  const terminal = phase === 'win' || phase === 'loss';
  const showResult = terminal && now >= resultAt;
  const showOverlay = phase === 'paused' || showResult;
  if (uiPhase !== phase) {
    dom.machine.dataset.phase = phase;
    for (const name of ['title-head', 'title-controls']) dom[name].hidden = !ready;
    for (const name of ['play-head', 'play-controls']) dom[name].hidden = ready;
    dom.targets.hidden = phase !== 'playing';
    uiPhase = phase;
    layout();
  }
  dom['stage-label'].textContent = 'STAGE ' + number(index + 1) + ' / ' + LEVELS.length;
  dom['stage-name'].textContent = game.level.name;
  dom.score.textContent = game.score.toLocaleString('en-US');
  const hint = selected
    ? COLORS[game.pins.get(selected)].name + ' bolt selected. Tap a glowing socket.'
    : game.moves > 0 ? 'Pick a bolt. Match its socket or use silver.'
    : index === 0 ? 'Tap a bolt, then park it in an empty socket.' : 'Match the bolt and socket marks. Silver takes any bolt.';
  dom.instruction.dataset.error = String(Boolean(message));
  const instruction = phase === 'paused' ? 'Mechanism paused.' :
    phase === 'win' ? 'Every plate is off.' : phase === 'loss' ? 'No bolt fits an open socket.' : message || hint;
  if (dom.instruction.textContent !== instruction) dom.instruction.textContent = instruction;
  dom.undo.disabled = !game.history.length || phase === 'paused' || phase === 'win';
  dom.pause.disabled = phase !== 'playing' && phase !== 'paused';
  dom.pause.textContent = phase === 'paused' ? 'Resume' : 'Pause';
  dom.sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  dom.sound.setAttribute('aria-pressed', String(audio.enabled));
  dom.overlay.hidden = !showOverlay;
  if (showOverlay) {
    const last = index === LEVELS.length - 1;
    const copy = {
      paused: ['STAGE ' + number(index + 1), 'Paused', 'Resume when you’re ready to turn the next bolt.', 'Resume', 'Stage menu'],
      loss: ['TRAY JAMMED', 'Out of sockets', 'Undo the last move and try a different order.', 'Undo move', 'Restart stage'],
      win: [last ? 'FINAL LOCK' : 'STAGE CLEAR', last ? 'You escaped!' : 'Lock released',
        game.score.toLocaleString('en-US') + ' points · ' + game.moves + ' bolts parked',
        last ? 'Stage menu' : 'Next stage', last ? 'Replay stage' : 'Stage menu'],
    }[phase];
    ['tag', 'title', 'copy', 'primary', 'secondary'].forEach((key, position) => {
      dom['overlay-' + key].textContent = copy[position];
    });
    if (!resultVisible) focusLater(dom['overlay-primary']);
  }
  resultVisible = showOverlay;
  for (const { button, action, id } of targets) {
    if (action === 'bolt') {
      const covered = game.blocker(id) !== undefined;
      button.hidden = !game.board.has(id) || covered;
      button.setAttribute('aria-label', COLORS[game.pins.get(id)].name + ' bolt ' + id);
      button.setAttribute('aria-pressed', String(selected === id));
    } else {
      const type = game.level.bays[id];
      const name = type === 'any' ? 'Universal' : COLORS[type].name;
      button.setAttribute('aria-label', name + ' socket ' + (id + 1) + (game.bays[id] ? ', occupied' : ', empty'));
    }
  }
}

function reset(index, phase = 'playing') {
  game.reset(index, phase);
  message = '';
  resultAt = 0;
  renderer.reset();
  buildTargets();
  fillStagePicker();
  layout();
  if (phase === 'playing') audio.play('start');
  return true;
}

function flushEvents() {
  for (const event of game.events) {
    renderer.event(event, game);
    audio.play(event.type, event.chain);
    if (event.type === 'reject') {
      message = event.message;
      messageUntil = performance.now() + 1800;
    }
    if (event.type === 'win' || event.type === 'loss') {
      resultAt = performance.now() + (event.type === 'win' && !renderer.reduced ? 710 : 0);
    }
    if (event.type === 'win' && game.score > (best[game.index] ?? 0)) {
      best[game.index] = game.score;
      try { sdkStorage.setItem(RULES.storageSlot, JSON.stringify(best)); } catch { /* Storage is optional. */ }
    }
  }
  game.events.length = 0;
}

function act(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action || typeof action !== 'object') return false;
  const type = action.type ?? action.action;
  const requested = action.level === undefined ? action.index ?? game.index : action.level - 1;
  if (type !== 'toggle_sound') audio.wake();
  let handled = false;
  switch (type) {
    case 'start':
      if (game.phase === 'ready' && stageIndex(requested)) handled = reset(requested);
      break;
    case 'restart':
      handled = reset(game.index);
      break;
    case 'select_stage':
      if (game.phase === 'ready' && stageIndex(requested)) handled = reset(requested, 'ready');
      break;
    case 'menu':
      handled = reset(game.index, 'ready');
      break;
    case 'next_level':
      if (game.phase === 'win' && stageIndex(game.index + 1)) handled = reset(game.index + 1);
      break;
    case 'pause':
      if (game.phase === 'playing') { game.phase = 'paused'; handled = true; }
      break;
    case 'resume':
      if (game.phase === 'paused') { game.phase = 'playing'; handled = true; }
      break;
    case 'bolt':
    case 'select_bolt':
      handled = game.select(action.id);
      break;
    case 'socket':
    case 'place_bolt':
      handled = game.park(action.index);
      break;
    case 'move':
      handled = game.move(action.id, action.index);
      break;
    case 'undo':
      handled = game.undo();
      break;
    case 'toggle_sound':
      audio.toggle();
      handled = true;
      break;
  }
  if (handled) message = '';
  flushEvents();
  updateHud();
  if (handled && game.phase === 'playing' && ['start', 'restart', 'next_level'].includes(type)) {
    focusLater(targets.find(target => !target.button.hidden)?.button);
  }
  return handled;
}

window.__omGame = {
  getState() {
    const { phase, cursor } = game;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: cursor.x, z: cursor.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, moves: game.moves,
      elapsed: game.elapsed, plates: game.attached.size, chain: game.chain,
    };
  },
  sendAction: act,
  runSelfTests,
};

dom.play.addEventListener('click', () => act('start'));
dom['stage-select'].addEventListener('change', event => act({ type: 'select_stage', index: Number(event.target.value) }));
for (const id of ['undo', 'restart']) dom[id].addEventListener('click', () => act(id));
dom.sound.addEventListener('click', () => act('toggle_sound'));
dom.pause.addEventListener('click', () => act(game.phase === 'paused' ? 'resume' : 'pause'));
dom['overlay-primary'].addEventListener('click', () => {
  if (game.phase === 'paused') act('resume');
  else if (game.phase === 'loss') act('undo');
  else act(game.index === LEVELS.length - 1 ? 'menu' : 'next_level');
});
dom['overlay-secondary'].addEventListener('click', () => {
  act(game.phase === 'loss' || (game.phase === 'win' && game.index === LEVELS.length - 1) ? 'restart' : 'menu');
});
window.addEventListener('keydown', event => {
  if (event.repeat || event.target instanceof HTMLSelectElement) return;
  if (event.key === 'Escape' && game.phase === 'paused') act('resume');
  else if (event.key === 'Escape' && game.phase === 'playing') {
    if (game.selected) act({ type: 'bolt', id: game.selected });
    else act('pause');
  } else if (event.key.toLowerCase() === 'z' && game.phase === 'playing' && !event.metaKey && !event.ctrlKey) {
    act('undo');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') act('pause');
});
new ResizeObserver(layout).observe(dom.apparatus);
window.addEventListener('resize', layout);

fillStagePicker();
buildTargets();
updateHud();
let previous = performance.now();
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.advance(dt);
  const messageExpired = message && now >= messageUntil;
  if (messageExpired) message = '';
  if (messageExpired || (!resultVisible && resultAt && now >= resultAt && (game.phase === 'win' || game.phase === 'loss'))) {
    updateHud(now);
  }
  renderer.draw(game, now / 1000, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('unbolt-escape-jam');
