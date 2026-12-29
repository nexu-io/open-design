import { bootstrapGameSdk } from './sdk.js';
import { MODES, PALETTE, RULES } from './config.js';
import { createGame, EDITIONS, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const stage = document.querySelector('.stage');
const canvas = byId('desk');
const title = byId('title');
const playUI = byId('play-ui');
const dialog = byId('dialog');
const levelSelect = byId('level');
const modeSelect = byId('mode');
const playButton = byId('play');
const primary = byId('continue');
const retry = byId('retry');
const sound = byId('sound');
const passage = byId('passage');
const announcement = byId('announcement');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const reducedMotion = motionPreference.matches;
const game = createGame();
const audio = createAudio();
const { state } = game;
let cursor = -1;
let hover = -1;
let previousTime = 0;
let revealAt = 0;
let turn = 0;

for (const [name, value] of Object.entries(PALETTE)) stage.style.setProperty(`--${name}`, value);
EDITIONS.forEach((edition, level) => {
  const number = String(level + 1).padStart(2, '0');
  levelSelect.add(new Option(`${number} · ${edition.title}`, level));
});
Object.entries(MODES).forEach(([mode, data]) => modeSelect.add(new Option(data.title, mode)));

const renderer = createRenderer(canvas, reducedMotion);

function announce(message) {
  announcement.textContent = message;
}

function updatePassage() {
  const edition = EDITIONS[state.level];
  passage.textContent = edition.letters.map((letter, index) => state.fixed.has(index) ? letter.correction : letter.printed).join('');
}

function syncUI(focus = true) {
  const phase = state.phase;
  title.hidden = phase !== 'ready';
  playUI.hidden = phase !== 'playing';
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  canvas.setAttribute('aria-hidden', String(phase !== 'playing'));
  levelSelect.value = state.level;
  modeSelect.value = state.mode;
  const isResult = phase === 'win' || phase === 'loss';
  dialog.hidden = !(phase === 'paused' || isResult) || revealAt > 0;
  if (dialog.hidden) {
    if (focus && phase === 'ready') playButton.focus();
    if (focus && phase === 'playing') canvas.focus();
    return;
  }

  const edition = EDITIONS[state.level];
  const finalStage = state.level === EDITIONS.length - 1;
  const won = phase === 'win';
  byId('dialog-label').textContent = phase === 'paused' ? 'ON A BREAK' : won ? 'PROOF APPROVED' : 'NEEDS ANOTHER PASS';
  byId('dialog-title').textContent = phase === 'paused' ? '休息一下' : won ? finalStage ? '终审通过！' : '校对通过！' : state.lossReason === 'time' ? '时间到' : '试错机会用完了';
  byId('dialog-summary').textContent = phase === 'paused' ? `《${edition.title}》已修正 ${state.fixed.size} / ${edition.typos} 处。` :
    `修正 ${state.fixed.size} / ${edition.typos} 处 · 总分 ${state.score}${state.bestCombo > 1 ? ` · ${state.bestCombo} 连击` : ''}`;
  const review = byId('review');
  review.hidden = !won;
  if (won) {
    review.textContent = '本篇订正　' + edition.letters.filter(letter => letter.correction)
      .map(letter => `${letter.printed} → ${letter.correction}`).join('　');
  }

  primary.dataset.action = phase === 'paused' ? 'resume' : won ? finalStage ? 'title' : 'next_level' : 'restart';
  primary.textContent = phase === 'paused' ? '继续校对' : won ? finalStage ? '选择稿件' : '下一篇' : '再试一次';
  retry.hidden = phase === 'loss';
  byId('back').hidden = won && finalStage;
  if (focus) primary.focus();
}

function sendAction(action) {
  const before = state.phase;
  const hadPendingResult = revealAt > 0;
  const event = game.act(action);
  if (!event) return false;
  if (event.type === 'reset') {
    cursor = hover = -1;
    revealAt = 0;
    turn++;
    updatePassage();
  }
  if (before !== state.phase && state.result && !reducedMotion && !document.hidden) {
    revealAt = performance.now() + (event.type === 'hit' ? 440 : 280);
  }
  renderer.effect(event);
  if (event.type === 'hit') {
    updatePassage();
    announce(`${event.letter.printed}改为${event.letter.correction}。加${event.points}分。`);
  } else if (event.type === 'miss') {
    announce(`${event.letter.printed}是正确的字。`);
  }

  if (before !== state.phase || event.type === 'reset') {
    syncUI(before !== state.phase || hadPendingResult);
    renderer.draw(state, 0, cursor, hover);
  }

  const currentTurn = turn;
  const cue = state.result || event.type;
  if (event.type === 'reset' && state.phase === 'playing') {
    audio.unlock().then(() => {
      if (turn === currentTurn && state.phase === 'playing') audio.play(cue);
    });
  } else if (event.type !== 'reset') {
    audio.play(event.type, event.combo);
    if (state.result) {
      setTimeout(() => {
        if (turn === currentTurn && state.result === cue) audio.play(cue);
      }, 130);
    }
  }
  return true;
}

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction,
  runSelfTests,
};

playButton.addEventListener('click', () => sendAction('start'));
levelSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(levelSelect.value) }));
modeSelect.addEventListener('change', () => sendAction({ type: 'select_mode', mode: modeSelect.value }));
byId('pause').addEventListener('click', () => sendAction('pause'));
retry.addEventListener('click', () => sendAction('restart'));
byId('back').addEventListener('click', () => sendAction('title'));
primary.addEventListener('click', () => sendAction(primary.dataset.action));
sound.addEventListener('click', () => {
  const muted = audio.toggle();
  sound.setAttribute('aria-pressed', String(muted));
  sound.textContent = muted ? '开启声音' : '静音';
  if (!muted) audio.unlock();
});

canvas.addEventListener('pointerup', event => {
  if (state.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  cursor = -1;
  sendAction({ type: 'tap', index: renderer.indexAt(event.clientX, event.clientY) });
});
canvas.addEventListener('pointermove', event => {
  if (state.phase !== 'playing' || event.pointerType !== 'mouse') return;
  hover = renderer.indexAt(event.clientX, event.clientY);
});
canvas.addEventListener('pointerleave', () => { hover = -1; });

canvas.addEventListener('keydown', event => {
  if (state.phase !== 'playing') return;
  const last = EDITIONS[state.level].letters.length - 1;
  switch (event.key) {
    case 'ArrowLeft': cursor = Math.max(0, cursor - 1); break;
    case 'ArrowRight': cursor = Math.min(last, cursor + 1); break;
    case 'ArrowUp': cursor = renderer.verticalIndex(Math.max(0, cursor), -1); break;
    case 'ArrowDown': cursor = cursor < 0 ? 0 : renderer.verticalIndex(cursor, 1); break;
    case 'Enter':
    case ' ':
      if (cursor >= 0) sendAction({ type: 'tap', index: cursor });
      event.preventDefault();
      return;
    default: return;
  }
  const letter = EDITIONS[state.level].letters[cursor];
  announce(`第 ${cursor + 1} 字，${state.fixed.has(cursor) ? letter.correction : letter.printed}`);
  event.preventDefault();
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (state.phase === 'playing') sendAction('pause');
  else if (state.phase === 'paused') sendAction('resume');
});
document.addEventListener('visibilitychange', () => {
  previousTime = 0;
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});

function resize() {
  renderer.resize();
  renderer.draw(state, 0, cursor, hover);
}

function frame(time) {
  const dt = previousTime ? Math.max(0, Math.min((time - previousTime) / 1000, RULES.maxFrame)) : 0;
  previousTime = time;
  const event = game.step(dt);
  if (event) {
    audio.play('loss');
    syncUI();
  }
  if (revealAt && time >= revealAt) {
    revealAt = 0;
    syncUI();
  }
  renderer.draw(state, dt, cursor, hover);
  requestAnimationFrame(frame);
}

syncUI(false);
resize();
new ResizeObserver(resize).observe(stage);
requestAnimationFrame(frame);
bootstrapGameSdk('fix-the-typo');
