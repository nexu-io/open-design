import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FRUITS, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { OrchardAudio } from './audio.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const game = new Game();
const audio = new OrchardAudio();
const canvas = byId('field');
const titleScreen = byId('title-screen');
const hud = byId('hud');
const result = byId('result');
const picker = byId('stage-picker');
const stageList = byId('stage-list');
const playerId = 'player-1';
const STORAGE_SLOT = 'mega-melon-3d:records:v2';
let records = {};
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) records = saved;
} catch {}
let renderer;
let pointer = null;
let outcomeReason = '';
let resultAction = 'resume';
let displayedPhase;
let showResultAt = 0;
const stageButtons = [];
const ladder = [];

const formatNumber = new Intl.NumberFormat('en');
const stageNumber = index => String(index + 1).padStart(2, '0');
const best = () => Number(records[game.level]?.score) || 0;
const completed = index => Boolean(records[index]?.cleared);

function styleFruit(element, tier) {
  if (element.dataset.tier === String(tier)) return;
  const fruit = FRUITS[tier];
  element.dataset.tier = tier;
  element.style.setProperty('--fruit', fruit.color);
  element.style.setProperty('--fruit-highlight', fruit.accent);
}

function choose(level) {
  game.reset(level, 'title');
  showResultAt = 0;
  renderer?.resetEffects();
  byId('stage-index').textContent = stageNumber(level);
  byId('stage-name').textContent = STAGES[level].name;
  stageButtons.forEach((button, index) => {
    button.setAttribute('aria-pressed', String(index === level));
    button.querySelector('small').textContent = completed(index)
      ? 'Stage cleared'
      : `Make ${FRUITS[STAGES[index].goal].name.toLowerCase()}`;
  });
  update();
}

function openPicker() {
  if (picker.open) return;
  picker.showModal();
  stageButtons[game.level]?.focus();
}

function reset(level) {
  if (picker.open) picker.close();
  clearPointer();
  game.reset(level);
  outcomeReason = '';
  showResultAt = 0;
  renderer?.resetEffects();
  audio.play({ type: 'start' });
}

function clearPointer() {
  const active = pointer;
  pointer = null;
  if (active !== null && canvas.hasPointerCapture(active)) canvas.releasePointerCapture(active);
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action || typeof action !== 'object') return false;
  let accepted = true;
  switch (action.type ?? action.action) {
    case 'start':
      if (game.phase !== 'title') return false;
      reset(Number.isInteger(action.level) ? action.level - 1 : game.level);
      break;
    case 'restart':
      reset(game.level);
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      clearPointer();
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.level >= STAGES.length - 1) return false;
      reset(game.level + 1);
      break;
    case 'select_stage':
      if (!Number.isInteger(action.level) || action.level < 1 || action.level > STAGES.length) return false;
      choose(action.level - 1);
      break;
    case 'stages':
      clearPointer();
      choose(game.level);
      openPicker();
      break;
    case 'aim':
      accepted = game.aim(action.x);
      break;
    case 'left':
      accepted = game.aim(game.aimX - .26);
      break;
    case 'right':
      accepted = game.aim(game.aimX + .26);
      break;
    case 'drop':
    case 'primary':
      accepted = game.drop(action.x);
      break;
    default:
      return false;
  }
  if (accepted) update();
  return accepted;
}

const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: game.aimX, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, drops: game.drops,
      dropsLeft: game.remaining, merges: game.merges, bestCombo: game.bestCombo,
      highestTier: game.highest + 1, best: Math.max(best(), game.score),
    };
  },
  sendAction,
  runSelfTests,
};

for (const [index, stage] of STAGES.entries()) {
  const button = document.createElement('button');
  button.className = 'stage-option';
  button.type = 'button';
  const number = document.createElement('span');
  number.className = 'stage-index';
  number.textContent = stageNumber(index);
  const label = document.createElement('span');
  const name = document.createElement('strong');
  name.textContent = stage.name;
  label.append(name, document.createElement('small'));
  button.append(number, label);
  button.addEventListener('click', () => {
    choose(index);
    picker.close();
    byId('play').focus();
  });
  stageButtons.push(button);
  stageList.append(button);
}
for (const [tier, fruit] of FRUITS.entries()) {
  const item = document.createElement('li');
  const chip = document.createElement('i');
  chip.className = 'fruit-chip';
  chip.style.setProperty('--fruit-size', `${9 + tier * .92}px`);
  styleFruit(chip, tier);
  item.title = fruit.name;
  item.setAttribute('aria-label', fruit.name);
  item.append(chip);
  ladder.push(item);
  byId('fruit-ladder').append(item);
}

const fields = Object.fromEntries(['score', 'best', 'goal-name', 'level-label', 'next-name', 'drops-left', 'play-hint']
  .map(id => [id, byId(id)]));

function setText(element, next) {
  if (element.textContent !== next) element.textContent = next;
}

function update() {
  if (displayedPhase !== game.phase) {
    const oldPhase = displayedPhase;
    displayedPhase = game.phase;
    titleScreen.hidden = game.phase !== 'title';
    hud.hidden = game.phase === 'title';
    result.hidden = game.phase === 'title' || game.phase === 'playing' || performance.now() < showResultAt;
    canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
    byId('pause').hidden = game.phase !== 'playing';
    byId('sound').hidden = game.phase !== 'playing';
    if (!result.hidden) showResult();
    else if (game.phase === 'playing' && oldPhase) canvas.focus({ preventScroll: true });
  }
  if (game.phase === 'title') return;
  setText(fields.score, formatNumber.format(game.score));
  setText(fields.best, formatNumber.format(Math.max(game.score, best())));
  setText(fields['level-label'], `STAGE ${stageNumber(game.level)}`);
  setText(fields['goal-name'], FRUITS[game.stage.goal].name);
  setText(fields['next-name'], game.remaining > 1 ? FRUITS[game.next].name : '—');
  byId('next-fruit').hidden = game.remaining <= 1;
  setText(fields['drops-left'], String(game.remaining));
  styleFruit(byId('goal-fruit'), game.stage.goal);
  styleFruit(byId('next-fruit'), game.next);
  byId('rim-warning').hidden = game.phase !== 'playing' || game.overflow < .2;
  if (game.drops || !fields['play-hint'].querySelector('span')) {
    const hint = game.drops ? (game.remaining ? 'Match two identical fruits' : 'Let the fruit settle') : '';
    if (hint) setText(fields['play-hint'], hint);
    else {
      const dot = document.createElement('span');
      fields['play-hint'].replaceChildren('Drag to aim', dot, 'Release to drop');
    }
  }
  for (let tier = 0; tier < ladder.length; tier++) {
    const item = ladder[tier];
    const reached = String(tier <= game.highest);
    const goal = String(tier === game.stage.goal);
    if (item.dataset.reached !== reached) item.dataset.reached = reached;
    if (item.dataset.goal !== goal) item.dataset.goal = goal;
  }
}

function showResult() {
  clearPointer();
  const win = game.phase === 'victory';
  const paused = game.phase === 'paused';
  const finale = win && game.level === STAGES.length - 1;
  resultAction = paused ? 'resume' : win ? (finale ? 'stages' : 'next_level') : 'restart';
  styleFruit(byId('result-icon'), win ? game.stage.goal : game.highest);
  byId('result-kicker').textContent = `STAGE ${stageNumber(game.level)} · ${game.stage.name.toUpperCase()}`;
  byId('result-title').textContent = paused ? 'Taking a breather?' : win ? (finale ? 'Mega harvest!' : 'Stage cleared!') : 'Harvest over';
  byId('result-description').textContent = paused ? 'Your fruit is right where you left it.' : win
    ? `${FRUITS[game.stage.goal].name} made · ${formatNumber.format(game.score)} points`
    : outcomeReason;
  const primary = byId('result-primary');
  primary.textContent = { resume: 'Resume', next_level: 'Next stage', stages: 'Choose a stage', restart: 'Try again' }[resultAction];
  byId('retry').hidden = resultAction === 'restart';
  byId('back').hidden = resultAction === 'stages';
  primary.focus({ preventScroll: true });
}

byId('choose-stage').addEventListener('click', openPicker);
picker.addEventListener('click', event => {
  if (event.target === picker && event.clientY < picker.getBoundingClientRect().top) picker.close();
});
byId('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('sound').addEventListener('click', event => {
  const muted = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
byId('retry').addEventListener('click', () => sendAction('restart'));
byId('back').addEventListener('click', () => sendAction('stages'));
byId('result-primary').addEventListener('click', () => sendAction(resultAction));

function pointerAim(event) {
  game.aim(renderer?.aimAt(event.clientX));
}
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  pointerAim(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer || (pointer === null && event.pointerType === 'mouse')) pointerAim(event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  pointerAim(event);
  clearPointer();
  sendAction('drop');
});
canvas.addEventListener('pointercancel', clearPointer);
canvas.addEventListener('lostpointercapture', event => { if (event.pointerId === pointer) pointer = null; });
document.addEventListener('keydown', event => {
  if (picker.open || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (game.phase !== 'playing') return;
  const action = { ArrowLeft: 'left', ArrowRight: 'right', Space: 'drop', Enter: 'drop' }[event.code];
  if (!action || event.target.closest?.('button')) return;
  event.preventDefault();
  if (action !== 'drop' || !event.repeat) {
    audio.unlock();
    sendAction(action);
  }
});

function processEvents() {
  if (!game.events.length) return false;
  for (const event of game.events.splice(0)) {
    renderer?.react(event);
    audio.play(event);
    if (event.type === 'gameover') outcomeReason = event.reason;
    if (event.type === 'victory') showResultAt = performance.now() + 470;
    if (event.type === 'merge' || event.type === 'victory') {
      records[game.level] = { score: Math.max(best(), game.score), cleared: completed(game.level) || event.type === 'victory' };
      try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(records)); } catch {}
    }
  }
  return true;
}

choose(0);
try {
  renderer = new Renderer(canvas, byId('effects'), document.querySelector('.scoreboard'), document.querySelector('.game-dock'));
} catch {
  byId('render-error').hidden = false;
}
let lastFrame;
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - (lastFrame ?? now)) / 1000));
  lastFrame = now;
  game.advance(dt);
  const changed = processEvents();
  if (changed || game.phase === 'playing' || displayedPhase !== game.phase) update();
  if (showResultAt && now >= showResultAt) {
    showResultAt = 0;
    if (game.phase === 'victory') {
      result.hidden = false;
      showResult();
    }
  }
  renderer?.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('watermelon-merge-3d');
