import { bootstrapGameSdk } from './sdk.js';
import { RULES, VIEW } from './config.js';
import { IdiomGame, LEVELS } from './game.js';
import { Renderer, boardLayout, candidateLayout } from './renderer.js';
import { InkAudio } from './audio.js';

const byId = id => document.getElementById(id);
const stage = byId('stage');
const title = byId('title');
const playfield = byId('playfield');
const result = byId('result');
const selector = byId('level');
const dictionary = byId('dictionary');
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const game = new IdiomGame();
const renderer = new Renderer(byId('canvas'), stage);
const audio = new InkAudio();

let layout;
let tray;
let renderedPhase;
let cellButtons = [];
let candidateButtons = [];
let drawnLevel = -1;

function position(button, point) {
  button.style.left = (point.x - point.w / 2) / VIEW.width * 100 + '%';
  button.style.top = (point.y - point.h / 2) / VIEW.height * 100 + '%';
  button.style.width = point.w / VIEW.width * 100 + '%';
  button.style.height = point.h / VIEW.height * 100 + '%';
}

function hitButton(container, point, action) {
  const button = document.createElement('button');
  button.type = 'button';
  position(button, point);
  button.addEventListener('click', action);
  container.append(button);
  return button;
}

function rebuildCells() {
  const container = byId('cells');
  container.replaceChildren();
  cellButtons = game.blanks.map((cell, index) => {
    const button = hitButton(container, layout.cells[cell.id], () => sendAction({ type: 'focus', id: cell.id }));
    button.setAttribute('aria-label', '空格 ' + (index + 1));
    return button;
  });
  drawnLevel = game.level;
}

function syncStats() {
  byId('score').textContent = game.score.toLocaleString('zh-CN');
  byId('progress').textContent = game.solved.size + '/' + game.blanks.length;
  byId('pace-label').textContent = game.timed ? '剩余秒数' : '连击';
  byId('pace').textContent = game.timed ? String(Math.ceil(game.seconds)) : String(game.combo);
}

function syncButtons() {
  const active = document.activeElement;
  game.blanks.forEach((cell, index) => {
    const button = cellButtons[index];
    button.hidden = game.solved.has(cell.id);
    button.setAttribute('aria-pressed', String(game.focus === cell.id));
  });
  const options = game.candidates;
  candidateButtons.forEach((button, index) => {
    button.dataset.character = options[index];
    button.setAttribute('aria-label', options[index] + '，快捷键 ' + (index + 1));
  });
  if (cellButtons.includes(active) && active.hidden) candidateButtons[0].focus({ preventScroll: true });
}

function syncResult() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const finale = game.level === LEVELS.length - 1;
  byId('result-kicker').textContent = game.stage.name;
  byId('result-title').textContent = paused ? '暂歇片刻' : won ? '接龙完成' : '本卷未完';
  byId('result-summary').textContent = paused ? '棋局已暂停' : won
    ? game.score.toLocaleString('zh-CN') + ' 分 · ' + game.stage.words.length + ' 条成语'
    : game.seconds <= 0 ? '时间到了，再试一次吧' : '已用完三次试错机会';
  dictionary.hidden = !won;
  dictionary.replaceChildren();
  if (won) {
    game.stage.words.forEach((word, index) => {
      const entry = document.createElement('div');
      const term = document.createElement('dt');
      const definition = document.createElement('dd');
      term.textContent = word;
      definition.textContent = game.stage.meanings[index];
      entry.append(term, definition);
      dictionary.append(entry);
    });
  }
  const proceed = byId('proceed');
  proceed.dataset.action = paused ? 'resume' : won ? (finale ? 'title' : 'next_level') : 'restart';
  proceed.textContent = paused ? '继续接龙' : won ? (finale ? '返回选关' : '下一关') : '再试一次';
  result.querySelector('.quiet').hidden = won && finale;
  proceed.focus({ preventScroll: true });
}

function sync() {
  const phase = game.phase;
  const onTitle = phase === 'title';
  const playing = phase === 'playing';
  const changed = phase !== renderedPhase;
  title.hidden = !onTitle;
  playfield.hidden = onTitle;
  playfield.inert = !playing;
  result.hidden = onTitle || playing;
  layout = boardLayout(game.stage, onTitle);

  if (onTitle) {
    selector.value = String(game.level);
    for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode));
    byId('mode-note').textContent = game.timed ? '倒计时内完成 · 最多错三次' : '不限时，慢慢想';
    if (changed && renderedPhase) byId('play').focus({ preventScroll: true });
  } else {
    byId('chapter').textContent = '第 ' + String(game.level + 1).padStart(2, '0') + ' 卷 / ' + LEVELS.length;
    byId('chapter-name').textContent = game.stage.name;
    if (playing) byId('clue').textContent = '释义 · ' + game.clue;
    byId('attempts').hidden = !game.timed;
    byId('attempts').textContent = '余 ' + (RULES.mistakes - game.mistakes) + ' 次试错';
    if (playing) {
      if (drawnLevel !== game.level) rebuildCells();
      syncButtons();
      if (changed) candidateButtons[0].focus({ preventScroll: true });
    } else if (changed) syncResult();
    syncStats();
  }
  renderedPhase = phase;
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const type = input.type ?? input.action;
  let accepted;
  switch (type) {
    case 'start': accepted = game.start(input.level ?? game.level); break;
    case 'restart': accepted = game.start(); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'next_level': accepted = game.next(); break;
    case 'focus': accepted = game.focusCell(input.id); break;
    case 'place': accepted = game.place(input.character); break;
    case 'select_level': accepted = game.select(input.level); break;
    case 'set_mode': accepted = game.setMode(input.mode); break;
    case 'title': accepted = game.title(); break;
    default: return false;
  }
  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'title'].includes(type)) {
    renderer.clear();
    byId('announcement').textContent = '';
    if (type !== 'title') {
      audio.unlock();
      audio.play('start');
    }
  }
  if (type === 'place') audio.unlock();
  playEvents();
  sync();
  return true;
}

function playEvents() {
  for (const event of game.events.splice(0)) {
    renderer.effect(event, game);
    audio.play(event.kind, event.combo, Boolean(event.words?.length));
    if (event.kind === 'miss') {
      byId('announcement').textContent = event.character + '不适合此处，已尝试 ' + game.faults + ' 次';
    } else if (event.kind === 'ink') {
      byId('announcement').textContent = game.stage.cells[event.id].character + '，答对了。得分 ' + game.score;
    }
  }
}

function getState() {
  const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
  const phase = phases[game.phase] ?? game.phase;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, combo: game.combo,
    filled: game.solved.size, remaining: game.missing, mistakes: game.faults,
    seconds: game.timed ? Math.ceil(game.seconds) : 0,
  };
}

function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: String(error) }; }
  };
  check('authoredStages', 'Ten progressively longer sets of four-character idioms with connected endpoints and playable blanks.', () =>
    LEVELS.length === 10 && LEVELS.every((level, index) =>
      level.words.every((word, i) => word.length === 4 && (i === 0 || level.words[i - 1][3] === word[0])) &&
      level.cells.some(cell => cell.hidden) && (!index ||
        level.cells.filter(cell => cell.hidden).length > LEVELS[index - 1].cells.filter(cell => cell.hidden).length)));
  check('everyStageSolvable', 'Every candidate tray contains its answer and all ten stages can reach victory.', () =>
    LEVELS.every((_, index) => {
      const session = new IdiomGame();
      session.start(index);
      while (session.missing && session.phase === 'playing') {
        if (session.candidates.length !== RULES.candidateCount || !session.place(session.target.character)) return false;
      }
      return session.phase === 'victory' && session.completed.size === session.stage.words.length;
    }));
  check('selectAndScore', 'A player can fill a later blank first and earn points for the placement.', () => {
    const session = new IdiomGame();
    session.start();
    const cell = session.blanks.at(-1);
    return session.focusCell(cell.id) && session.place(cell.character) && session.revealed(cell.id) &&
      session.score >= RULES.points && session.combo === 1;
  });
  check('practiceRecovery', 'An incorrect practice answer keeps the same blank and tray available.', () => {
    const session = new IdiomGame();
    session.start();
    const tray = session.candidates.join('');
    const target = session.focus;
    return session.place(session.candidates.find(value => value !== session.target.character)) &&
      session.phase === 'playing' && session.focus === target && session.candidates.join('') === tray && session.score === 0;
  });
  check('challengeLimits', 'Three mistakes or an expired clock end a challenge.', () => {
    const session = new IdiomGame();
    session.setMode('challenge');
    session.start();
    for (let i = 0; i < RULES.mistakes; i++) session.place(session.candidates.find(value => value !== session.target.character));
    if (session.phase !== 'gameover') return false;
    session.start();
    session.update(session.seconds);
    return session.phase === 'gameover' && session.seconds === 0;
  });
  check('simulationTick', 'Only playing updates advance the tick, and stats reads leave the live tick unchanged.', () => {
    const session = new IdiomGame();
    session.start();
    session.update(.01);
    session.pause();
    session.update(.01);
    const paused = session.tick;
    session.resume();
    session.update(.01);
    return paused === 1 && session.tick === 2 && getStats().tick === getStats().tick;
  });
  check('stageAdvanceAndReset', 'Victory advances one stage, and restarting clears stage-local progress.', () => {
    const session = new IdiomGame();
    session.start();
    while (session.missing) session.place(session.target.character);
    if (!session.next() || session.level !== 1 || session.phase !== 'playing') return false;
    session.place(session.target.character);
    return session.start() && session.level === 1 && session.score === 0 && session.solved.size === 0;
  });
  return checks;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

selector.replaceChildren(...LEVELS.map((level, index) =>
  new Option(String(index + 1).padStart(2, '0') + ' · ' + level.name, String(index))));
selector.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(selector.value) }));
stage.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.action) sendAction(button.dataset.action);
  if (button.dataset.mode) sendAction({ type: 'set_mode', mode: button.dataset.mode });
});
byId('sound').addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  if (audio.enabled) {
    audio.unlock();
    audio.play('start');
  }
  byId('sound').setAttribute('aria-pressed', String(audio.enabled));
  byId('sound').textContent = audio.enabled ? '声音开' : '声音关';
});

tray = candidateLayout(RULES.candidateCount);
candidateButtons = tray.map(point => {
  const button = hitButton(byId('candidates'), point, () => sendAction({ type: 'place', character: button.dataset.character }));
  return button;
});

window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (game.phase === 'playing' && /^[1-9]$/.test(event.key)) {
    sendAction({ type: 'place', character: game.candidates[Number(event.key) - 1] });
  }
  if (event.key === 'Tab' && !result.hidden) {
    const controls = [...result.querySelectorAll('button, dl')].filter(control => !control.hidden);
    const first = controls[0];
    const last = controls.at(-1);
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
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
window.addEventListener('resize', () => renderer.resize());
new ResizeObserver(() => renderer.resize()).observe(stage);
renderer.resize();
sync();

let lastTime;
function frame(now) {
  const dt = lastTime === undefined ? 0 : Math.min(RULES.maxDelta, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  const oldSeconds = Math.ceil(game.seconds);
  game.update(dt);
  if (game.phase !== renderedPhase) {
    playEvents();
    sync();
  } else if (game.timed && Math.ceil(game.seconds) !== oldSeconds) syncStats();
  renderer.draw(game, dt, layout, tray);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('idiom-chain-pro');
