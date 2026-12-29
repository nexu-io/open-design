import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BLOOMS, LEVELS, RULES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, drawBloom } from './renderer.js';
import { createAudio } from './audio.js';

const get = (id) => document.getElementById(id);
const stage = get('stage');
const board = get('board');
const tray = get('tray');
const plots = get('plots');
const picker = get('level-picker');
const announcement = get('announcement');

function readSave() {
  try {
    return JSON.parse(sdkStorage.getItem(RULES.storageSlot)) || {};
  } catch {
    return {};
  }
}

const saved = readSave();
const game = createGame(saved.garden);
const audio = createAudio();
const renderer = createRenderer(get('scene'), get('effects'));
let muted = saved.muted === true;
let gardenOpen = false;
let selectedPlot = null;
let freshBloom = false;
let previousScreen = '';
let resultPrimary = 'resume';
let resultSecondary = 'title';

game.action({ type: 'choose_level', level: saved.level });
audio.setMuted(muted);

function save() {
  try {
    const { level, garden } = game.view();
    sdkStorage.setItem(RULES.storageSlot, JSON.stringify({ level, garden, muted }));
  } catch {
    // A blocked or full storage area does not interrupt the puzzle.
  }
}

function button(className, text) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = text;
  return element;
}

const formatStage = (index) => String(index + 1).padStart(2, '0');
for (const [index, level] of LEVELS.entries()) {
  const option = new Option(formatStage(index) + ' · ' + level.name + ' — ' + BLOOMS[index][0], index);
  picker.add(option);
}

function renderTitle(state, stats) {
  const { level } = state;
  const [name, english] = BLOOMS[level];
  picker.value = level;
  get('stage-number').textContent = formatStage(level);
  get('stage-name').textContent = LEVELS[level].name;
  get('specimen-name').textContent = name;
  get('specimen-english').textContent = english;
  get('collection-count').textContent = stats.blossoms + '/' + BLOOMS.length;
  for (const control of document.querySelectorAll('.mute')) {
    control.innerHTML = '<i class="sound-glyph" aria-hidden="true"></i>';
    control.append(muted ? '声音关' : '声音开');
    control.setAttribute('aria-pressed', String(muted));
    control.setAttribute('aria-label', '静音');
  }
}

function renderGame(state, stats) {
  const { board: puzzle, active, level } = state;
  get('chapter').textContent = '第 ' + formatStage(level) + ' 庭 · ' + BLOOMS[level][0];
  get('level-title').textContent = LEVELS[level].name;
  get('sunlight').textContent = stats.sunlight;
  get('water').textContent = stats.water;
  const total = LEVELS[level].blanks;
  get('progress').textContent = '已填 ' + (total - stats.remaining) + ' / ' + total;
  board.style.setProperty('--cols', puzzle.columns);
  const boardFocus = board.contains(document.activeElement);
  const trayFocus = tray.contains(document.activeElement);
  const trayIndex = Number(document.activeElement?.dataset.index ?? 0);
  const squares = puzzle.cells.map((cell) => {
    const square = cell.filled ? document.createElement('span') : button('cell blank', '');
    if (cell.filled) {
      square.className = cell.given ? 'cell' : 'cell filled';
      square.textContent = cell.char;
    } else {
      square.setAttribute('aria-label', '第 ' + (cell.row + 1) + ' 行，第 ' + (cell.col + 1) + ' 格');
      square.setAttribute('aria-pressed', String(active === cell.id));
    }
    square.dataset.id = cell.id;
    square.style.gridRow = cell.row + 1;
    square.style.gridColumn = cell.col + 1;
    return square;
  });
  board.replaceChildren(...squares);

  const clue = get('clue');
  const activeCell = puzzle.cells.find((cell) => cell.id === active);
  clue.replaceChildren(...(activeCell?.words ?? []).map((wordIndex) => {
    const word = puzzle.words[wordIndex];
    const row = document.createElement('p');
    const label = document.createElement('b');
    label.textContent = word.vertical ? '竖向' : '横向';
    row.append(label, word.clue);
    return row;
  }));

  tray.replaceChildren(...game.getOptions().map((char, index) => {
    const tile = button('tile', char);
    tile.dataset.char = char;
    tile.dataset.index = index;
    tile.setAttribute('aria-keyshortcuts', String(index + 1));
    return tile;
  }));
  const chances = get('chance-list');
  chances.setAttribute('aria-label', '剩余 ' + state.chances + ' 次容错');
  chances.setAttribute('role', 'img');
  chances.replaceChildren(...Array.from({ length: RULES.chances }, (_, index) => {
    const petal = document.createElement('i');
    if (index >= state.chances) petal.className = 'spent';
    petal.setAttribute('aria-hidden', 'true');
    return petal;
  }));
  get('score').textContent = '雅分 ' + stats.score + (stats.combo > 1 ? ' · 连对 ' + stats.combo : '');
  const hint = get('hint');
  hint.disabled = !state.hints;
  hint.lastElementChild.textContent = state.hints ? '提示 ' + state.hints : '提示已用';
  if (state.phase === 'playing' && previousScreen === 'game') {
    if (boardFocus) board.querySelector('button[aria-pressed="true"]')?.focus({ preventScroll: true });
    if (trayFocus) tray.children[Math.min(trayIndex, tray.children.length - 1)]?.focus({ preventScroll: true });
  }
}

function renderGarden(state, stats) {
  get('garden-total').textContent = '已开 ' + stats.blossoms + ' / ' + BLOOMS.length
    + ' 朵 · 日光 ' + stats.sunlight + ' · 露水 ' + stats.water;
  const focused = document.activeElement?.dataset.plot;
  plots.replaceChildren(...state.garden.plots.map((bloom, index) => {
    const plot = button(bloom === null ? 'plot empty' : 'plot', '');
    plot.dataset.plot = index;
    plot.disabled = bloom === null && selectedPlot === null;
    plot.setAttribute('aria-pressed', String(selectedPlot === index));
    const picture = document.createElement('canvas');
    picture.width = 98;
    picture.height = 86;
    picture.setAttribute('aria-hidden', 'true');
    const ctx = picture.getContext('2d');
    ctx.scale(2, 2);
    ctx.ellipse(24, 34, 20, 5, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#c4b47c50';
    ctx.fill();
    if (bloom !== null) drawBloom(ctx, 24, BLOOMS[bloom][4] === 'cup' ? 31 : 22, 16, bloom);
    const caption = document.createElement('span');
    const name = document.createElement('b');
    const detail = document.createElement('small');
    name.textContent = bloom === null ? '空花圃' : BLOOMS[bloom][0];
    detail.textContent = bloom === null ? formatStage(index) : BLOOMS[bloom][1];
    detail.lang = 'en';
    caption.append(name, detail);
    plot.append(picture, caption);
    return plot;
  }));
  get('garden-note').textContent = selectedPlot !== null ? '选择一处花圃，将花移过去。'
    : stats.blossoms ? '点选一朵花，可以移动或交换它的位置。' : '完成任一关卡，就能在这里种下第一朵花。';
  if (focused !== undefined) plots.children[Number(focused)]?.focus({ preventScroll: true });
}

function renderResult(state, stats) {
  const { phase, level } = state;
  const [flower] = BLOOMS[level];
  const won = phase === 'victory';
  const lost = phase === 'gameover';
  const final = won && level === LEVELS.length - 1;
  get('result-seal').textContent = won ? '花' : lost ? '落' : '歇';
  get('result-kicker').textContent = won ? 'IN BLOOM' : lost ? 'TRY AGAIN' : 'INTERLUDE';
  get('result-title').textContent = won ? flower + '开了' : lost ? '花瓣落尽' : '小憩片刻';
  get('result-note').textContent = won
    ? (freshBloom ? '这朵新花已种进你的花庭。' : '花庭又得了一份日光和露水。')
    : lost ? '同一庭可以再试，也可以返回换一庭。' : '字盘还在这里，随时可以回来。';
  get('result-score').hidden = !won;
  get('result-score').textContent = '雅分 ' + stats.score + ' · 日光 +' + RULES.sunlight + ' · 露水 +' + RULES.water;
  resultPrimary = won ? (final ? 'garden' : 'next_level') : lost ? 'restart' : 'resume';
  resultSecondary = won && !final ? 'garden' : 'title';
  get('result-primary').textContent = won ? (final ? '去我的花庭' : '前往下一庭') : lost ? '再试一次' : '继续解谜';
  get('result-secondary').textContent = resultSecondary === 'garden' ? '看看我的花庭' : '返回首页';
}

function updateUI() {
  const state = game.view();
  const stats = game.getStats();
  const screen = gardenOpen ? 'garden' : state.phase;
  const gameVisible = screen === 'playing';
  const resultVisible = ['victory', 'gameover', 'paused'].includes(screen);
  const visible = screen === 'title' ? 'title' : screen === 'garden' ? 'garden' : gameVisible ? 'game' : 'result';
  stage.dataset.view = screen === 'gameover' ? 'loss' : gameVisible ? 'game' : screen;
  for (const name of ['title', 'game', 'garden', 'result']) get(name + '-view').hidden = name !== visible;
  if (visible === 'title') renderTitle(state, stats);
  if (gameVisible) renderGame(state, stats);
  if (visible === 'garden') renderGarden(state, stats);
  if (resultVisible) renderResult(state, stats);
  if (visible !== previousScreen) {
    const target = visible === 'title' && previousScreen ? 'start'
      : visible === 'game' ? 'level-title'
      : visible === 'garden' ? 'garden-title'
      : visible === 'result' ? 'result-title' : null;
    if (target) get(target).focus({ preventScroll: true });
  }
  previousScreen = visible;
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const oldScreen = stage.dataset.view;
  if (!game.action(action)) return false;
  const phase = game.view().phase;
  if (phase !== 'title' || type === 'title') {
    gardenOpen = false;
    selectedPlot = null;
  }
  for (const event of game.takeEvents()) {
    audio.play(event.type, event.combo);
    if (event.type === 'correct' || event.type === 'miss') {
      const cell = board.querySelector('[data-id="' + event.id + '"]');
      if (cell && oldScreen === 'game') {
        const rect = cell.getBoundingClientRect();
        const bounds = stage.getBoundingClientRect();
        const label = event.type === 'miss' ? '再想想'
          : '+' + event.points + (event.combo > 1 ? ' · 连对 ' + event.combo : '');
        renderer.burst(rect.left - bounds.left + rect.width / 2,
          rect.top - bounds.top + rect.height / 2, event.type, label);
      }
      announcement.textContent = event.type === 'correct'
        ? '填字正确，获得 ' + event.points + ' 分。'
        : event.char + '不合此格，剩余 ' + game.getStats().chances + ' 次容错。';
    }
    if (event.type === 'bloom') {
      freshBloom = event.fresh;
      renderer.burst(stage.clientWidth * .5, stage.clientHeight * .38, 'bloom');
      save();
    }
    if (event.type === 'move' || event.type === 'start') save();
  }
  if (type === 'choose_level') save();
  updateUI();
  return true;
}

function openGarden() {
  if (game.view().phase !== 'title') dispatch('title');
  gardenOpen = true;
  selectedPlot = null;
  updateUI();
}

function resultAction(action) {
  if (action === 'garden') openGarden();
  else dispatch(action);
}

stage.addEventListener('pointerdown', () => audio.unlock(), { passive: true });
picker.addEventListener('change', () => dispatch({ type: 'choose_level', level: Number(picker.value) }));
get('start').addEventListener('click', () => {
  audio.unlock();
  dispatch('start');
});
get('garden-open').addEventListener('click', openGarden);
get('garden-close').addEventListener('click', () => dispatch('title'));
get('pause').addEventListener('click', () => dispatch('pause'));
get('hint').addEventListener('click', () => dispatch('hint'));
get('result-primary').addEventListener('click', () => resultAction(resultPrimary));
get('result-secondary').addEventListener('click', () => resultAction(resultSecondary));

for (const control of document.querySelectorAll('.mute')) {
  control.addEventListener('click', () => {
    muted = !muted;
    audio.setMuted(muted);
    audio.unlock();
    save();
    renderTitle(game.view(), game.getStats());
  });
}

board.addEventListener('click', (event) => {
  const square = event.target.closest('button[data-id]');
  if (square) dispatch({ type: 'select', id: square.dataset.id });
});
tray.addEventListener('click', (event) => {
  const tile = event.target.closest('button[data-char]');
  if (tile) dispatch({ type: 'place', char: tile.dataset.char });
});
plots.addEventListener('click', (event) => {
  const plot = event.target.closest('button[data-plot]');
  if (!plot) return;
  const to = Number(plot.dataset.plot);
  if (selectedPlot === null) {
    selectedPlot = to;
    updateUI();
  } else {
    const from = selectedPlot;
    selectedPlot = null;
    if (from === to) updateUI();
    else dispatch({ type: 'move_bloom', from, to });
  }
});

document.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || event.target === picker) return;
  const { phase, active, board: puzzle } = game.view();
  const key = event.key;
  let handled = false;
  if (key === 'Escape') {
    if (gardenOpen) handled = dispatch('title');
    else if (phase === 'playing') handled = dispatch('pause');
    else if (phase === 'paused') handled = dispatch('resume');
  } else if (phase === 'playing' && /^[1-9]$/.test(key)) {
    const char = game.getOptions()[Number(key) - 1];
    if (char) handled = dispatch({ type: 'place', char });
  } else if (phase === 'playing' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) {
    const cell = puzzle.cells.find((item) => item.id === active);
    const vertical = key === 'ArrowUp' || key === 'ArrowDown';
    const axis = vertical ? 'row' : 'col';
    const cross = vertical ? 'col' : 'row';
    const direction = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1;
    const distance = (item) => (item[axis] - cell[axis]) * direction;
    const next = puzzle.cells.filter((item) => !item.filled && distance(item) > 0)
      .sort((a, b) => Math.abs(a[cross] - cell[cross]) - Math.abs(b[cross] - cell[cross])
        || distance(a) - distance(b))[0];
    if (next) {
      handled = dispatch({ type: 'select', id: next.id });
      board.querySelector('button[aria-pressed="true"]')?.focus({ preventScroll: true });
    }
  }
  if (handled) {
    audio.unlock();
    event.preventDefault();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.view().phase === 'playing') dispatch('pause');
});

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction: dispatch,
  runSelfTests,
};

updateUI();
let previousTime;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(Math.max(0, (now - previousTime) / 1000), .05);
  previousTime = now;
  const state = game.view();
  game.step(dt);
  renderer.frame(dt, stage.dataset.view, state.level, state.garden);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('idiom-blossom-garden');
