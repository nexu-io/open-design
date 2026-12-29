import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { CATEGORIES, LEVELS, PAGE_SIZE, STORAGE_SLOT, WARDROBE } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, drawThumbnail } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const title = byId('title');
const brief = byId('brief');
const wardrobe = byId('wardrobe');
const stage = byId('stage');
const items = byId('items');
const outfitInfo = byId('item-info');
const outcome = byId('outcome');
const advance = byId('continue');
const retry = byId('retry');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const submit = byId('submit');
const renderer = createRenderer(canvas);
const audio = createAudio();

let best = {};
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (saved && typeof saved === 'object') best = saved;
} catch {
  // The game remains playable when the browser gives an embed no storage.
}

let muted = false;
let pageStamp = '';
let lastPhase;
let regions;
const tabs = new Map();
const game = createGame((type, data = {}) => {
  if (type === 'win') {
    const { level, score } = game.getStats();
    if (score > (Number(best[level]) || 0)) {
      best[level] = score;
      try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(best)); } catch {}
      updateStageLabel(level - 1);
    }
  }
  renderer.burst(type, data);
  audio.cue(type, data);
  updateInterface(type);
});

function sendAction(action) {
  return game.send(action);
}

window.__omGame = Object.freeze({ getState: game.getState, getStats: game.getStats, sendAction, runSelfTests });

function stageNumber(index) {
  return String(index + 1).padStart(2, '0');
}

function updateStageLabel(index) {
  const score = Number(best[index + 1]);
  stage.options[index].textContent = stageNumber(index) + ' / ' + LEVELS[index].name + (score >= LEVELS[index].target ? ' · Best ' + score : '');
}

LEVELS.forEach((_, index) => {
  stage.add(new Option('', index));
  updateStageLabel(index);
});
for (const { id, label } of CATEGORIES) {
  const button = document.createElement('button');
  button.className = 'category';
  button.textContent = label;
  button.onclick = () => sendAction({ type: 'category', category: id });
  byId('categories').append(button);
  tabs.set(id, button);
}

function itemText(item) {
  return item.color + ' ' + item.name + ' · ' + item.style + ' / ' + item.family;
}

function updateWardrobe(view) {
  const { category, page, pages, look, judging } = view;
  const selected = look[category];
  for (const [id, tab] of tabs) {
    tab.setAttribute('aria-pressed', id === category);
    tab.disabled = Boolean(judging);
  }
  byId('prev').disabled = byId('next').disabled = Boolean(judging);
  const stamp = category + '/' + page;
  if (stamp !== pageStamp) {
    pageStamp = stamp;
    const cards = WARDROBE[category].slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(item => {
      const button = document.createElement('button');
      button.className = 'item';
      button.dataset.index = item.index;
      button.title = itemText(item);
      button.setAttribute('aria-label', itemText(item));
      button.onclick = () => sendAction({ type: 'equip', category, index: item.index });
      const thumbnail = document.createElement('canvas');
      thumbnail.width = 68;
      thumbnail.height = 66;
      thumbnail.setAttribute('aria-hidden', 'true');
      drawThumbnail(thumbnail, category, item);
      const label = document.createElement('small');
      label.textContent = item.family;
      const style = document.createElement('small');
      style.className = 'item-style';
      style.textContent = item.style;
      button.append(thumbnail, label, style);
      return button;
    });
    items.replaceChildren(...cards);
  }
  for (const button of items.children) {
    button.setAttribute('aria-pressed', Number(button.dataset.index) === selected);
    button.disabled = Boolean(judging);
  }
  outfitInfo.textContent = (page + 1) + '/' + pages + '  ·  Wearing ' + itemText(WARDROBE[category][selected]);
  submit.disabled = Boolean(judging);
  submit.textContent = judging ? 'Judges are scoring…' : 'Walk the runway';
}

function showOutcome(view) {
  const { phase, fit, level, index } = view;
  const paused = phase === 'paused';
  const won = phase === 'win';
  const finale = won && index === LEVELS.length - 1;
  byId('outcome-label').textContent = paused ? 'Intermission' : level.name;
  byId('outcome-title').textContent = paused ? 'Take a breath' : finale ? 'Finale champion' : won ? 'Runway cleared' : 'One more fitting';
  byId('outcome-detail').textContent = paused ? 'Your look is ready when you are.' :
    fit.score + ' / 100 points · target ' + level.target + (won ? ' reached' : '');
  const labels = [['Base look', fit.base], [level.style + ' style', fit.style], ['Theme colors', fit.palette], ['Harmony bonus', fit.harmony]];
  const rows = paused ? [] : labels.map(([name, value]) => {
    const row = document.createElement('li');
    const score = document.createElement('strong');
    score.textContent = '+' + value;
    row.append(name, score);
    return row;
  });
  byId('breakdown').replaceChildren(...rows);
  advance.textContent = paused ? 'Resume' : won ? 'Next runway' : 'Refine this look';
  advance.hidden = finale;
  advance.dataset.action = paused ? 'resume' : won ? 'next_level' : 'refit';
  retry.className = advance.hidden ? 'primary' : 'quiet';
  outcome.showModal();
}

function measure() {
  const top = brief.hidden ? 0 : brief.offsetTop + brief.offsetHeight;
  regions = { top, bottom: title.hidden ? wardrobe.offsetTop : title.offsetTop };
}

function updateInterface(action) {
  const view = game.view();
  const { phase, index, level, fit } = view;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  const modal = !ready && !playing;
  title.hidden = !ready;
  pause.hidden = ready;
  wardrobe.hidden = brief.hidden = ready;
  if (ready) stage.value = index;
  else {
    byId('stage-number').textContent = 'Runway ' + stageNumber(index) + ' / ' + LEVELS.length;
    byId('stage-name').textContent = level.name;
    byId('theme').textContent = 'Request  ·  ' + level.style + '  /  ' + level.colors.join(' or ');
    byId('score').textContent = fit.score;
    byId('target').textContent = '/ ' + level.target + ' to clear';
    byId('progress').value = fit.score;
    updateWardrobe(view);
  }

  if (modal && phase !== lastPhase) {
    if (outcome.open) outcome.close();
    showOutcome(view);
  } else if (!modal && outcome.open) {
    outcome.close();
  }

  if (action === 'home') play.focus();
  if (['start', 'next_level', 'restart', 'refit'].includes(action)) tabs.get(view.category).focus();
  audio.sync(playing);
  lastPhase = phase;
  measure();
}

function resize() {
  renderer.resize();
  measure();
}

stage.onchange = () => sendAction({ type: 'select_stage', level: Number(stage.value) });
play.onclick = () => sendAction('start');
pause.onclick = () => sendAction('pause');
submit.onclick = () => sendAction('submit');
byId('prev').onclick = () => sendAction({ type: 'page', delta: -1 });
byId('next').onclick = () => sendAction({ type: 'page', delta: 1 });
advance.onclick = () => sendAction(advance.dataset.action);
retry.onclick = () => sendAction('restart');
byId('home').onclick = () => sendAction('home');
sound.onclick = () => {
  muted = !muted;
  audio.setMuted(muted);
  sound.setAttribute('aria-pressed', !muted);
};
outcome.oncancel = event => {
  event.preventDefault();
  if (game.getState().phase === 'paused') sendAction('resume');
};
document.addEventListener('pointerdown', audio.unlock, { once: true, capture: true });
document.addEventListener('keydown', audio.unlock, { once: true, capture: true });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && game.getState().phase === 'playing' && event.target !== stage) sendAction('pause');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.getState().phase === 'playing') sendAction('pause');
});
window.addEventListener('resize', resize);

updateInterface();
resize();
renderer.draw(game.view(), 0, regions);
let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.max(0, Math.min(.05, (now - lastFrame) / 1000));
  lastFrame = now;
  game.step(dt);
  renderer.draw(game.view(), dt, regions);
  audio.update();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('sweet-princess-dress');
