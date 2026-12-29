import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { boardLayout, handLayout, LEVELS, RULES, VIEW } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const $ = id => document.getElementById(id);
const titleScreen = $('title-screen');
const gameScreen = $('game-screen');
const resultScreen = $('result-screen');
const caseSelect = $('case-select');
const modeSelect = $('mode-select');
const boardInput = $('board-input');
const handInput = $('hand-input');
const continueButton = $('continue');
const canvas = $('court');
const STORAGE_SLOT = 'judge-idiom-court.progress.v2';
const audio = createAudio();
let muted = false;
let record = readRecord();
let latestPhase = null;
let rulingAction = 'resume';
let resultDelay = 0;
let victoryTime = 0;
const rulesPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const game = createGame(effect => {
  renderer.event(effect);
  audio.play(effect);
  if (effect.type === 'open') buildBoard();
  if (effect.type === 'win') {
    record[game.state.index] = Math.max(record[game.state.index] || 0, game.state.score - game.state.baseScore);
    writeRecord();
  }
});
const renderer = createRenderer(canvas, game);
const { state } = game;

function readRecord() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return Array.from({ length: LEVELS.length }, (_, i) => Math.max(0, Number(saved?.[i]) || 0));
  } catch {
    return LEVELS.map(() => 0);
  }
}

function writeRecord() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(record)); }
  catch { /* Play remains available if storage is disabled. */ }
}

const number = n => String(n).padStart(2, '0');

function setText(id, value) {
  const element = $(id);
  if (element.textContent !== value) element.textContent = value;
}

function makeTile(rect) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tile-control';
  Object.assign(button.style, {
    left: `${100 * rect.x / VIEW.width}%`, top: `${100 * rect.y / VIEW.height}%`,
    width: `${100 * rect.w / VIEW.width}%`, height: `${100 * rect.h / VIEW.height}%`,
  });
  return button;
}

const tileButtons = Array.from({ length: RULES.handSize }, (_, index) => {
  const button = makeTile(handLayout(index));
  button.addEventListener('click', () => input({ type: 'tile', index }));
  handInput.append(button);
  return button;
});

function buildBoard() {
  boardInput.replaceChildren(...boardLayout(game.stage()).filter(cell => cell.blank).map(cell => {
    const button = makeTile(cell);
    button.dataset.cell = cell.id;
    button.setAttribute('aria-label', `第 ${cell.row + 1} 行，第 ${cell.col + 1} 列的空格`);
    button.addEventListener('click', () => input({ type: 'select_cell', id: cell.id }));
    return button;
  }));
}

function syncBoard(stage) {
  for (const button of boardInput.children) {
    const id = button.dataset.cell;
    button.disabled = state.filled.has(id);
    button.setAttribute('aria-pressed', String(state.active === id));
  }
  tileButtons.forEach((button, index) => {
    const glyph = state.hand[index];
    button.disabled = !glyph;
    button.setAttribute('aria-label', glyph ? `字牌 ${glyph}，按键 ${index + 1}` : '空字牌位');
  });
  setText('case-index', `第 ${number(state.index + 1)} 卷 / ${LEVELS.length}`);
  setText('rank', stage.rank);
  setText('score', String(state.score));
  const lives = RULES.lives[state.mode];
  setText('lives', '◆'.repeat(state.lives) + '◇'.repeat(lives - state.lives));
  $('lives').setAttribute('aria-label', `还可错 ${state.lives} 次`);
  setText('case-title', stage.title);
  const questioned = state.solved.size >= stage.words.length - 1;
  if (questioned) {
    setText('beat', `问供 · ${stage.witness}`);
    setText('story', stage.confession);
  } else if (state.solved.size) {
    setText('beat', '取证 · 新线索');
    setText('story', stage.clue);
  } else {
    setText('beat', `案情 · ${stage.witness}`);
    setText('story', stage.brief);
  }
  setText('word-count', `${state.solved.size} / ${stage.words.length}`);
  setText('blank-count', `余 ${stage.blanks.length - state.filled.size} 字`);
  setText('notice', state.notice);
  $('notice').dataset.error = String(state.notice.startsWith('此字'));
  setText('hint', `师爷提示 · ${state.hints}`);
  $('hint').disabled = !state.hints;
  setText('mute', muted ? '音效 关' : '音效 开');
  $('mute').setAttribute('aria-pressed', String(muted));
}

function showRuling() {
  const stage = game.stage();
  const final = state.index === LEVELS.length - 1;
  const nextRank = final ? '青天府尹' : LEVELS[state.index + 1].rank;
  const promoted = nextRank !== stage.rank;
  let copy;
  if (state.phase === 'victory') {
    copy = ['判', promoted ? `结案 · 晋升${nextRank}` : '结案 · 判词已下', final ? '十卷结清' : stage.title, stage.verdict,
      `本案 +${state.score - state.baseScore} 分 · 连对 ${state.bestCombo} 字`, final ? '返回案卷' : '审理下一案', final ? 'title' : 'next_level'];
  } else if (state.phase === 'gameover') {
    copy = ['审', '退堂 · 容错已用尽', '此案待查', '再核一遍证词，把相交的字放回原位。',
      `已核实 ${state.solved.size} 条成语证词`, '重审此案', 'restart'];
  } else {
    copy = ['歇', '暂歇 · 退堂片刻', '稍后再审', '已录下的证词和本案分数都在。', '', '继续审案', 'resume'];
  }
  const [stamp, label, title, story, score, actionLabel, action] = copy;
  setText('ruling-stamp', stamp);
  setText('ruling-label', label);
  setText('ruling-title', title);
  setText('ruling-story', story);
  setText('ruling-score', score);
  setText('continue', actionLabel);
  $('return').hidden = action === 'title';
  rulingAction = action;
  resultScreen.hidden = false;
  continueButton.focus({ preventScroll: true });
}

function sync() {
  const isTitle = state.phase === 'title';
  titleScreen.hidden = !isTitle;
  gameScreen.hidden = isTitle;
  gameScreen.inert = !isTitle && state.phase !== 'playing';
  if (isTitle) {
    const done = record.filter(Boolean).length;
    setText('record', `已结案 ${done} / ${LEVELS.length} · ${done ? '可重审任一案卷' : '十卷均可选审'}`);
    caseSelect.value = String(state.index);
    modeSelect.value = state.mode;
  } else {
    syncBoard(game.stage());
  }
  if (latestPhase === state.phase) return;
  resultDelay = 0;
  resultScreen.hidden = true;
  if (state.phase === 'victory') {
    resultDelay = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : .56;
    victoryTime = 0;
    if (!resultDelay) showRuling();
  } else if (state.phase === 'paused' || state.phase === 'gameover') {
    showRuling();
  } else if (state.phase === 'title' && latestPhase) {
    $('play').focus({ preventScroll: true });
  } else if (state.phase === 'playing') {
    tileButtons.find(button => !button.disabled)?.focus({ preventScroll: true });
  }
  latestPhase = state.phase;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data !== 'object') return false;
  let changed;
  switch (data.type) {
    case 'start': changed = game.start(data.level === undefined ? state.index : data.level - 1); break;
    case 'restart': changed = game.restart(); break;
    case 'pause': changed = game.pause(); break;
    case 'resume': changed = game.resume(); break;
    case 'next_level': changed = game.next(); break;
    case 'title': changed = game.title(); break;
    case 'select_level': changed = game.selectStage(data.level - 1); break;
    case 'select_mode': changed = game.setMode(data.mode); break;
    case 'select_cell': changed = game.selectCell(data.id); break;
    case 'tile':
    case 'tap': changed = game.fill(data.glyph ?? state.hand?.[data.index]); break;
    case 'hint': changed = game.hint(); break;
    default: return false;
  }
  if (changed) sync();
  return changed;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase: rulesPhase[state.phase],
      result: state.phase === 'victory' ? 'win' : state.phase === 'gameover' ? 'loss' : null,
    };
  },
  getStats() {
    return {
      score: state.score ?? 0, level: state.index + 1, tick: state.tick, lives: state.lives ?? RULES.lives[state.mode],
      hints: state.hints ?? (state.mode === 'story' ? RULES.hints : 0), combo: state.combo ?? 0,
      filled: state.filled?.size ?? 0, solved: state.solved?.size ?? 0, elapsed: state.elapsed ?? 0,
    };
  },
  sendAction, runSelfTests,
};

function input(action) {
  audio.unlock();
  return sendAction(action);
}

LEVELS.forEach((stage, i) => caseSelect.add(new Option(`${number(i + 1)} · ${stage.title}`, i)));
caseSelect.addEventListener('change', () => input({ type: 'select_level', level: Number(caseSelect.value) + 1 }));
modeSelect.addEventListener('change', () => input({ type: 'select_mode', mode: modeSelect.value }));
$('play').addEventListener('click', () => input('start'));
$('hint').addEventListener('click', () => input('hint'));
$('pause').addEventListener('click', () => input('pause'));
$('return').addEventListener('click', () => input('title'));
continueButton.addEventListener('click', () => input(rulingAction));
$('mute').addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  sync();
});
window.addEventListener('keydown', event => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === 'Escape' && (state.phase === 'paused' || state.phase === 'playing')) {
    event.preventDefault();
    input(state.phase === 'paused' ? 'resume' : 'pause');
  } else if (state.phase === 'playing' && /^[1-8]$/.test(event.key)) {
    event.preventDefault();
    input({ type: 'tile', index: Number(event.key) - 1 });
  }
});
document.addEventListener('visibilitychange', () => {
  previous = null;
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});

let previous = null;
function loop(now) {
  const dt = previous === null ? 0 : Math.min((now - previous) / 1000, RULES.maxFrameSeconds);
  previous = now;
  game.update(dt);
  renderer.frame(dt);
  if (resultDelay && state.phase === 'victory') {
    victoryTime += dt;
    if (victoryTime >= resultDelay) {
      resultDelay = 0;
      showRuling();
    }
  }
  requestAnimationFrame(loop);
}
sync();
renderer.frame(0);
requestAnimationFrame(loop);
bootstrapGameSdk('judge-idiom-court');
