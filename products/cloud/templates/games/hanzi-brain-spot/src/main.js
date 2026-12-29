import { bootstrapGameSdk } from './sdk.js';
import { createAudio } from './audio.js';
import { FIELD, LEVELS, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer, targetAt } from './renderer.js';

const el = (id) => document.getElementById(id);
const canvas = el('board');
const stageSelect = el('stage-select');
const modeSelect = el('mode-select');
const feedback = el('feedback');
const mainButton = el('outcome-main');
const game = new Game();
const audio = createAudio();
const renderer = new Renderer(canvas);
const ui = { focus: null, miss: null, missUntil: 0, message: '', kind: '' };
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

function getState() {
  const phase = phaseMap[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, lives: game.lives,
    combo: game.combo, clues: game.found.length, totalClues: game.stage.answer.length,
    mistakes: game.mistakes, elapsed: game.elapsed,
  };
}

function resetFeedback() {
  Object.assign(ui, { focus: null, miss: null, missUntil: 0, message: '', kind: '' });
  renderer.clearEffects();
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action) return false;
  const oldPhase = game.phase;
  let accepted;
  switch (action.type ?? action.action) {
    case 'start':
      game.select(Number(stageSelect.value || game.level), modeSelect.value);
      accepted = game.start();
      break;
    case 'restart': accepted = game.restart(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level': accepted = game.next(); break;
    case 'title': accepted = game.title(); break;
    case 'select_stage':
      accepted = game.select(action.level - 1, action.mode ?? game.mode);
      break;
    case 'tap':
    case 'hint': {
      const type = action.type ?? action.action;
      const id = typeof action.id === 'string' ? action.id :
        Number.isFinite(action.x) && Number.isFinite(action.y) ? targetAt(game.stage, action.x, action.y) : undefined;
      const event = type === 'hint' ? game.hint() : game.tap(id);
      if (!event) return false;
      ui.message = event.text;
      ui.kind = event.kind;
      if (event.kind !== 'hint') {
        ui.miss = event.kind === 'miss' ? id : null;
        ui.missUntil = renderer.time + .4;
        renderer.burst(game.stage.items.find((item) => item.id === id), event);
      }
      audio.play(oldPhase === game.phase ? event.kind : game.phase, event.combo);
      renderHUD(oldPhase !== game.phase);
      return true;
    }
    default: return false;
  }
  if (!accepted) return false;
  if (game.phase === 'title' || ['start', 'restart', 'next_level'].includes(action.type ?? action.action)) resetFeedback();
  if (game.phase === 'playing' && oldPhase !== 'paused') audio.play('start');
  renderHUD(true);
  return true;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

function renderHUD(moveFocus = false) {
  const isTitle = game.phase === 'title';
  const isPlaying = game.phase === 'playing';
  const isOverlay = !isTitle && !isPlaying;
  el('title').hidden = !isTitle;
  el('play').hidden = isTitle;
  el('overlay').hidden = !isOverlay;
  el('play').inert = isOverlay;
  canvas.tabIndex = isPlaying ? 0 : -1;
  if (isTitle) {
    stageSelect.value = String(game.level);
    modeSelect.value = game.mode;
    el('mode-info').textContent = game.mode === 'classic' ?
      `每关有 ${RULES.lives} 次试错机会` : '试错次数不限，随时练习';
    if (moveFocus) el('start').focus({ preventScroll: true });
    return;
  }

  const stage = game.stage;
  el('stage-count').textContent = `${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  el('score').textContent = game.score;
  el('lives-title').textContent = game.mode === 'classic' ? '机会' : '模式';
  el('lives').textContent = game.mode === 'classic' ? game.lives : '练习';
  el('lives').dataset.low = game.mode === 'classic' && game.lives === 1;
  el('category').textContent = stage.category;
  el('stage-title').textContent = stage.title;
  el('prompt').textContent = stage.prompt;
  el('instruction').textContent = stage.instruction;
  el('found').textContent = `${game.found.length} / ${stage.answer.length}`;
  el('marks').replaceChildren(...stage.answer.map((_, i) => {
    const mark = document.createElement('i');
    mark.classList.toggle('filled', i < game.found.length);
    return mark;
  }));
  el('hint').disabled = Boolean(game.hinted);
  feedback.dataset.kind = ui.kind;
  feedback.textContent = ui.message || '点选画板上的线索';
  canvas.setAttribute('aria-label', `${stage.prompt} ${stage.instruction} 用方向键选线索，再按回车确认。`);

  if (isOverlay) {
    const paused = game.phase === 'paused';
    const won = game.phase === 'victory';
    const final = won && game.level === LEVELS.length - 1;
    el('outcome-mark').textContent = paused ? '停' : won ? '解' : '再';
    el('outcome-title').textContent = paused ? '游戏暂停' : final ? '十关的最后一关，解开了' : won ? '谜题解开了' : '机会用完了';
    el('outcome-copy').textContent = paused ? '回来继续找线索。' : won ? stage.reveal : '重玩本关，再看看题目给的线索。';
    el('outcome-score').textContent = `累计得分 ${game.score}`;
    mainButton.querySelector('span').textContent = paused ? '继续解谜' : final ? '返回选关' : won ? '下一关' : '再试一次';
    mainButton.dataset.action = paused ? 'resume' : final ? 'title' : won ? 'next_level' : 'restart';
    el('retry').hidden = !paused;
    el('home').hidden = final;
    if (moveFocus) mainButton.focus({ preventScroll: true });
  } else if (moveFocus) {
    canvas.focus({ preventScroll: true });
  }
}

for (const [index, stage] of LEVELS.entries()) {
  stageSelect.add(new Option(`${String(index + 1).padStart(2, '0')}  ${stage.title}`, index));
}
function selectPreferences() {
  game.select(Number(stageSelect.value), modeSelect.value);
  renderHUD();
}
stageSelect.addEventListener('change', selectPreferences);
modeSelect.addEventListener('change', selectPreferences);

const buttons = { start: 'start', pause: 'pause', hint: 'hint', retry: 'restart', home: 'title' };
for (const [id, type] of Object.entries(buttons)) {
  el(id).addEventListener('click', () => {
    audio.unlock();
    sendAction(type);
  });
}
mainButton.addEventListener('click', () => {
  audio.unlock();
  sendAction(mainButton.dataset.action);
});
el('sound').addEventListener('click', (event) => {
  const muted = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.textContent = muted ? '开声音' : '静音';
});

canvas.addEventListener('click', (event) => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  const rect = canvas.getBoundingClientRect();
  ui.focus = null;
  canvas.focus({ preventScroll: true });
  sendAction({
    type: 'tap',
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height,
  });
});

canvas.addEventListener('keydown', (event) => {
  if (game.phase !== 'playing') return;
  const items = game.stage.items.filter((item) => !game.found.includes(item.id));
  const index = items.findIndex((item) => item.id === ui.focus);
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (step) {
    event.preventDefault();
    const item = items[index < 0 ? (step > 0 ? 0 : items.length - 1) : (index + step + items.length) % items.length];
    if (!item) return;
    ui.focus = item.id;
    feedback.textContent = `已选中 ${item.label || item.glyph}，按回车确认。`;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (!ui.focus && items.length) {
      ui.focus = items[0].id;
      feedback.textContent = `已选中 ${items[0].label || items[0].glyph}，按回车确认。`;
    } else if (sendAction({ type: 'tap', id: ui.focus })) {
      ui.focus = null;
    }
  }
});
canvas.addEventListener('blur', () => { ui.focus = null; });

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !el('overlay').hidden) {
    const buttons = [...el('overlay').querySelectorAll('button:not([hidden])')];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
window.addEventListener('blur', () => sendAction('pause'));

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
renderHUD();
renderer.draw(game, ui, 0);
let lastFrame = null;
function frame(now) {
  const dt = lastFrame === null ? 0 : Math.min((now - lastFrame) / 1000, RULES.maxDelta);
  lastFrame = now;
  if (dt > 0 && !document.hidden) game.step(dt);
  if (ui.miss && renderer.time > ui.missUntil) ui.miss = null;
  renderer.draw(game, ui, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('hanzi-brain-spot');
