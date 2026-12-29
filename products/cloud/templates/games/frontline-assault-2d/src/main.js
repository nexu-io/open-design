import { bootstrapGameSdk } from './sdk.js';
import { CARDS, GRID, HEIGHT, LEVELS, MODES, PREP_TIME, REGROUP_TIME, TOTAL_WAVES, WIDTH, laneX, rowY } from './config.js';
import { DefenseGame, runSelfTests } from './game.js';
import { FieldAudio } from './audio.js';
import { Renderer, paintCard } from './renderer.js';

const game = new DefenseGame();
const byId = id => document.getElementById(id);
const canvas = byId('field');
const briefing = byId('briefing');
const battle = byId('battle');
const overlay = byId('overlay');
const reportAction = byId('report-action');
const renderer = new Renderer(canvas);
const audio = new FieldAudio();
const cardNames = Object.keys(CARDS);
const pad = (value, digits = 2) => String(value).padStart(digits, '0');

const text = (id, value) => {
  const node = byId(id);
  if (node.textContent !== String(value)) node.textContent = value;
};

let aim = null;
let keyboardAim = null;
let shownPhase;
let shownMenu = '';
let previousTime = null;
const marks = LEVELS.map(() => byId('sector-marks').appendChild(document.createElement('i')));
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const cardButtons = Object.entries(CARDS).map(([type, card], index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'card';
  button.dataset.card = type;
  if (card.cooldown) button.dataset.support = '';
  button.title = card.instructions;
  button.setAttribute('aria-label', `${card.name}, ${card.cost} supply`);
  button.innerHTML = `<span class="shortcut" aria-hidden="true">${index + 1}</span><canvas class="art" width="88" height="64" aria-hidden="true"></canvas><span class="card-name">${card.name}</span><span class="price"></span>`;
  paintCard(button.querySelector('canvas'), type);
  button.addEventListener('click', () => dispatch({ type: 'select_card', card: type }));
  byId('cards').append(button);
  return { type, card, button, price: button.querySelector('.price') };
});

function refresh() {
  const phase = game.phase;
  const level = LEVELS[game.level];
  const title = phase === 'title';
  const modal = !title && phase !== 'playing';
  if (shownPhase !== phase) {
    const previous = shownPhase;
    shownPhase = phase;
    briefing.hidden = !title;
    battle.hidden = title;
    battle.inert = modal;
    canvas.inert = phase !== 'playing';
    overlay.hidden = !modal;
    if (modal) {
      const paused = phase === 'paused';
      const won = phase === 'victory';
      const last = game.wave === TOTAL_WAVES;
      text('report-label', paused ? level.name.toUpperCase() : `WAVE ${pad(game.wave)} / ${TOTAL_WAVES}`);
      text('report-title', paused ? 'Battle paused' : won ? (last && game.carried ? 'Frontline held' : 'Sector secured') : 'Base overrun');
      text('report-detail', paused
        ? 'Your squads will hold position until you resume.'
        : `${game.score.toLocaleString()} points · ${game.kills} defeated${won && last && game.carried ? ' · All 20 waves cleared' : ''}`);
      reportAction.textContent = paused ? 'RESUME' : !won ? 'RETRY SECTOR' : last ? 'BACK TO SECTORS' : 'NEXT SECTOR';
      reportAction.dataset.action = paused ? 'resume' : !won ? 'restart' : last ? 'menu' : 'next_level';
      byId('retry').hidden = phase === 'gameover';
      byId('sectors').hidden = reportAction.dataset.action === 'menu';
      reportAction.focus();
    } else if (phase === 'playing') {
      canvas.focus({ preventScroll: true });
    } else if (previous) {
      byId('play').focus();
    }
  }

  if (title) {
    const menu = `${game.level}:${game.mode}`;
    if (shownMenu === menu) return;
    shownMenu = menu;
    text('stage-progress', `${pad(game.level + 1)} / ${pad(LEVELS.length)}`);
    text('stage-name', level.name);
    text('wave-range', `Waves ${pad(game.wave)}–${pad(game.wave + 1)}`);
    marks.forEach((mark, i) => mark.classList.toggle('current', i === game.level));
    modeButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode)));
    return;
  }

  const attacking = game.waveState === 'attack';
  text('sector-number', `SECTOR ${pad(game.level + 1)}`);
  text('sector-name', level.name);
  text('score', pad(game.score, 5));
  text('supply', Math.floor(game.supply));
  text('integrity', `${game.base}/${MODES[game.mode].base}`);
  text('wave-number', `WAVE ${pad(game.wave)} / ${TOTAL_WAVES}`);
  text('wave-status', attacking
    ? `${game.enemies.length + game.totalFoes - game.spawned} incoming`
    : `${game.waveState === 'prep' ? 'Deploy' : 'Regroup'} · ${Math.max(0, Math.ceil(game.remaining))}s`);
  const progress = attacking
    ? (game.spawned - game.enemies.length) / game.totalFoes
    : 1 - game.remaining / (game.waveState === 'prep' ? PREP_TIME : REGROUP_TIME);
  byId('wave-fill').style.width = `${Math.min(100, Math.max(0, progress * 100))}%`;
  const alert = game.noticeTimer > 0;
  text('orders', alert ? game.notice : CARDS[game.selected].instructions);
  byId('orders').dataset.alert = String(alert);
  for (const { type, card, button, price } of cardButtons) {
    const cooling = Math.ceil(game.cooldowns[type] || 0);
    const pressed = String(game.selected === type);
    if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    button.dataset.cooling = String(cooling > 0);
    button.dataset.low = String(game.supply < card.cost);
    const label = cooling > 0 ? `${cooling}s` : `${card.cost} SUP`;
    if (price.textContent !== label) price.textContent = label;
  }
}

function flushEvents() {
  const events = game.events.splice(0);
  if (!events.length) return;
  renderer.consume(events);
  audio.play(events);
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const changed = game.sendAction(action);
  if (changed && ['start', 'restart', 'next_level', 'menu'].includes(type)) {
    aim = null;
    keyboardAim = null;
    renderer.clear();
  }
  if (changed) {
    refresh();
    const activated = navigator.userActivation?.isActive;
    if (activated && game.phase === 'playing') audio.unlock();
  } else if (game.noticeTimer > 0) {
    refresh();
  }
  flushEvents();
  return changed;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: dispatch,
  runSelfTests,
};

function changeSector(direction) {
  const level = (game.level + direction + LEVELS.length) % LEVELS.length;
  dispatch({ type: 'select_level', level: level + 1 });
}

byId('previous').addEventListener('click', () => changeSector(-1));
byId('following').addEventListener('click', () => changeSector(1));
for (const button of modeButtons) {
  button.addEventListener('click', () => dispatch({ type: 'select_mode', mode: button.dataset.mode }));
}
byId('play').addEventListener('click', () => dispatch('start'));
byId('pause').addEventListener('click', () => dispatch('pause'));
byId('sectors').addEventListener('click', () => dispatch('menu'));
byId('retry').addEventListener('click', () => dispatch('restart'));
reportAction.addEventListener('click', () => dispatch(reportAction.dataset.action));
byId('sound').addEventListener('click', event => {
  audio.toggle();
  event.currentTarget.textContent = audio.muted ? 'Sound off' : 'Sound on';
  event.currentTarget.setAttribute('aria-pressed', String(audio.muted));
});

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return game.aim((event.clientX - rect.left) * WIDTH / rect.width, (event.clientY - rect.top) * HEIGHT / rect.height);
}

function place(target) {
  if (!target) return;
  dispatch({ type: 'place', ...target });
}

canvas.addEventListener('pointermove', event => {
  if (game.phase === 'playing' && event.pointerType !== 'touch') aim = point(event);
});
canvas.addEventListener('pointerleave', () => { aim = null; });
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || !event.isPrimary) return;
  event.preventDefault();
  audio.unlock();
  keyboardAim = null;
  const target = point(event);
  aim = event.pointerType === 'mouse' ? target : null;
  place(target);
});

function moveAim(key) {
  const target = keyboardAim ?? { lane: 2, row: 0 };
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const [dx, dy] = directions[key];
  const top = CARDS[game.selected].cooldown ? Math.ceil((GRID.entry - rowY(0)) / GRID.row) : 0;
  const lane = Math.max(0, Math.min(GRID.columns - 1, target.lane + dx));
  const row = Math.max(top, Math.min(GRID.rows - 1, target.row + dy));
  keyboardAim = game.aim(laneX(lane), rowY(row));
  aim = null;
}

document.addEventListener('keydown', event => {
  const key = event.key;
  if (!overlay.hidden && key === 'Tab') {
    const targets = [...overlay.querySelectorAll('button:not([hidden])')];
    const current = targets.indexOf(document.activeElement);
    if (event.shiftKey ? current <= 0 : current < 0 || current === targets.length - 1) {
      event.preventDefault();
      targets[event.shiftKey ? targets.length - 1 : 0].focus();
    }
    return;
  }
  if ((key === 'Escape' || key.toLowerCase() === 'p') && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    dispatch(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || event.altKey || event.ctrlKey || event.metaKey) return;
  if (/^[1-4]$/.test(key)) {
    event.preventDefault();
    dispatch({ type: 'select_card', card: cardNames[Number(key) - 1] });
    canvas.focus({ preventScroll: true });
  } else if (document.activeElement === canvas && key.startsWith('Arrow')) {
    event.preventDefault();
    moveAim(key);
  } else if (document.activeElement === canvas && (key === 'Enter' || key === ' ')) {
    event.preventDefault();
    if (!event.repeat) place(keyboardAim ?? game.aim(laneX(2), rowY(0)));
  }
});

function frame(now) {
  const dt = previousTime === null ? 0 : Math.min(.05, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  if (game.phase === 'playing') {
    game.update(dt);
    flushEvents();
    refresh();
  }
  renderer.draw(game, aim ?? keyboardAim, dt);
  requestAnimationFrame(frame);
}

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
document.addEventListener('visibilitychange', () => {
  previousTime = null;
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});
refresh();
renderer.draw(game, null, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('frontline-assault-2d');
