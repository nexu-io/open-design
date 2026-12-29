import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PALETTE, SIZE } from './config.js';
import { MatchGame, column, row, indexAt, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { BlastAudio } from './audio.js';

const get = id => document.getElementById(id);
const shell = get('shell'), canvas = get('scene'), layout = shell.querySelector('.layout');
const stagePicker = get('stage'), veil = get('veil'), sound = get('sound');
const primary = get('result-primary'), secondary = get('result-secondary');
const game = new MatchGame();
const audio = new BlastAudio();
const renderer = new Renderer(canvas, get('board-slot'));
const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };
const number = new Intl.NumberFormat();
const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
let cursor = -1, drag = null, primaryAction = '', secondaryAction = '';

function namedPhase() { return phaseNames[game.phase] ?? game.phase; }

function readCell(value) {
  if (Number.isInteger(value)) return value;
  const x = Array.isArray(value) ? value[0] : value?.x;
  const y = Array.isArray(value) ? value[1] : (value?.y ?? value?.z);
  return Number.isInteger(x) && Number.isInteger(y) ? indexAt(x, y) : -1;
}

function openStage(level, phase = 'playing') {
  cursor = -1;
  drag = null;
  game.load(level, phase);
  renderer.reset();
  syncScreen();
  (phase === 'playing' ? canvas : stagePicker).focus({ preventScroll: true });
  return true;
}

// Cell actions accept an index, [column, row], or { x, y }.
function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const data = action?.payload ?? action;
  switch (type) {
    case 'start': return openStage(Number.isInteger(data?.level) ? data.level - 1 : game.level);
    case 'restart': return openStage(game.level);
    case 'next_level':
      return game.level + 1 < LEVELS.length && openStage(game.level + 1);
    case 'menu': return openStage(game.level, 'title');
    case 'pause':
      if (game.phase !== 'playing') return false;
      drag = null;
      game.phase = 'paused';
      syncScreen();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncScreen();
      canvas.focus({ preventScroll: true });
      return true;
    case 'set_level':
      if (game.phase !== 'title' || !Number.isInteger(data?.level) || data.level < 1 || data.level > LEVELS.length) return false;
      game.load(data.level - 1, 'title');
      syncScreen();
      return true;
    case 'swap': return game.trySwap(readCell(data?.from ?? data?.a), readCell(data?.to ?? data?.b));
    case 'select': return game.select(readCell(data?.cell ?? data?.at ?? data));
    default: return false;
  }
}

window.__omGame = {
  getState() {
    const phase = namedPhase();
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: cursor < 0 ? 0 : column(cursor), z: cursor < 0 ? 0 : row(cursor) } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, moves: game.moves, tick: game.tick,
      cascade: game.cascade, bestCascade: game.bestCascade, turn: game.turn, boostersMade: game.boostersMade,
      megaCombos: game.megaCombos, shields: game.shieldCount, collected: game.collected,
    };
  },
  sendAction,
  runSelfTests,
};

LEVELS.forEach((stage, i) => stagePicker.add(new Option(`${String(i + 1).padStart(2, '0')}  ·  ${stage.name}`, i)));
stagePicker.addEventListener('change', () => sendAction({ type: 'set_level', level: Number(stagePicker.value) + 1 }));
get('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
get('pause').addEventListener('click', () => sendAction('pause'));
get('back').addEventListener('click', () => sendAction('menu'));
primary.addEventListener('click', () => sendAction(primaryAction));
secondary.addEventListener('click', () => sendAction(secondaryAction));
sound.addEventListener('click', () => {
  audio.unlock();
  audio.mute(!audio.muted);
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});

function syncHud() {
  const { score, moves, stage, shieldCount, collected } = game;
  get('moves').textContent = moves;
  get('moves').dataset.low = String(moves <= 4);
  get('score').textContent = number.format(score);
  get('score-goal').textContent = `of ${number.format(stage.score)}`;
  get('stage-name').textContent = `Stage ${game.level + 1} · ${stage.name}`;
  const progress = Math.min(100, Math.floor(score / stage.score * 100));
  get('progress-fill').style.width = `${progress}%`;
  get('progress-fill').parentElement.setAttribute('aria-valuenow', progress);
  const objective = get('objective');
  const hasShields = stage.shields?.some(line => /[12]/.test(line));
  objective.hidden = !hasShields && !stage.collect;
  get('stage-tip').textContent = hasShields ? 'Clear gems over ice to break it.' : 'Swap two boosters for a mega combo.';
  const label = get('objective-label'), value = get('objective-value');
  if (hasShields && stage.collect) {
    label.textContent = 'Ice · ' + PALETTE[stage.collect[0]].name;
    value.textContent = `${shieldCount} · ${Math.max(0, stage.collect[1] - collected)}`;
  } else if (hasShields) {
    label.textContent = 'Ice left';
    value.textContent = shieldCount;
  } else if (stage.collect) {
    label.textContent = PALETTE[stage.collect[0]].name + ' left';
    value.textContent = Math.max(0, stage.collect[1] - collected);
  }
}

function syncScreen() {
  const title = game.phase === 'title';
  const modal = !title && game.phase !== 'playing';
  shell.dataset.screen = game.phase;
  stagePicker.value = game.level;
  get('hero').hidden = get('launch').hidden = !title;
  get('hud').hidden = get('field-guide').hidden = title;
  canvas.setAttribute('aria-label', 'Seven by seven match-three board');
  canvas.tabIndex = !modal && !title ? 0 : -1;
  canvas.inert = modal || title;
  veil.hidden = !modal;
  layout.inert = modal;
  if (!title) syncHud();
  if (modal) {
    const paused = game.phase === 'paused', win = game.phase === 'victory';
    const hasNext = win && game.level < LEVELS.length - 1;
    get('result-title').textContent = paused ? 'Flight paused' : win ? 'Stage cleared!' : 'Out of moves';
    get('result-copy').textContent = paused ? `Stage ${game.level + 1} · ${game.stage.name}` :
      win ? `${number.format(game.score)} points · ${game.moves} moves left` :
        `${number.format(game.score)} points · ${game.stage.name}`;
    primaryAction = paused ? 'resume' : hasNext ? 'next_level' : 'restart';
    primary.textContent = paused ? 'Resume' : hasNext ? 'Next stage' : 'Play again';
    secondaryAction = 'restart';
    secondary.textContent = 'Restart stage';
    secondary.hidden = primaryAction === 'restart';
    primary.focus({ preventScroll: true });
  }
  renderer.resize();
}

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  const origin = point(event);
  const cell = renderer.cellAt(origin.x, origin.y);
  if (!game.canInteract(cell)) return;
  audio.unlock();
  cursor = -1;
  drag = { ...origin, cell, id: event.pointerId };
  canvas.setPointerCapture(event.pointerId);
  event.preventDefault();
});

canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== drag?.id) return;
  const start = drag;
  drag = null;
  const end = point(event), dx = end.x - start.x, dy = end.y - start.y;
  if (Math.hypot(dx, dy) < Math.max(8, renderer.cell * .24)) sendAction({ type: 'select', cell: start.cell });
  else {
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const to = indexAt(column(start.cell) + (horizontal ? Math.sign(dx) : 0),
      row(start.cell) + (horizontal ? 0 : Math.sign(dy)));
    sendAction({ type: 'swap', from: start.cell, to });
  }
});
canvas.addEventListener('lostpointercapture', event => { if (event.pointerId === drag?.id) drag = null; });

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const arrow = direction[event.key];
  if (!arrow && !['Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  audio.unlock();
  if (cursor < 0) cursor = game.selected >= 0 ? game.selected : indexAt(3, 3);
  if (arrow) {
    const next = indexAt(column(cursor) + arrow[0], row(cursor) + arrow[1]);
    if (next >= 0) cursor = next;
  } else sendAction({ type: 'select', cell: cursor });
  const piece = game.board[cursor];
  canvas.setAttribute('aria-label', `Board. Row ${row(cursor) + 1}, column ${column(cursor) + 1}. ${piece ? PALETTE[piece.color].name + ' ' + piece.kind : 'empty'}`);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    if (event.target === stagePicker) return;
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (!veil.hidden && event.key === 'Tab') {
    const choices = [...veil.querySelectorAll('button:not([hidden])')];
    const edge = event.shiftKey ? choices[0] : choices.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? choices.at(-1) : choices[0]).focus();
    }
  }
});

let lastTime = 0;
function frame(now) {
  const dt = lastTime ? Math.max(0, Math.min((now - lastTime) / 1000, .05)) : 0;
  lastTime = now;
  game.update(dt);
  if (game.phase !== shell.dataset.screen) syncScreen();
  if (game.events.length) {
    for (const event of game.events.splice(0)) {
      renderer.effect(event);
      audio.play(event);
    }
    if (game.phase !== 'title') syncHud();
  }
  renderer.draw(game, dt, cursor);
  requestAnimationFrame(frame);
}

const observer = new ResizeObserver(() => renderer.resize());
observer.observe(shell);
observer.observe(get('board-slot'));
window.addEventListener('resize', () => renderer.resize());
syncScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('rocket-blast-match3');
