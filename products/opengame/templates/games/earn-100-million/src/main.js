import { bootstrapGameSdk } from './sdk.js';
import { BUSINESSES, GOODS, LEVELS, RULES, money } from './config.js';
import { createGame, equity, occupied, payout, runSelfTests, salePrice, stakeCost, tradeLimit, wealth } from './game.js';
import { createRenderer, drawIcon, drawSparkline } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const element = id => document.getElementById(id);
const setText = (id, value) => { element(id).textContent = value; };
const audio = createAudio();
const renderer = createRenderer(element('scene'), element('effects'), matchMedia('(prefers-reduced-motion: reduce)'));
const list = element('list');
const overlay = element('overlay');
let view = 'market';
let selection = 0;
let amount = 'max';
let rowView;
let rows = [];
let shownPhase;

function resetDesk() {
  view = 'market';
  selection = 0;
  amount = 'max';
  renderer.clear();
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  if (!request || typeof request.type !== 'string') return false;
  const { type } = request;
  const engaged = game.action(type, {
    index: request.index ?? selection,
    amount: request.amount ?? amount
  });
  if (!engaged) return false;
  if (['start', 'restart', 'next_level', 'title', 'select'].includes(type)) resetDesk();
  if (game.effect) {
    renderer.emit(game.effect);
    audio.play(game.effect.kind);
    game.effect = null;
  } else if (type === 'start' || type === 'restart' || type === 'next_level') {
    audio.play('start');
  }
  update();
  return true;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null
  }),
  getStats: () => ({
    score: wealth(game), level: game.level + 1, tick: game.tick, day: game.day, cash: game.cash,
    target: game.stage.goal, trades: game.trades, inventory: occupied(game), combo: game.combo,
    profit: game.profit, dividends: game.income, elapsed: game.elapsed
  }),
  sendAction,
  runSelfTests
};

function makeRow(item, index) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.action = 'listing';
  button.dataset.index = index;
  button.innerHTML = '<canvas class="item-icon" width="64" height="64" aria-hidden="true"></canvas>'
    + '<span><b></b><small></small></span><canvas class="spark" width="100" height="40" aria-hidden="true"></canvas>'
    + '<span class="list-price"><strong></strong><span></span></span>';
  button.querySelector('b').textContent = item.name;
  drawIcon(button.querySelector('.item-icon'), item.icon, item.color);
  return button;
}

function updateListings(market) {
  if (rowView !== view) {
    rows = (market ? GOODS : BUSINESSES).map(makeRow);
    list.replaceChildren(...rows);
    list.style.gridTemplateRows = 'repeat(' + rows.length + ', minmax(0, 1fr))';
    rowView = view;
  }
  rows.forEach((row, index) => {
    const change = row.querySelector('.list-price span');
    const chart = row.querySelector('.spark');
    row.setAttribute('aria-pressed', selection === index);
    if (market) {
      const goods = GOODS[index];
      const price = game.prices[index];
      const regular = goods.base * game.stage.scale;
      const delta = Math.round((price / regular - 1) * 100);
      const units = game.stock[index].units;
      row.querySelector('small').textContent = units + ' owned';
      row.querySelector('strong').textContent = money(price);
      change.textContent = delta <= -15 ? 'Bargain ' + delta + '%' : (delta > 0 ? '+' : '') + delta + '% vs avg';
      change.className = delta < 0 ? 'down' : 'up';
      drawSparkline(chart, game.history[index].slice(-7), goods.color);
    } else {
      const stakes = game.stakes[index];
      row.querySelector('small').textContent = BUSINESSES[index].industry + ' · ' + stakes + '/' + RULES.maxStakes;
      row.querySelector('strong').textContent = money(stakeCost(game, index));
      change.textContent = '+' + money(payout(game, index)) + ' / stake';
      change.className = 'down';
      const outlook = [0, 1, 2, 3, 4].map(offset => payout(game, index, game.day + 1 + offset));
      drawSparkline(chart, outlook, BUSINESSES[index].color);
    }
  });
}

function updateTicket(market) {
  const buy = element('buy');
  const sell = element('sell');
  element('amounts').hidden = !market;
  document.querySelectorAll('[data-amount]').forEach(button => {
    button.setAttribute('aria-pressed', String(amount) === button.dataset.amount);
  });
  if (market) {
    const { units, cost } = game.stock[selection];
    const ask = game.prices[selection];
    const bid = salePrice(game, selection);
    const cap = amount === 'max' ? Infinity : amount;
    const buying = Math.min(cap, tradeLimit(game, selection, 'buy'));
    const selling = Math.min(cap, units);
    setText('pick', GOODS[selection].name);
    setText('ticket-note', units ? 'Avg. cost ' + money(Math.round(cost / units)) + ' · Sell ' + money(bid) + '/unit'
      : 'Buy ' + money(ask) + ' · Sell ' + money(bid) + ' per unit');
    buy.textContent = buying ? 'Buy ' + buying + ' · ' + money(buying * ask) : 'Buy';
    sell.textContent = selling ? 'Sell ' + selling + ' · ' + money(selling * bid) : 'Sell';
    buy.disabled = buying === 0;
    sell.disabled = selling === 0;
    buy.dataset.action = 'buy';
    sell.dataset.action = 'sell';
  } else {
    const cost = stakeCost(game, selection);
    setText('pick', BUSINESSES[selection].name);
    setText('ticket-note', game.day === game.stage.days ? 'No more dividend days' : 'Tomorrow: ' + money(payout(game, selection)) + ' per stake');
    buy.textContent = 'Invest · ' + money(cost);
    sell.textContent = game.stakes[selection] ? 'Cash out · ' + money(equity(game, selection)) : 'Cash out';
    buy.disabled = game.cash < cost || game.stakes[selection] >= RULES.maxStakes || game.day === game.stage.days;
    sell.disabled = game.stakes[selection] === 0;
    buy.dataset.action = 'invest';
    sell.dataset.action = 'divest';
  }
}

function updateDesk() {
  const net = wealth(game);
  const progress = Math.min(100, Math.round(100 * net / game.stage.goal));
  const market = view === 'market';
  setText('chapter', (game.level + 1) + ' / ' + LEVELS.length + ' · ' + game.stage.name);
  setText('worth', money(net));
  element('worth').title = 'Cash, sellable inventory and business equity';
  setText('day', 'Day ' + game.day);
  setText('deadline', 'of ' + game.stage.days);
  setText('wallet', 'Cash ' + money(game.cash));
  setText('target', 'Goal ' + money(game.stage.goal));
  element('goal-fill').style.width = progress + '%';
  element('goal-fill').parentElement.setAttribute('aria-valuenow', progress);
  setText('notice', game.notice);
  element('market').setAttribute('aria-pressed', market);
  element('business').setAttribute('aria-pressed', !market);
  setText('list-label', market ? 'LIVE QUOTES' : 'AVAILABLE STAKES');
  setText('list-meta', market ? occupied(game) + ' / ' + game.stage.space + ' IN BAG' : 'DAILY DIVIDENDS');
  element('advance').firstChild.data = game.day === game.stage.days ? 'Close market ' : 'Next day ';
  updateListings(market);
  updateTicket(market);
}

function updateOverlay() {
  const { phase } = game;
  if (phase === 'playing' || phase === 'ready') {
    if (overlay.open) overlay.close();
    return;
  }
  const next = phase === 'win' && game.level + 1 < LEVELS.length;
  const action = element('overlay-action');
  const paused = phase === 'paused';
  setText('overlay-kicker', game.stage.name.toUpperCase());
  setText('overlay-title', paused ? 'Market on hold' : phase === 'loss' ? 'Closing bell' : next ? 'Target hit' : 'The 100 Million Club');
  setText('overlay-text', paused ? 'Your market will be here when you return.'
    : 'Net worth ' + money(wealth(game)) + ' · Goal ' + money(game.stage.goal));
  action.textContent = paused ? 'Resume' : next ? 'Next stage' : 'Play again';
  action.dataset.action = paused ? 'resume' : next ? 'next_level' : 'restart';
  if (!overlay.open) overlay.showModal();
}

function update() {
  const ready = game.phase === 'ready';
  element('title').hidden = !ready;
  element('desk').hidden = ready;
  if (ready) {
    const select = element('stage-select');
    LEVELS.forEach((stage, index) => {
      select.options[index].textContent = (index + 1) + '. ' + stage.name + (game.cleared.has(index) ? ' · Cleared' : '');
    });
    select.value = game.level;
    setText('stage-story', game.stage.story + ' Reach ' + money(game.stage.goal) + ' in ' + game.stage.days + ' days.');
  } else {
    updateDesk();
  }
  updateOverlay();
  if (shownPhase !== game.phase) {
    if (game.phase === 'playing' && shownPhase !== 'paused') element('advance').focus({ preventScroll: true });
    if (ready && shownPhase) element('stage-select').focus({ preventScroll: true });
    shownPhase = game.phase;
  }
}

LEVELS.forEach((stage, index) => element('stage-select').add(new Option(stage.name, index)));
element('stage-select').addEventListener('change', event => sendAction({ type: 'select', index: Number(event.target.value) }));
document.querySelector('.cabinet').addEventListener('click', event => {
  const control = event.target.closest('button[data-action]');
  if (!control || control.disabled) return;
  audio.prepare();
  const { action } = control.dataset;
  if (action === 'sound') {
    const enabled = audio.toggle();
    control.textContent = enabled ? 'Sound on' : 'Sound off';
    control.setAttribute('aria-pressed', enabled);
  } else if (action === 'market' || action === 'business') {
    if (view === action) return;
    view = action;
    selection = 0;
    audio.play('select');
    updateDesk();
  } else if (action === 'listing' || action === 'amount') {
    if (action === 'listing') selection = Number(control.dataset.index);
    else amount = control.dataset.amount === 'max' ? 'max' : Number(control.dataset.amount);
    audio.play('select');
    updateDesk();
  } else {
    sendAction(action);
  }
});

overlay.addEventListener('cancel', event => {
  event.preventDefault();
  if (game.phase === 'paused') sendAction('resume');
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !overlay.open && game.phase === 'playing') sendAction('pause');
});

update();
new ResizeObserver(renderer.resize).observe(element('scene'));
renderer.resize();
let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(RULES.maxStep, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.step(dt);
  renderer.draw(dt, game.phase);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('earn-100-million');
