import { bootstrapGameSdk } from './sdk.js';
import { FARM, LEVELS } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, drawIcon } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const farm = byId('farm');
const game = createGame();
const stage = byId('stage');
const audio = createAudio();
const renderer = createRenderer(byId('scene'));
const memo = new Map();
let lastPhase;
let lastFrame;
let messageTimeout;

const playerId = 'player-1';
window.__omGame = {
  getState() {
    const { phase } = game.state;
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, index, tick, coins, wool, cloth, sheep, remaining, barn, loom, streak } = game.state;
    return { score, level: index + 1, tick, coins, wool, cloth, sheep: sheep.length,
      timeLeft: remaining, barnLevel: barn, loomLevel: loom, streak };
  },
  sendAction(action) {
    if (typeof action === 'string') return dispatch(action);
    if (!action || typeof action !== 'object') return false;
    return dispatch(action.type ?? action.action ?? action.name, action.level);
  },
  runSelfTests,
};

for (const [index, level] of LEVELS.entries()) {
  stage.add(new Option(String(index + 1).padStart(2, '0') + ' · ' + level.name, String(index)));
}
for (const canvas of document.querySelectorAll('canvas[data-icon]')) drawIcon(canvas);

const controls = new Map();
for (const button of document.querySelectorAll('#controls [data-action]')) {
  const name = button.dataset.action;
  if (!controls.has(name)) controls.set(name, []);
  controls.get(name).push(button);
}
const sites = {
  breed: farm.querySelector('.site.barn'),
  weave: farm.querySelector('.site.loom'),
  sell: farm.querySelector('.site.market'),
  shear: farm.querySelector('.site.pasture'),
};
sites.breed.dataset.label = 'Barn';
sites.weave.dataset.label = 'Loom';
sites.sell.dataset.label = 'Market';

function write(id, value) {
  if (memo.get(id) === value) return;
  byId(id).textContent = value;
  memo.set(id, value);
}

function showPhase(state) {
  if (state.phase === lastPhase) return;
  const previous = lastPhase;
  lastPhase = state.phase;
  const ready = state.phase === 'ready';
  const playing = state.phase === 'playing';
  const paused = state.phase === 'paused';
  const won = state.phase === 'win';
  const modal = !ready && !playing;
  farm.dataset.phase = state.phase;
  byId('title').hidden = !ready;
  byId('hud').hidden = ready;
  byId('controls').hidden = !playing;
  byId('pause').hidden = !playing;
  byId('scrim').hidden = !modal;
  byId('result').hidden = !modal;
  byId('result').setAttribute('role', 'dialog');
  byId('result').setAttribute('aria-modal', 'true');
  byId('hud').inert = modal;
  byId('pause').parentElement.inert = modal;
  if (modal) {
    const continuation = byId('continue');
    const next = won && state.index < LEVELS.length - 1;
    write('resultTitle', paused ? 'Farm paused' : won ? (next ? 'Order filled!' : 'Master Shepherd!') : 'Market closed');
    const goal = LEVELS[state.index].goal;
    write('resultDetail', paused ? 'Your flock will be here when you return.' : won ?
      'You earned ' + state.score + ' coins in cloth sales.' :
      'You earned ' + state.score + ' coins. The goal was ' + goal + '.');
    continuation.dataset.action = paused ? 'resume' : won ? (next ? 'next_level' : 'home') : 'restart';
    write('continue', paused ? 'Resume' : won ? (next ? 'Next stage' : 'Choose stage') : 'Try again');
    byId('replay').hidden = !paused && !won;
    continuation.focus({ preventScroll: true });
  } else if (previous && ready) {
    stage.focus({ preventScroll: true });
  } else if (previous && playing) {
    byId('pause').focus({ preventScroll: true });
  }
}

function updateHud() {
  const state = game.state;
  showPhase(state);
  if (stage.value !== String(state.index)) stage.value = String(state.index);
  if (state.phase === 'ready') return;
  const level = LEVELS[state.index];
  const stock = game.stock;
  const time = Math.ceil(state.remaining);
  const clock = Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0');
  write('stageName', (state.index + 1) + ' · ' + level.name);
  write('clock', clock);
  if (memo.get('urgent') !== (time <= 12)) {
    byId('clock').classList.toggle('urgent', time <= 12);
    memo.set('urgent', time <= 12);
  }
  write('revenue', state.score + ' / ' + level.goal);
  const progress = byId('goal');
  if (progress.max !== level.goal) progress.max = level.goal;
  if (progress.value !== Math.min(state.score, level.goal)) progress.value = Math.min(state.score, level.goal);
  write('coins', state.coins);
  write('flockSize', state.sheep.length + '/' + stock.capacity);
  write('wool', state.wool);
  write('cloth', state.cloth);
  write('streak', state.streak > 0 ? 'Market streak ×' + state.streak : '');
  write('breedHint', state.sheep.length >= stock.capacity ? 'Barn full' : stock.breedPrice + ' coins');
  write('shearHint', stock.ready ? stock.ready + ' ready' : 'Regrowing');
  write('weaveHint', stock.yield ? '+' + stock.yield + ' cloth' : FARM.woolPerCloth + ' wool per cloth');
  const bonus = state.streakTime > 0 ? Math.min(state.streak, FARM.maxStreak - 1) * FARM.saleBonus : 0;
  write('sellHint', stock.sale ? '+' + (stock.sale + bonus) + ' coins' : 'Cloth needed');
  write('barnHint', state.barn === FARM.maxUpgrade ? 'Max level' : '+' + FARM.capacityPerBarn + ' stalls · ' + stock.barnPrice + ' coins');
  write('loomHint', state.loom === FARM.maxUpgrade ? 'Max level' : '+1 per tap · ' + stock.loomPrice + ' coins');
  const label = stock.ready ? 'Pasture · ' + stock.ready + ' ready' : 'Pasture';
  if (sites.shear.dataset.label !== label) sites.shear.dataset.label = label;

  const available = {
    breed: state.sheep.length < stock.capacity && state.coins >= stock.breedPrice,
    shear: stock.ready > 0,
    weave: stock.yield > 0,
    sell: stock.sale > 0,
    upgrade_barn: state.barn < FARM.maxUpgrade && state.coins >= stock.barnPrice,
    upgrade_loom: state.loom < FARM.maxUpgrade && state.coins >= stock.loomPrice,
  };
  for (const [action, active] of Object.entries(available)) {
    const mark = String(active);
    if (memo.get(action) === mark) continue;
    memo.set(action, mark);
    for (const control of controls.get(action)) control.dataset.active = mark;
  }
}

function react(event) {
  if (!event) return;
  audio.play(event.kind);
  renderer.cue(event);
  if (event.kind === 'sell' && game.state.phase === 'win') audio.play('win');
  if (event.kind === 'hint' || event.kind === 'start') {
    clearTimeout(messageTimeout);
    byId('notice').textContent = event.kind === 'hint' ? event.text : '';
    messageTimeout = setTimeout(() => { byId('notice').textContent = ''; }, 1450);
  }
}

function dispatch(name, level) {
  const ok = game.action(name, level);
  react(game.takeEvent());
  updateHud();
  return ok;
}

farm.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.id === 'sound') {
    const muted = audio.toggle();
    button.textContent = muted ? 'Sound off' : 'Sound on';
    button.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    button.setAttribute('aria-pressed', String(muted));
    return;
  }
  if (button.dataset.action) {
    audio.unlock();
    dispatch(button.dataset.action);
  }
});
stage.addEventListener('change', () => dispatch('select', Number(stage.value)));

const shortcuts = { b: 'breed', s: 'shear', w: 'weave', m: 'sell' };
document.addEventListener('keydown', event => {
  const phase = game.state.phase;
  if (event.key === 'Tab' && !byId('result').hidden) {
    const buttons = [...byId('result').querySelectorAll('button:not([hidden])')];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
    return;
  }
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target === stage) return;
  const action = event.key === 'Escape' ? (phase === 'playing' ? 'pause' : phase === 'paused' ? 'resume' : null)
    : phase === 'playing' ? shortcuts[event.key.toLowerCase()] : null;
  if (!action) return;
  event.preventDefault();
  audio.unlock();
  dispatch(action);
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  game.advance(dt);
  react(game.takeEvent());
  updateHud();
  renderer.render(game.state, dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(renderer.resize).observe(farm);
renderer.resize();
updateHud();
requestAnimationFrame(frame);
bootstrapGameSdk('sheep-farm-tycoon');
