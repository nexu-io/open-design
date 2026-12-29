import { bootstrapGameSdk } from './sdk.js';
import { ECONOMY, FRAME, ITEMS, LEVELS, NEIGHBORS, STATIONS } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, plotAction } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = createGame();
const audio = createAudio();
let renderer;

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction,
  runSelfTests,
};

const canvas = byId('village');
renderer = createRenderer(canvas);
const chapterPicker = byId('chapter');
const orderButton = byId('order');
const plotControls = byId('plot-controls');
const modal = byId('modal');
const modalPrimary = byId('modal-primary');
const modalSecondary = byId('modal-secondary');
const portrait = orderButton.querySelector('.portrait');
const fields = Object.fromEntries([
  'title', 'hud', 'previous', 'forward', 'chapter-count', 'chapter-number', 'chapter-name',
  'clock', 'score', 'orders', 'wallet', 'earnings-progress', 'orders-progress', 'hint', 'neighbor',
  'order-recipe', 'order-action', 'modal-label', 'modal-title', 'modal-copy',
].map(id => [id, byId(id)]));

const pantry = Object.fromEntries(Object.entries(ITEMS).map(([id, item]) => {
  const cell = document.createElement('span');
  const amount = document.createElement('b');
  amount.style.setProperty('--item', item.color);
  cell.append(amount, item.plural);
  byId('inventory').append(cell);
  return [id, amount];
}));

const stations = Object.fromEntries(Object.entries(STATIONS).map(([id, spec]) => {
  const plot = document.createElement('button');
  const upgrade = document.createElement('button');
  for (const button of [plot, upgrade]) {
    button.type = 'button';
    button.style.left = spec.x / FRAME.width * 100 + '%';
    plotControls.append(button);
  }
  plot.className = 'plot';
  plot.dataset.station = id;
  plot.style.top = (spec.y - 4) / FRAME.height * 100 + '%';
  plot.addEventListener('click', () => act({ type: 'tap_station', station: id }));
  upgrade.className = 'upgrade';
  upgrade.style.top = (spec.y + 77) / FRAME.height * 100 + '%';
  upgrade.textContent = 'Upgrade · ' + spec.upgrade;
  upgrade.setAttribute('aria-label', 'Upgrade ' + spec.name + ' for ' + spec.upgrade + ' coins');
  upgrade.addEventListener('click', () => act({ type: 'upgrade', station: id }));
  return [id, { plot, upgrade }];
}));

for (const [i, chapter] of LEVELS.entries()) {
  const option = document.createElement('option');
  option.value = i + 1;
  option.textContent = chapter.name;
  chapterPicker.append(option);
}

function setText(element, value) {
  const next = String(value);
  if (element.textContent !== next) element.textContent = next;
}

let lastPhase;
let modalAction;

function updateUI() {
  const state = game.board;
  const chapter = LEVELS[state.level];
  const title = state.phase === 'title';
  const playing = state.phase === 'playing';
  const showModal = !title && !playing;
  const chapterNumber = String(state.level + 1).padStart(2, '0');

  fields.title.hidden = !title;
  fields.hud.hidden = title;
  fields.hud.inert = !playing;
  plotControls.hidden = !playing;
  modal.hidden = !showModal;

  if (title) {
    chapterPicker.value = state.level + 1;
    setText(fields['chapter-count'], 'Chapter ' + chapterNumber + ' / ' + LEVELS.length);
    fields.previous.disabled = state.level === 0;
    fields.forward.disabled = state.level === LEVELS.length - 1;
    if (lastPhase && lastPhase !== 'title') byId('play').focus();
  } else {
    setText(fields['chapter-number'], 'Chapter ' + chapterNumber);
    setText(fields['chapter-name'], chapter.name);
    const seconds = Math.ceil(state.remaining);
    setText(fields.clock, Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
    fields.clock.classList.toggle('urgent', seconds <= 12);
    setText(fields.score, state.score + ' / ' + chapter.goal);
    setText(fields.orders, state.deliveries + ' / ' + chapter.deliveries);
    setText(fields.wallet, state.wallet);
    fields['earnings-progress'].max = chapter.goal;
    fields['earnings-progress'].value = state.score;
    fields['orders-progress'].max = chapter.deliveries;
    fields['orders-progress'].value = state.deliveries;
    for (const [item, amount] of Object.entries(state.inventory)) setText(pantry[item], amount);
    setText(fields.hint, state.hint);

    const order = game.currentOrder();
    const canDeliver = game.canDeliver();
    const recipe = Object.entries(order.needs).map(([id, count]) =>
      count + ' ' + (count === 1 ? ITEMS[id].name : ITEMS[id].plural)).join(' + ');
    portrait.dataset.neighbor = order.neighbor;
    setText(fields.neighbor, NEIGHBORS[order.neighbor] + ' · Town order');
    setText(fields['order-recipe'], recipe);
    setText(fields['order-action'], (canDeliver ? 'Deliver +' : 'Pays ') + order.reward);
    orderButton.classList.toggle('available', canDeliver);

    for (const [id, { plot, upgrade }] of Object.entries(stations)) {
      const spec = STATIONS[id];
      const station = state.stations[id];
      const label = spec.name + ' — ' + plotAction(id, state);
      if (plot.getAttribute('aria-label') !== label) plot.setAttribute('aria-label', label);
      upgrade.hidden = !station.rank || station.rank >= ECONOMY.maxRank || state.wallet < spec.upgrade;
    }
  }
  if (showModal && lastPhase !== state.phase) {
    const paused = state.phase === 'paused';
    const won = state.phase === 'victory';
    const finale = won && state.level + 1 === LEVELS.length;
    modalAction = paused ? 'resume' : won ? (finale ? 'menu' : 'next_level') : 'restart';
    setText(fields['modal-label'], 'Chapter ' + chapterNumber + ' · ' + chapter.name);
    setText(fields['modal-title'], paused ? 'Taking a break' : won ? (finale ? 'The village is thriving!' : 'Chapter complete') : 'The market has closed');
    const filled = state.deliveries >= chapter.deliveries ? state.deliveries : state.deliveries + ' of ' + chapter.deliveries;
    const summary = 'You earned ' + state.score + ' coins and filled ' + filled + ' orders.';
    setText(fields['modal-copy'], paused ? 'Your village will be here when you return.' : summary);
    setText(modalPrimary, paused ? 'Resume' : won ? (finale ? 'Chapter select' : 'Next chapter') : 'Try again');
    modalSecondary.hidden = state.phase === 'gameover';
    modalSecondary.textContent = 'Restart chapter';
    byId('menu').hidden = finale;
    modalPrimary.focus();
  } else if (playing && lastPhase !== 'playing') {
    stations.garden.plot.focus({ preventScroll: true, focusVisible: false });
  }
  lastPhase = state.phase;
}

function sendAction(action) {
  const previous = game.board;
  const handled = game.sendAction(action);
  if (previous !== game.board) renderer.clear();
  updateUI();
  return handled;
}

function act(action) {
  audio.unlock();
  const phase = game.board.phase;
  if (sendAction(action) && phase !== 'playing' && game.board.phase === 'playing') audio.play('start');
}

function choose(offset) {
  const level = Math.min(LEVELS.length, Math.max(1, game.board.level + 1 + offset));
  sendAction({ type: 'select_level', level });
}

fields.previous.addEventListener('click', () => choose(-1));
fields.forward.addEventListener('click', () => choose(1));
chapterPicker.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(chapterPicker.value) }));
byId('play').addEventListener('click', () => act('start'));
byId('pause').addEventListener('click', () => act('pause'));
byId('sound').addEventListener('click', event => {
  const enabled = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', enabled);
  event.currentTarget.textContent = enabled ? 'Sound on' : 'Sound off';
});
orderButton.addEventListener('click', () => act('deliver'));
modalPrimary.addEventListener('click', () => act(modalAction));
modalSecondary.addEventListener('click', () => act('restart'));
byId('menu').addEventListener('click', () => act('menu'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.board.phase === 'playing') act('pause');
    else if (game.board.phase === 'paused') act('resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const choices = [...modal.querySelectorAll('button:not([hidden])')];
    if (event.shiftKey && document.activeElement === choices[0]) {
      event.preventDefault();
      choices.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === choices.at(-1)) {
      event.preventDefault();
      choices[0].focus();
    }
  }
});

function resize() {
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
  canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
}

new ResizeObserver(resize).observe(canvas);
resize();
updateUI();
let previousTime;
let headTime = 0;
let nextUI = 0;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(FRAME.maxStep, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  headTime += dt;
  game.step(dt);
  for (const event of game.board.events.splice(0)) {
    renderer.add(event);
    audio.play(event.kind);
  }
  if (lastPhase !== game.board.phase || now >= nextUI) {
    updateUI();
    nextUI = now + 100;
  }
  renderer.render(game.board, headTime, dt);
  audio.update(game.board.phase === 'playing');
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('happy-village-life');
