import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { STAGES, TOOLS } from './config.js';
import { Galaxy, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const glyphs = {
  atlas: '<circle cx="12" cy="12" r="7"/><ellipse cx="12" cy="12" rx="11" ry="4" transform="rotate(-37 12 12)"/><path d="M12 9v6m-3-3h6"/>',
  orbit: '<circle cx="12" cy="12" r="2.5"/><ellipse cx="12" cy="12" rx="10" ry="5" transform="rotate(-40 12 12)"/>',
  infinity: '<path d="M12 12c-2-3-3.4-5-6-5a5 5 0 100 10c2.6 0 4-2 6-5 2-3 3.4-5 6-5a5 5 0 010 10c-2.6 0-4-2-6-5z"/>',
  chevrons: '<path d="m8 9 4-4 4 4m-8 6 4 4 4-4"/>',
  play: '<path d="m8 5 12 7-12 7z" fill="currentColor" stroke="none"/>',
  arrow: '<path d="M4 12h15m-5-5 5 5-5 5"/>',
  star: '<path d="m12 2 2.1 6.2L20 6l-2.2 5.9L24 14l-6.6 1.1 1.2 6.1-5-3.6L10.3 23l-1.1-6.4L3 18l2.8-5.2L0 10l6.6-.5L7 3l4 4.6z" fill="currentColor" fill-opacity=".2" transform="translate(1.2 1.2) scale(.9)"/><circle cx="12" cy="12" r="2.4"/>',
  planet: '<circle cx="12" cy="12" r="6.2" fill="currentColor" fill-opacity=".17"/><path d="M7 6c-4 1-7 3.5-5.5 5.7 1.7 2.6 7.6 3.5 13.4 1.9 5.8-1.5 9.1-4.7 7.5-7.3-.6-1-2.6-1.5-5.5-1.5" transform="rotate(-15 12 12)"/>',
  human: '<rect x="6" y="3" width="12" height="12" rx="5" fill="currentColor" fill-opacity=".16"/><path d="M8 9h8m-6 3h4M6 9H3v4h3m12-4h3v4h-3m-1 4 1 4H6l1-4"/>',
  asteroid: '<path d="m7 5 8-2 6 6-2 9-7 3-8-4-2-7z" fill="currentColor" fill-opacity=".19"/><path d="m7 5 3 5-6 7m6-7 6 3 5-4m-5 4 3 5m-9-8 5-7"/>',
  blackhole: '<circle cx="12" cy="12" r="4.1" fill="currentColor" fill-opacity=".32"/><ellipse cx="12" cy="12" rx="10.5" ry="5.5" transform="rotate(-38 12 12)"/><path d="M5 15a7.5 7.5 0 0110-10m4 4a7.5 7.5 0 01-10 10"/>',
  link: '<path d="m10 7 2-2a5 5 0 017 7l-2 2m-3 3-2 2a5 5 0 01-7-7l2-2m2 5 6-6"/>',
  sound: '<path d="M3 9v6h4l5 4V5L7 9zm13-1a6 6 0 010 8m2-11a10 10 0 010 14"/>',
  mute: '<path d="M3 9v6h4l5 4V5L7 9zm13 0 5 6m0-6-5 6"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="2.7"/>',
  undo: '<path d="m8 5-5 5 5 5m-5-5h11a6 6 0 010 12" transform="translate(0 -2)"/>',
  move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"/>',
  check: '<path d="m4 12 5 5L20 6" stroke-width="2.2"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${glyphs[name]}</svg>`;
const get = id => document.getElementById(id);
const storagePrefix = 'galaxy-atlas-v2.';
const format = new Intl.NumberFormat('en');
const stageNumber = index => String(index + 1).padStart(2, '0');

function load(name, fallback) {
  try { return sdkStorage.getItem(storagePrefix + name) ?? fallback; } catch { return fallback; }
}
function store(name, value) {
  try { sdkStorage.setItem(storagePrefix + name, value); } catch { /* Embedded storage can be blocked. */ }
}

const game = new Galaxy();
const audio = createAudio(load('muted', 'false') === 'true');
const canvas = get('universe');
const app = get('app');
const title = get('title-screen');
const playScreen = get('play-screen');
const stageSelect = get('stage-select');
const dialog = get('dialog-layer');
const selectedLevel = Number(load('stage', 0));
let stageIndex = Number.isInteger(selectedLevel) && STAGES[selectedLevel] ? selectedLevel : 0;
let mode = 'mission';
let muted = load('muted', 'false') === 'true';
let best = Math.max(0, Number(load('best', 0)) || 0);
let submitted = 0;
let submitTimer;
let toastTimer;
let overlay = '';
let view;

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: action => dispatch(typeof action === 'string' ? { type: action } : action),
  runSelfTests,
};

for (const node of document.querySelectorAll('[data-icon]')) node.innerHTML = icon(node.dataset.icon);
stageSelect.replaceChildren(...STAGES.map(({ name }, index) => new Option(`${stageNumber(index)} · ${name}`, index)));
const toolButtons = Object.entries(TOOLS).map(([type, tool], index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tool';
  button.dataset.tool = type;
  button.style.setProperty('--tool', tool.color);
  button.innerHTML = `${icon(type)}<span>${tool.label}</span>`;
  button.title = `${tool.label} (${index + 1})`;
  button.onclick = () => dispatch({ type: 'select', tool: type });
  return button;
});
get('tools').replaceChildren(...toolButtons);

function syncTitle() {
  stageSelect.value = stageIndex;
  get('sector-number').textContent = stageNumber(stageIndex);
  get('stage-name').textContent = STAGES[stageIndex].name;
  get('mode-mission').setAttribute('aria-pressed', mode === 'mission');
  get('mode-sandbox').setAttribute('aria-pressed', mode === 'sandbox');
  get('stage-field').hidden = mode === 'sandbox';
  get('sandbox-note').hidden = mode !== 'sandbox';
}

function updateSound() {
  for (const button of [get('title-sound'), get('game-sound')]) {
    button.innerHTML = icon(muted ? 'mute' : 'sound');
    button.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
    button.setAttribute('aria-pressed', String(muted));
  }
}

function submitScore(score) {
  const sdk = window.OpenDesignGameSDK;
  const engagement = sdk?.engagement;
  if (!engagement?.submitScore || score <= submitted) return;
  const previous = submitted;
  submitted = score;
  Promise.resolve().then(() => engagement.submitScore(score)).then(result => {
    if (result?.ok === false && submitted === score) submitted = previous;
  }).catch(() => { if (submitted === score) submitted = previous; });
}

function feedback(placement) {
  const { points, linked, object } = placement;
  audio.play(object.type, linked);
  if (game.phase === 'win') audio.play('clear');
  const device = window.OpenDesignGameSDK?.device;
  if (device?.vibrate) Promise.resolve().then(() => device.vibrate(linked ? 'medium' : 'light')).catch(() => {});
  else navigator.vibrate?.(linked ? 25 : 12);
  view?.burst(object, linked);
  if (view) {
    const node = document.createElement('div');
    const point = view.project(object.x, TOOLS[object.type].size, object.z);
    node.className = 'popup';
    node.style.left = `${Math.max(46, Math.min(innerWidth - 46, point.x))}px`;
    node.style.top = `${point.y}px`;
    node.textContent = `+${points}`;
    if (linked) {
      const label = document.createElement('span');
      label.textContent = linked === 1 ? 'ORBIT LINKED' : `${linked}× ORBIT COMBO`;
      node.append(label);
    }
    get('popups').append(node);
    setTimeout(() => node.remove(), 1050);
  }
  if (game.score > best) {
    best = game.score;
    store('best', best);
  }
  if (game.phase === 'win') submitScore(game.score);
  if (game.mode === 'sandbox') {
    clearTimeout(submitTimer);
    submitTimer = setTimeout(() => submitScore(game.score), 450);
  }
}

function showToast(message) {
  const toast = get('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 2000);
}

function updateHud() {
  get('score').textContent = format.format(game.score);
  get('personal-best').textContent = `BEST ${format.format(best)}`;
  get('remaining').textContent = game.stage.budget - game.objects.length;
  get('mission-tag').textContent = game.mode === 'mission' ? `SYSTEM ${stageNumber(game.index)} / ${STAGES.length}` : 'SANDBOX';
  get('mission-name').textContent = game.stage.name;
  get('mission-field').textContent = game.stage.field;
  const counts = Object.entries(game.stage.goals).map(([type, target]) => [type, game.counts[type], target]);
  if (game.stage.links) counts.push(['link', game.links, game.stage.links]);
  get('goals').replaceChildren(...counts.map(([type, count, target]) => {
    const item = document.createElement('li');
    const label = type === 'link' ? 'Orbit links' : TOOLS[type].label;
    item.classList.toggle('done', count >= target);
    if (type !== 'link') item.style.setProperty('--goal', TOOLS[type].color);
    item.setAttribute('aria-label', `${count} of ${target} ${label}`);
    item.title = label;
    item.innerHTML = `${icon(type)}${Math.min(count, target)}/${target}`;
    return item;
  }));
  const completed = counts.reduce((sum, [, count, target]) => sum + Math.min(count, target), 0);
  const total = counts.reduce((sum, [, , target]) => sum + target, 0);
  get('progress').style.width = `${total ? 100 * completed / total : 100 * game.objects.length / game.stage.budget}%`;
  get('undo').disabled = !game.objects.length || game.phase !== 'playing';
  get('first-reticle').hidden = game.objects.length > 0 || game.phase !== 'playing';
  for (const button of toolButtons) button.setAttribute('aria-pressed', button.dataset.tool === game.selected);
  get('tool-hint').textContent = TOOLS[game.selected].hint;
}

function paint() {
  app.dataset.phase = game.phase;
  title.hidden = game.phase !== 'ready';
  playScreen.hidden = game.phase === 'ready';
  const open = ['win', 'loss', 'paused'].includes(game.phase);
  dialog.hidden = !open;
  playScreen.inert = open;
  if (game.phase === 'ready') syncTitle();
  else updateHud();
  if (!open || overlay === game.phase) {
    if (!open && overlay) (game.phase === 'ready' ? get('play') : get('pause')).focus({ preventScroll: true });
    overlay = open ? game.phase : '';
    return;
  }
  overlay = game.phase;
  view?.hover(null);
  const cleared = game.phase === 'win';
  const paused = game.phase === 'paused';
  const finished = cleared && game.index === STAGES.length - 1;
  get('dialog-symbol').innerHTML = icon(cleared ? 'check' : paused ? 'pause' : 'orbit');
  get('dialog-tag').textContent = cleared ? 'MISSION COMPLETE' : paused ? game.stage.name.toUpperCase() : 'SUPPLY DEPLETED';
  get('dialog-title').textContent = finished ? 'Atlas complete' : cleared ? 'System charted' : paused ? 'Map paused' : 'Out of placements';
  get('dialog-copy').textContent = cleared ? `${format.format(game.score)} galaxy score · ${game.links} orbital links` :
    paused ? 'Your galaxy is on hold.' : 'Undo your last placement to find another orbit.';
  const primary = get('dialog-primary');
  primary.textContent = finished ? 'RETURN TO ATLAS' : cleared ? 'NEXT SYSTEM' : paused ? 'RESUME' : 'UNDO LAST PLACEMENT';
  primary.onclick = () => dispatch({ type: finished ? 'title' : cleared ? 'next_level' : paused ? 'resume' : 'undo' });
  get('dialog-secondary').textContent = cleared ? 'Replay system' : 'Restart';
  primary.focus({ preventScroll: true });
}

function start(index = stageIndex, nextMode = mode) {
  if (game.phase !== 'ready' && game.mode === 'sandbox') submitScore(game.score);
  clearTimeout(submitTimer);
  game.setup(index, nextMode);
  stageIndex = game.index;
  mode = game.mode;
  store('stage', stageIndex);
  get('popups').replaceChildren();
  get('toast').hidden = true;
  clearTimeout(toastTimer);
  view?.reset(game);
  audio.unlock();
  paint();
  return true;
}

function dispatch(action) {
  switch (action?.type) {
    case 'start':
      return start(action.level === undefined ? stageIndex : action.level - 1, action.mode ?? mode);
    case 'restart':
      return start(game.phase === 'ready' ? stageIndex : game.index, game.phase === 'ready' ? mode : game.mode);
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      paint();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      audio.unlock();
      paint();
      return true;
    case 'next_level':
      return game.phase === 'win' && game.index < STAGES.length - 1 && start(game.index + 1, 'mission');
    case 'title':
      if (game.phase !== 'ready' && game.mode === 'sandbox') submitScore(game.score);
      clearTimeout(submitTimer);
      game.setup(stageIndex, mode, 'ready');
      view?.reset(game);
      paint();
      return true;
    case 'select':
    case 'tool':
      if (game.phase !== 'playing' || !Object.hasOwn(TOOLS, action.tool)) return false;
      game.select(action.tool);
      view?.hover(null);
      updateHud();
      return true;
    case 'rotate':
      if (game.phase !== 'playing' || ![action.dx, action.dy].every(Number.isFinite)) return false;
      view?.rotate(action.dx, action.dy);
      return true;
    case 'zoom':
      if (game.phase !== 'playing' || !Number.isFinite(action.factor) || action.factor <= 0) return false;
      view?.zoom(action.factor);
      return true;
    case 'place': {
      const placement = game.place(action.x, action.z, action.tool);
      if (!placement) return false;
      if (placement.error) {
        audio.play('error');
        showToast(placement.error);
        return false;
      }
      view?.sync(game);
      feedback(placement);
      paint();
      return true;
    }
    case 'undo':
      if (!game.undo()) return false;
      view?.sync(game);
      audio.play('undo');
      paint();
      return true;
    default:
      if (typeof action?.type === 'string' && Object.hasOwn(TOOLS, action.type)) {
        return dispatch({ type: 'select', tool: action.type });
      }
      return false;
  }
}

get('mode-mission').onclick = () => { mode = 'mission'; syncTitle(); };
get('mode-sandbox').onclick = () => { mode = 'sandbox'; syncTitle(); };
stageSelect.onchange = () => { stageIndex = Number(stageSelect.value); syncTitle(); };
get('play').onclick = () => dispatch({ type: 'start' });
get('pause').onclick = () => dispatch({ type: 'pause' });
get('undo').onclick = () => dispatch({ type: 'undo' });
get('dialog-secondary').onclick = () => dispatch({ type: 'restart' });
get('dialog-atlas').onclick = () => dispatch({ type: 'title' });
get('title-sound').onclick = get('game-sound').onclick = () => {
  muted = !muted;
  store('muted', muted);
  audio.setMuted(muted);
  updateSound();
};

const pointers = new Map();
const gap = () => {
  const [a, b] = pointers.values();
  return Math.hypot(a.x - b.x, a.y - b.y);
};
let gesture = false;
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  if (!pointers.size) gesture = false;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
  if (pointers.size > 1) gesture = true;
});
canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing') return;
  const pointer = pointers.get(event.pointerId);
  if (!pointer) {
    if (event.pointerType === 'mouse' && view) {
      const point = view.pointAt(event.clientX, event.clientY);
      view.hover(point, game.selected, point && !game.validate(game.selected, point.x, point.z));
    }
    return;
  }
  const oldGap = pointers.size > 1 ? gap() : 0;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  if (oldGap) {
    view?.zoom(oldGap / Math.max(gap(), 1));
    view?.hover(null);
  } else if (gesture || Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) >= 7) {
    gesture = true;
    view?.rotate(dx, dy);
    view?.hover(null);
  }
});
canvas.addEventListener('pointerup', event => {
  const captured = pointers.delete(event.pointerId);
  if (!captured || gesture || game.phase !== 'playing') return;
  const point = view?.pointAt(event.clientX, event.clientY);
  if (point) dispatch({ type: 'place', ...point });
});
canvas.addEventListener('pointercancel', event => { pointers.delete(event.pointerId); });
canvas.addEventListener('lostpointercapture', event => { pointers.delete(event.pointerId); });
canvas.addEventListener('pointerleave', () => view?.hover(null));
canvas.addEventListener('wheel', event => {
  if (game.phase !== 'playing') return;
  event.preventDefault();
  view?.zoom(Math.exp(Math.max(-500, Math.min(500, event.deltaY)) * 0.001));
}, { passive: false });
document.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !dialog.hidden) {
    const first = get('dialog-primary');
    const last = get('dialog-atlas');
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  if (event.key === 'Escape' && ['paused', 'playing'].includes(game.phase)) {
    dispatch({ type: game.phase === 'paused' ? 'resume' : 'pause' });
  }
  if (game.phase !== 'playing' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  const tool = Object.keys(TOOLS)[Number(event.key) - 1];
  if (tool) dispatch({ type: 'select', tool });
  if (event.key.toLowerCase() === 'z') dispatch({ type: 'undo' });
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') dispatch({ type: 'pause' });
});

syncTitle();
updateSound();
try {
  view = createRenderer(canvas);
} catch (error) {
  get('render-error').hidden = false;
  get('play').disabled = true;
  console.warn('The 3D renderer could not start.', error);
}

const captions = Array.from(document.querySelectorAll('.hero-caption'));
let lastTime;
function frame(timestamp) {
  const dt = lastTime === undefined ? 0 : Math.min(Math.max((timestamp - lastTime) / 1000, 0), 0.05);
  lastTime = timestamp;
  game.advance(dt);
  if (view) {
    view.render(game, dt);
    if (game.phase === 'ready') view.labels().forEach((point, index) => {
      captions[index].style.left = `${Math.max(40, Math.min(innerWidth - 76, point.x))}px`;
      captions[index].style.top = `${point.y}px`;
    });
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('5kaolpdcut8zl3w7rwgywl-sv');
