import { bootstrapGameSdk } from './sdk.js';
import { MAX_FRAME_TIME, SIZE, STAGES } from './config.js';
import { advance, completedLines, createGame, fits, place, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const root = byId('game');
const canvas = byId('field');
const title = byId('title-panel');
const panel = byId('result-panel');
const toolbar = byId('toolbar');
const hud = byId('hud');
const trayLabel = byId('tray-label');
const selector = byId('stage');
const play = byId('play');
const pause = byId('pause');
const sound = byId('sound');
const actionButton = byId('result-action');
const retry = byId('retry');
const announcement = byId('announcement');

const renderer = createRenderer(canvas);
const audio = createAudio();
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const number = new Intl.NumberFormat('en');
const lastLevel = STAGES.length - 1;
const score = byId('score'), combo = byId('combo'), lines = byId('lines'), progress = byId('progress');
const stageCaption = byId('stage-caption'), stageName = byId('stage-name');
const resultStage = byId('result-stage'), resultTitle = byId('result-title'), resultDetail = byId('result-detail');

let game = createGame();
let area, selected = null, pointer = null, cursor = null, drag = null, aim = null;
let finishDelay = 0;
let muted = false;

function stageLabel(index) {
  return 'Stage ' + String(index + 1).padStart(2, '0');
}

function resize() {
  clearInput();
  area = renderer.resize();
  root.style.setProperty('--board-top', area.y + 'px');
  root.style.setProperty('--board-width', area.span + 'px');
  root.style.setProperty('--tray-caption', (area.trayY + area.trayHeight + 10) + 'px');
}

function refreshHud() {
  stageCaption.textContent = stageLabel(game.level).toUpperCase();
  stageName.textContent = game.stage.name;
  score.textContent = number.format(game.score);
  combo.textContent = game.combo ? game.combo + '×' : '—';
  lines.textContent = game.lines + ' / ' + game.stage.goal;
  progress.max = game.stage.goal;
  progress.value = game.lines;
}

function showScene() {
  const onTitle = game.phase === 'title';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const lost = game.phase === 'gameover';
  const modal = paused || ((won || lost) && finishDelay <= 0);
  title.hidden = !onTitle;
  toolbar.hidden = hud.hidden = trayLabel.hidden = onTitle;
  toolbar.inert = canvas.inert = modal || onTitle;
  pause.disabled = game.phase !== 'playing';
  panel.hidden = !modal;
  if (!modal) return;

  resultStage.textContent = stageLabel(game.level) + ' · ' + game.stage.name;
  resultTitle.textContent = paused ? 'Paused' : lost ? 'No more moves' : game.level === lastLevel ? 'Prism mastered!' : 'Stage clear!';
  resultDetail.textContent = number.format(game.score) + ' points · ' + game.lines + ' of ' + game.stage.goal + ' lines cleared';
  actionButton.textContent = paused ? 'Resume' : lost ? 'Try again' : game.level === lastLevel ? 'Stage select' : 'Next stage';
  retry.hidden = !paused;
  byId('stage-menu').hidden = won && game.level === lastLevel;
  actionButton.focus();
}

function clearInput() {
  if (pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
  pointer = selected = cursor = drag = aim = null;
}

function startLevel(index) {
  if (!Number.isInteger(index) || index < 0 || index > lastLevel) return false;
  clearInput();
  renderer.reset();
  game = createGame(index, 'playing');
  selector.value = String(index);
  finishDelay = 0;
  announcement.textContent = '';
  refreshHud();
  showScene();
  canvas.focus({ preventScroll: true });
  audio.play('start');
  return true;
}

function openStageSelect() {
  clearInput();
  renderer.reset();
  game = createGame(game.level);
  finishDelay = 0;
  showScene();
  selector.focus();
  return true;
}

function commit(slot, x, y) {
  const event = place(game, slot, x, y);
  if (!event) {
    audio.play('reject');
    announcement.textContent = 'This piece cannot fit there.';
    return false;
  }
  clearInput();
  refreshHud();
  renderer.reward(event);
  audio.play(event.cleared ? 'clear' : 'place', { ...event, pitchOffset: (x + y) % 5 });
  announcement.textContent = event.cleared
    ? event.cleared + (event.cleared === 1 ? ' line' : ' lines') + ' cleared. Score ' + game.score + '.'
    : 'Piece placed. Score ' + game.score + '.';

  if (game.phase === 'victory' || game.phase === 'gameover') {
    finishDelay = event.cleared ? 0.68 : 0.34;
    showScene();
  }
  return true;
}

// Actions accept a name or an object such as { type: 'place', slot: 0, x: 6, y: 3 }.
// Stage numbers are one-based; tray slots and board coordinates are zero-based.
function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start':
      return startLevel(request.level === undefined ? Number(selector.value) :
        Number.isInteger(request.level) ? request.level - 1 : -1);
    case 'restart':
      return startLevel(game.level);
    case 'pause':
      if (game.phase !== 'playing') return false;
      clearInput();
      game.phase = 'paused';
      showScene();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      showScene();
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      return game.phase === 'victory' && game.level < lastLevel && startLevel(game.level + 1);
    case 'place':
      return commit(request.slot, request.x ?? request.col, request.y ?? request.row);
    case 'stage_select':
      return openStageSelect();
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, lines: game.lines, goal: game.stage.goal,
      combo: game.combo, bestCombo: game.bestCombo, moves: game.moves, tick: game.tick,
      elapsed: game.elapsed, remaining: game.tray.filter(Boolean).length,
    };
  },
  sendAction,
  runSelfTests,
};

for (const [index, stage] of STAGES.entries()) {
  selector.add(new Option(stageLabel(index) + ' · ' + stage.name, String(index)));
}
selector.addEventListener('change', () => {
  game = createGame(Number(selector.value));
});

function withAudio(action) {
  audio.unlock();
  return sendAction(action);
}

play.addEventListener('click', () => withAudio('start'));
pause.addEventListener('click', () => sendAction('pause'));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) {
    audio.unlock();
    audio.play('place');
  }
  sound.setAttribute('aria-pressed', String(muted));
});
retry.addEventListener('click', () => withAudio('restart'));
byId('stage-menu').addEventListener('click', openStageSelect);
actionButton.addEventListener('click', () => {
  if (game.phase === 'paused') withAudio('resume');
  if (game.phase === 'gameover') withAudio('restart');
  if (game.phase === 'victory') withAudio(game.level === lastLevel ? 'stage_select' : 'next_level');
});

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function cellAt(x, y) {
  return { x: Math.floor((x - area.x) / area.cell), y: Math.floor((y - area.y) / area.cell) };
}

function aimAt(x, y, showInvalid = false) {
  const piece = game.tray[selected];
  if (!piece) return;
  const valid = fits(game.board, piece, x, y);
  aim = { piece, x, y, valid, cursor: showInvalid, lines: valid ? completedLines(game.board, piece, x, y) : null };
}

function trackDrag(position) {
  const piece = game.tray[selected];
  const lift = pointer.touch ? Math.min(area.cell * 0.88, Math.max(0, pointer.y - position.y) * 0.35) : 0;
  const x = position.x - piece.width * area.cell / 2;
  const y = position.y - piece.height * area.cell / 2 - lift;
  drag = { piece, x, y };
  aimAt(Math.round((x - area.x) / area.cell), Math.round((y - area.y) / area.cell));
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  const position = point(event);
  const slot = area.slots.findIndex(rect => position.x >= rect.x && position.x <= rect.x + rect.width &&
    position.y >= rect.y && position.y <= rect.y + rect.height);
  if (slot >= 0) {
    if (!game.tray[slot]) return;
    audio.unlock();
    canvas.focus({ preventScroll: true });
    selected = slot;
    cursor = aim = null;
    pointer = { ...position, id: event.pointerId, touch: event.pointerType === 'touch' };
    canvas.setPointerCapture(event.pointerId);
  } else if (selected !== null && position.x >= area.x && position.x < area.x + area.span &&
    position.y >= area.y && position.y < area.y + area.span) {
    const cell = cellAt(position.x, position.y);
    audio.unlock();
    if (!commit(selected, cell.x, cell.y)) aimAt(cell.x, cell.y, true);
  }
});

canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || selected === null) return;
  const position = point(event);
  if (pointer) {
    if (pointer.id === event.pointerId && (drag || Math.hypot(position.x - pointer.x, position.y - pointer.y) >= 6)) trackDrag(position);
  } else if (event.pointerType === 'mouse') {
    const cell = cellAt(position.x, position.y);
    aimAt(cell.x, cell.y);
  }
});

canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  if (drag) {
    trackDrag(point(event));
    const { x, y } = aim;
    if (!commit(selected, x, y)) drag = aim = null;
  }
  pointer = null;
});
function cancelPointer(event) {
  if (pointer?.id === event.pointerId) clearInput();
}
canvas.addEventListener('pointercancel', cancelPointer);
canvas.addEventListener('lostpointercapture', cancelPointer);
canvas.addEventListener('pointerleave', () => { if (!pointer && !cursor) aim = null; });

addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey || event.target === selector) return;
  if (event.key === 'Tab' && !panel.hidden) {
    const choices = [...panel.querySelectorAll('button:not([hidden])')];
    const index = choices.indexOf(document.activeElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === choices.length - 1)) {
      event.preventDefault();
      choices[event.shiftKey ? choices.length - 1 : 0].focus();
    }
    return;
  }
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    if (selected !== null) clearInput();
    else sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing' || pointer || event.target instanceof HTMLButtonElement) return;
  if (/^[1-3]$/.test(event.key)) {
    const slot = Number(event.key) - 1;
    if (!game.tray[slot]) return;
    event.preventDefault();
    audio.unlock();
    selected = slot;
    cursor ??= { x: 0, y: 0 };
  } else if (selected !== null && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    cursor ??= { x: 0, y: 0 };
    cursor.x = Math.max(0, Math.min(SIZE - 1, cursor.x + Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')));
    cursor.y = Math.max(0, Math.min(SIZE - 1, cursor.y + Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')));
  } else if (cursor && ['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    commit(selected, cursor.x, cursor.y);
    return;
  } else {
    return;
  }
  aimAt(cursor.x, cursor.y, true);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
addEventListener('resize', resize);
resize();
showScene();
renderer.render(game, 0, {});

let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(MAX_FRAME_TIME, (now - previous) / 1000));
  previous = now;
  if (game.phase === 'playing') advance(game, dt);
  if (finishDelay > 0 && (finishDelay -= dt) <= 0) {
    showScene();
    audio.play(game.phase === 'victory' ? 'win' : 'loss');
  }
  renderer.render(game, game.phase === 'paused' ? 0 : dt, { selected, drag, aim });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('block-gem-clear');
