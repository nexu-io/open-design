import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ART, LEVELS, MODES, RULES } from './config.js';
import { AcademyAudio } from './audio.js';
import { Game } from './game.js';
import { geometry, Renderer } from './renderer.js';

const STORAGE_SLOT = 'super-idiom-champion/v2';
const byId = id => document.getElementById(id);
const stage = byId('stage');
const title = byId('title-screen');
const play = byId('play-screen');
const overlay = byId('overlay');
const levelSelect = byId('level');
const modeSelect = byId('mode');
const boardControls = byId('board-controls');
const trayControls = byId('tray-controls');
const feedback = byId('feedback');
const budget = byId('budget');
const primary = byId('overlay-primary');
const secondary = byId('overlay-secondary');
const number = value => value.toLocaleString('zh-CN');
const game = new Game();

window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: dispatch,
  runSelfTests,
});

function loadProfile() {
  let saved;
  try { saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); } catch { /* Storage is optional in embedded previews. */ }
  const earned = Array.isArray(saved?.earned) ? saved.earned.filter(id => Number.isInteger(id) && LEVELS[id]) : [];
  return {
    earned: new Set(earned),
    best: Number.isFinite(saved?.best) ? Math.max(0, saved.best) : 0,
    sound: saved?.sound !== false,
  };
}

function saveProfile() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ ...profile, earned: [...profile.earned] }));
  } catch { /* The current session remains playable when storage is unavailable. */ }
}

const profile = loadProfile();
const audio = new AcademyAudio(profile.sound);
const renderer = new Renderer(byId('canvas'));
let layout;
let shownBoard;
let collection = false;
let dialogType = '';
let messageUntil = 0;
let previousFrame;
let previousBudget;
let cellButtons = [];
let trayButtons = [];

stage.style.setProperty('--gold', ART.gold);
stage.style.setProperty('--ink', ART.ink);
LEVELS.forEach((level, index) => {
  levelSelect.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, String(index + 1)));
});
byId('sound').setAttribute('aria-pressed', String(profile.sound));

function makeHit(container, box, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hit';
  button.addEventListener('click', () => dispatch(action));
  container.append(button);
  moveHit(button, box);
  return button;
}

function moveHit(button, box) {
  Object.assign(button.style, {
    left: `${box.x / layout.width * 100}%`,
    top: `${box.y / layout.height * 100}%`,
    width: `${box.size / layout.width * 100}%`,
    height: `${box.size / layout.height * 100}%`,
  });
}

function rebuildControls() {
  boardControls.replaceChildren();
  trayControls.replaceChildren();
  cellButtons = layout.cells.filter(box => box.item.blank).map(box => ({
    cell: box.item, button: makeHit(boardControls, box, { type: 'select_cell', id: box.item.id }),
  }));
  trayButtons = layout.tiles.map(box => ({
    tile: box.item, button: makeHit(trayControls, box, { type: 'place', id: box.item.id }),
  }));
  shownBoard = game.board;
}

function resize() {
  renderer.resize();
  if (!renderer.height) return;
  layout = geometry(game.board, renderer.height);
  if (shownBoard !== game.board) rebuildControls();
  else {
    const blanks = layout.cells.filter(box => box.item.blank);
    cellButtons.forEach(({ button }, index) => moveHit(button, blanks[index]));
    trayButtons.forEach(({ button }, index) => moveHit(button, layout.tiles[index]));
  }
  renderBudget();
}

function renderBudget() {
  const timed = MODES[game.mode].timed;
  const seconds = Math.ceil(game.remaining);
  const label = timed ? '殿试剩余' : '剩余容错';
  const value = timed ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} · ${game.mistakes}` : String(game.mistakes);
  if (previousBudget === value && byId('budget-label').textContent === label) return;
  previousBudget = value;
  byId('budget-label').textContent = label;
  budget.textContent = value;
  budget.classList.toggle('urgent', game.mistakes === 1 || (timed && seconds <= 12));
  budget.setAttribute('aria-label', timed ? `剩余 ${seconds} 秒，可错 ${game.mistakes} 次` : `可错 ${game.mistakes} 次`);
}

function sync() {
  const inTitle = game.phase === 'title';
  title.hidden = !inTitle;
  play.hidden = inTitle;
  const highest = Math.max(-1, ...profile.earned);
  byId('rank').textContent = highest < 0 ? '未入科' : `已获称号 · ${LEVELS[highest].rank}`;
  byId('record').textContent = `最高分 ${number(profile.best)}`;
  byId('treasure-count').textContent = `${profile.earned.size} / ${LEVELS.length}`;

  byId('score').textContent = number(game.score);
  byId('streak').textContent = number(game.streak);
  byId('chapter-index').textContent = `第 ${String(game.index + 1).padStart(2, '0')} 卷 · ${MODES[game.mode].label}`;
  byId('chapter-name').textContent = game.level.name;
  byId('word-progress').textContent = `成语 ${game.completedWords} / ${game.board.words.length}`;
  const clue = game.board.words[game.clueIndex];
  byId('direction').textContent = clue.axis === 'H' ? '横向释义' : '纵向释义';
  byId('clue').textContent = clue.clue;
  const hint = byId('hint');
  hint.textContent = `提示 × ${game.hints}`;
  hint.disabled = !game.hints;
  cellButtons.forEach(({ cell, button }) => {
    button.disabled = cell.solved;
    button.setAttribute('aria-pressed', String(cell === game.selected && !cell.solved));
    button.setAttribute('aria-label', `第 ${cell.y + 1} 行，第 ${cell.x + 1} 列${cell.solved ? `，已填 ${cell.char}` : '，空格'}`);
  });
  trayButtons.forEach(({ tile, button }) => {
    button.disabled = tile.used;
    button.setAttribute('aria-label', tile.char);
  });
  renderBudget();
  showOverlay();
}

function showOverlay() {
  const nextType = collection ? 'collection' : ['paused', 'victory', 'gameover'].includes(game.phase) ? game.phase : '';
  overlay.hidden = !nextType;
  title.inert = Boolean(nextType) || title.hidden;
  play.inert = Boolean(nextType) || play.hidden;
  if (nextType === dialogType) return;
  const previous = dialogType;
  dialogType = nextType;
  if (!nextType) {
    if (previous === 'collection') byId('open-collection').focus({ preventScroll: true });
    else if (previous === 'paused' && game.phase === 'playing') byId('pause').focus({ preventScroll: true });
    return;
  }
  const final = game.index === LEVELS.length - 1;
  const won = game.phase === 'victory';
  const options = {
    collection: ['藏', '翰林书院', '珍宝阁', '每通过一卷，即可收藏对应珍宝。', '返回书院', 'close_collection'],
    paused: ['歇', '科举卷', '稍作歇息', '字阵已保留，随时可以继续。', '继续答题', 'resume'],
    victory: [
      '榜', final ? '殿试揭榜' : '本卷通过', `晋封${game.level.rank}`,
      `获得 ${game.level.treasure} · 得分 ${number(game.score)} · 最长 ${game.bestStreak} 连对`,
      final ? '返回书院' : '挑战下一卷', final ? 'title' : 'next_level',
    ],
    gameover: [
      '再', '科举卷', '本卷未过',
      game.endedBy === 'time' ? '殿试时限已到。' : '本卷的容错次数用完了。',
      '重试本卷', 'restart',
    ],
  }[nextType];
  const [seal, kicker, heading, body, label, action] = options;
  byId('dialog-seal').textContent = seal;
  byId('overlay-kicker').textContent = kicker;
  byId('overlay-title').textContent = heading;
  byId('overlay-body').textContent = body;
  primary.textContent = label;
  primary.dataset.action = action;
  secondary.hidden = collection;
  secondary.textContent = won && final ? '再试本卷' : '返回书院';
  secondary.dataset.action = won && final ? 'restart' : 'title';
  const list = byId('treasure-list');
  list.hidden = !collection;
  if (collection) {
    list.replaceChildren(...LEVELS.map((level, index) => {
      const row = document.createElement('li');
      const earned = profile.earned.has(index);
      row.dataset.earned = String(earned);
      const name = document.createElement('span');
      name.textContent = level.treasure;
      const state = document.createElement('span');
      state.textContent = earned ? '已入藏' : '待通关';
      row.append(name, state);
      return row;
    }));
  }
  primary.focus({ preventScroll: true });
}

function announce(message = '选空格，再点候选字', tone = '') {
  feedback.textContent = message;
  feedback.dataset.tone = tone;
  messageUntil = tone ? renderer.time + 1.7 : 0;
}

function playEffects() {
  const events = game.effects.splice(0);
  if (!events.length) return;
  renderer.effects(events, layout);
  for (const event of events) {
    audio.play(event.type, event.streak, event.solved);
    if (event.type === 'wrong') announce('这个字不合适，再想一想', 'wrong');
    if (event.type === 'correct') announce(event.solved ? '成语补全' : `填对了 · ${game.streak} 连对`, 'good');
    if (event.type === 'hint') announce('已为你填入一字', 'good');
    if (event.type === 'victory') {
      profile.earned.add(game.index);
      profile.best = Math.max(profile.best, game.score);
      saveProfile();
    }
  }
}

function dispatch(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  const oldBoard = game.board;
  const oldPhase = game.phase;
  const oldFocus = document.activeElement;
  if (!game.action(action)) return false;
  if (game.board !== oldBoard) {
    collection = false;
    renderer.reset();
    resize();
    announce();
  }
  if (action.type !== 'pause' && action.type !== 'title') audio.unlock();
  if (game.phase === 'playing' && (game.board !== oldBoard || oldPhase === 'paused')) {
    audio.play(oldPhase === 'paused' ? 'resume' : 'start');
  }
  if (action.type === 'select_cell') audio.play('select');
  if (game.phase === 'title') {
    levelSelect.value = String(game.index + 1);
    modeSelect.value = game.mode;
  }
  playEffects();
  sync();
  if (game.phase === 'playing' && game.board !== oldBoard) {
    trayButtons[0]?.button.focus({ preventScroll: true });
  } else if (game.phase === 'playing' && oldFocus?.disabled) {
    const next = oldFocus.parentElement === boardControls ? cellButtons.find(item => item.cell === game.selected)
      : trayButtons.find(item => !item.tile.used);
    next?.button.focus({ preventScroll: true });
  } else if (game.phase === 'title') {
    byId('play').focus({ preventScroll: true });
  }
  return true;
}

function runSelfTests() {
  const checks = {};
  const check = (name, verify, detail) => {
    try {
      checks[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: String(error.message) };
    }
  };
  const solve = match => {
    while (match.phase === 'playing') {
      if (!match.action({ type: 'place', char: match.selected.char })) return false;
    }
    return match.phase === 'victory';
  };

  check('crosswords', () => LEVELS.every((level, index) => {
    const board = new Game();
    board.action({ type: 'start', level: index + 1 });
    return board.board.blanks.length === level.blanks && board.board.words.every(word => word.cells.some(cell => cell.blank))
      && board.board.cells.filter(cell => cell.words.length === 2).length >= level.words.length - 1
      && solve(board) && board.completedWords === level.words.length;
  }), 'Every stage has the intended blank count, real crossings, and a playable solution.');

  check('state_contract', () => {
    const match = new Game();
    const state = match.getState();
    match.action('start');
    return state.phase === 'ready' && state.result === null && state.selfId === 'player-1'
      && state.players[state.selfId].connected && match.getState().phase === 'playing';
  }, 'The ready state exposes the connected single player and start opens play.');

  check('live_ticks', () => {
    const match = new Game();
    match.step(0.016);
    match.action('start');
    match.step(0.016);
    match.action('pause');
    match.step(0.016);
    const paused = match.getStats();
    match.action('resume');
    match.step(0.016);
    return paused.tick === 1 && match.getStats().tick === 2 && match.getStats().tick === 2;
  }, 'Ready and paused states do not advance the tick. Reads leave it unchanged.');

  check('selection_and_hint', () => {
    const match = new Game();
    match.action('start');
    const cell = match.board.blanks.at(-1);
    return match.action({ type: 'select_cell', id: cell.id }) && match.selected === cell && match.action('hint')
      && cell.solved && match.hints === 1 && match.streak === 0 && match.score === 0;
  }, 'A hint answers the selected cell, spends one hint, and grants no streak points.');

  check('streak_and_promotion', () => {
    const match = new Game();
    match.action('start');
    return solve(match) && match.getState().result === 'win' && match.bestStreak === match.level.blanks
      && match.score > 400 && match.action('next_level') && match.getStats().level === 2 && match.score === 0;
  }, 'Consecutive answers award a streak and victory advances to the next puzzle.');

  check('mistakes_and_restart', () => {
    const match = new Game();
    match.action({ type: 'start', mode: 'trial' });
    match.action({ type: 'place', char: '明' });
    match.action({ type: 'place', char: '明' });
    match.action({ type: 'place', char: '明' });
    return match.getState().result === 'loss' && match.action('restart') && match.mistakes === 3 && match.filled === 0;
  }, 'Three trial mistakes end the round and restarting restores its budget.');

  check('timed_trial', () => {
    const match = new Game();
    match.action({ type: 'start', mode: 'trial' });
    match.remaining = 0.03;
    match.action('pause');
    match.step(0.05);
    if (match.remaining !== 0.03) return false;
    match.action('resume');
    match.step(0.05);
    return match.getState().result === 'loss' && match.endedBy === 'time';
  }, 'An expired trial is a loss and pausing preserves the remaining time.');

  return checks;
}

byId('play').addEventListener('click', () => dispatch({ type: 'start', level: Number(levelSelect.value), mode: modeSelect.value }));
byId('pause').addEventListener('click', () => dispatch('pause'));
byId('hint').addEventListener('click', () => dispatch('hint'));
byId('sound').addEventListener('click', event => {
  profile.sound = !profile.sound;
  audio.setEnabled(profile.sound);
  event.currentTarget.setAttribute('aria-pressed', String(profile.sound));
  if (profile.sound) audio.play('select');
  saveProfile();
});
byId('open-collection').addEventListener('click', () => { collection = true; showOverlay(); });
[primary, secondary].forEach(button => button.addEventListener('click', () => {
  if (button.dataset.action === 'close_collection') {
    collection = false;
    showOverlay();
  } else dispatch(button.dataset.action);
}));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (collection) primary.click();
    else if (game.phase === 'playing') dispatch('pause');
    else if (game.phase === 'paused') dispatch('resume');
  }
  if (event.key === 'Tab' && dialogType) {
    const first = primary;
    const last = secondary.hidden ? primary : secondary;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});
new ResizeObserver(resize).observe(stage);
resize();
announce();
sync();

function frame(now) {
  const dt = previousFrame === undefined ? 0 : Math.min(RULES.frameLimit, Math.max(0, (now - previousFrame) / 1000));
  previousFrame = now;
  const revision = game.revision;
  game.step(dt);
  if (game.revision !== revision) {
    playEffects();
    sync();
  } else if (game.phase === 'playing' && MODES[game.mode].timed) {
    renderBudget();
  }
  if (messageUntil && renderer.time >= messageUntil) announce();
  if (layout) renderer.render(game, layout, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('super-idiom-champion');
