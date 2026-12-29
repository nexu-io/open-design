import { bootstrapGameSdk } from './sdk.js';
import { BAD_TOOL_COST, CLIENTS, LEVELS, MAX_DT, PALETTE, SERVICES } from './config.js';
import { SalonAudio } from './audio.js';
import { SalonGame, runSelfTests } from './game.js';
import { SalonRenderer } from './renderer.js';

const element = (id) => document.getElementById(id);
const canvas = element('scene');
const salon = element('salon');
const stageSelect = element('stage');
const lobby = element('lobby');
const orderPanel = element('order');
const tray = element('tray');
const stats = element('stats');
const overlay = element('overlay');
const options = element('choices');
const hint = element('hint');
const timer = element('timer');
const score = element('score');
const combo = element('combo');
const resultPrimary = element('result-primary');
const resultSecondary = element('result-secondary');
const renderer = new SalonRenderer(canvas);
const audio = new SalonAudio();
const game = new SalonGame();
const number = new Intl.NumberFormat('en');
let hudDirty = true;
let toolSignature = '';
let hintOverride = '';
let hintUntil = 0;
let drag = null;

window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: (action) => game.action(action),
  runSelfTests,
});

LEVELS.forEach(({ name }, index) => {
  stageSelect.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, index));
});

function swatch(color) {
  const dot = document.createElement('span');
  dot.className = 'swatch';
  dot.style.setProperty('--swatch', PALETTE[color].shades[1]);
  dot.setAttribute('aria-hidden', 'true');
  return dot;
}

function renderOrder() {
  element('order-count').textContent = `ORDER ${game.clientIndex + 1} / ${game.stage.orders.length}`;
  element('customer').textContent = CLIENTS[game.order.client].name;
  const look = element('look');
  const steps = element('steps');
  look.replaceChildren();
  steps.replaceChildren();
  SERVICES.forEach(({ id, label, options: choices }, index) => {
    const step = document.createElement('span');
    step.title = label;
    step.toggleAttribute('data-done', index < game.step || (index === game.step && game.finishDelay > 0));
    step.toggleAttribute('data-active', index === game.step);
    steps.append(step);
    if (!index) return;
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const value = document.createElement('dd');
    const target = game.order[id];
    term.textContent = label;
    if (id === 'color') value.append(swatch(target));
    value.append(choices.find(([value]) => value === target)[1]);
    row.append(term, value);
    look.append(row);
  });
}

function renderTools() {
  if (toolSignature !== game.service.id) {
    toolSignature = game.service.id;
    options.dataset.service = game.service.id;
    element('service-step').textContent = `STEP ${game.step + 1} / ${SERVICES.length}`;
    element('service').textContent = game.service.label;
    options.replaceChildren();
    for (const [id, label] of game.service.options) {
      const button = document.createElement('button');
      button.className = 'choice';
      button.dataset.option = id;
      if (game.service.id === 'color') button.append(swatch(id));
      button.append(label);
      button.addEventListener('click', () => game.select(id));
      options.append(button);
    }
  }
  for (const button of options.children) {
    button.setAttribute('aria-pressed', String(button.dataset.option === game.choice));
  }
}

function actionHint() {
  if (hintUntil > renderer.clock) return hintOverride;
  if (game.finishDelay > 0) return game.step === 3 ? 'Look complete!' : `${game.service.label} complete.`;
  if (!game.choice) return 'Pick the matching tool. Use ↑ ↓ on a keyboard.';
  if (game.ordered) return 'Treat the numbered sections in order.';
  if (!game.level && !game.step && game.pending.length === game.totalSections) return 'Tap or swipe the stars. Use ← → and Space on a keyboard.';
  return `${game.pending.length} ${game.pending.length === 1 ? 'section' : 'sections'} left. Tap or swipe across the stars.`;
}

function renderOverlay() {
  if (game.phase === 'paused') {
    element('result-label').textContent = game.stage.name;
    element('result-title').textContent = 'Taking a break';
    element('result-copy').textContent = 'Your customer and timer will be here when you return.';
    resultPrimary.textContent = 'Resume';
    resultSecondary.hidden = false;
  } else if (game.phase === 'victory') {
    const last = game.level === LEVELS.length - 1;
    element('result-label').textContent = 'ALL ORDERS COMPLETE';
    element('result-title').textContent = last ? 'Star of the Skyline' : 'Runway ready';
    element('result-copy').textContent = `${number.format(game.score)} points · Best combo ${game.bestCombo}×`;
    resultPrimary.textContent = last ? 'Play again' : 'Next stage';
    resultSecondary.hidden = last;
  } else {
    element('result-label').textContent = 'TIME’S UP';
    element('result-title').textContent = 'Salon closed';
    element('result-copy').textContent = `${game.completed} of ${game.stage.orders.length} orders complete · ${number.format(game.score)} points`;
    resultPrimary.textContent = 'Try again';
    resultSecondary.hidden = true;
  }
  resultSecondary.textContent = 'Restart';
}

function renderHud() {
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const modal = !title && !playing;
  if (hudDirty) {
    lobby.hidden = !title;
    stats.hidden = title;
    orderPanel.hidden = title;
    tray.hidden = title;
    tray.inert = modal;
    const wasHidden = overlay.hidden;
    overlay.hidden = !modal;
    stageSelect.value = game.level;
    if (!title) {
      renderOrder();
      renderTools();
    }
    if (modal) {
      renderOverlay();
      if (wasHidden) resultPrimary.focus();
    }
    hudDirty = false;
  }
  if (title) return;
  const seconds = Math.ceil(game.time);
  const timeText = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  if (timer.textContent !== timeText) timer.textContent = timeText;
  timer.toggleAttribute('data-urgent', seconds <= 12);
  const scoreText = number.format(game.score);
  if (score.textContent !== scoreText) score.textContent = scoreText;
  const comboText = `${Math.max(1, game.combo)}×`;
  if (combo.textContent !== comboText) combo.textContent = comboText;
  const message = actionHint();
  if (hint.textContent !== message) hint.textContent = message;
}

game.emit = (event) => {
  audio.event(event);
  renderer.event(event);
  hudDirty = true;
  if (['reset', 'step', 'customer', 'select'].includes(event.type)) hintUntil = 0;
  if (event.type === 'choose' || event.type === 'miss') {
    hintOverride = event.type === 'miss' ? `Wrong tool. −${BAD_TOOL_COST} seconds. Check the order.` : 'Choose a tool from the tray first.';
    hintUntil = renderer.clock + 1.8;
  }
};

stageSelect.addEventListener('change', () => game.action({ type: 'title', level: Number(stageSelect.value) }));
element('play').addEventListener('click', () => game.action('start'));
element('pause').addEventListener('click', () => game.action('pause'));
element('sound').addEventListener('click', (event) => event.currentTarget.setAttribute('aria-pressed', String(audio.toggle())));
resultPrimary.addEventListener('click', () => {
  if (game.phase === 'paused') game.action('resume');
  else if (!game.action('next_level')) game.action('restart');
});
resultSecondary.addEventListener('click', () => game.action('restart'));
element('home').addEventListener('click', () => {
  game.action('title');
  renderHud();
  stageSelect.focus();
});

const arrows = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
window.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  audio.unlock();
  const { key, target } = event;
  const onControl = target instanceof HTMLElement && ['BUTTON', 'SELECT'].includes(target.tagName);
  let action = key === 'Escape' ? (game.phase === 'paused' ? 'resume' : 'pause') : null;
  if (game.phase === 'playing' && key in arrows) action = arrows[key];
  if (!onControl && (key === ' ' || key === 'Enter')) {
    if (game.phase === 'title') action = 'start';
    if (game.phase === 'playing') action = 'apply';
  }
  if (game.phase === 'playing' && key === ' ' && onControl && options.contains(target)) {
    action = target.getAttribute('aria-pressed') === 'true' ? 'apply' : null;
  }
  if (!action) return;
  event.preventDefault();
  game.action(action);
});
window.addEventListener('pointerdown', () => audio.unlock(), { passive: true });

function stroke(x, y) {
  const section = renderer.locate(x, y, game.pending);
  if (section === drag.section) return;
  drag.section = section;
  if (section !== undefined) game.apply(section);
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || drag || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, section: null };
  stroke(drag.x, drag.y);
});
canvas.addEventListener('pointermove', (event) => {
  if (drag?.id !== event.pointerId || game.phase !== 'playing') return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  const samples = Math.min(128, Math.ceil(Math.hypot(dx, dy) / 7));
  for (let step = 1; step <= samples; step += 1) stroke(drag.x + dx * step / samples, drag.y + dy * step / samples);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
canvas.addEventListener('lostpointercapture', (event) => {
  if (drag?.id === event.pointerId) drag = null;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) game.action('pause');
});

new ResizeObserver(() => renderer.resize(salon.clientWidth, salon.clientHeight)).observe(salon);
renderer.resize(salon.clientWidth, salon.clientHeight);
renderHud();
renderer.draw(game, 0);
let previous = null;
function frame(now) {
  const dt = previous === null ? 0 : Math.min(MAX_DT, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  renderHud();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('diva-hair-salon');
