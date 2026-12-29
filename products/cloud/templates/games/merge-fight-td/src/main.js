import { bootstrapGameSdk } from './sdk.js';
import { WIDTH, HEIGHT, COLS, ROWS, POINTS, ROW_Y, COST, STAGES, MODES, DEFENDERS, ENEMIES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { SiegeAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const game = new Game();
const audio = new SiegeAudio();
const player = 'player-1';
const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
const ui = Object.fromEntries([
  'title', 'battle', 'stage', 'mode', 'play', 'mission', 'stage-name', 'health', 'gold', 'wave',
  'wave-label', 'send-wave', 'boss-meter', 'boss-name', 'boss-fill', 'help', 'recruit', 'draft', 'cost', 'pulse',
  'pulse-state', 'pause', 'sound', 'overlay', 'dialog-title', 'summary', 'continue', 'retry', 'exit',
].map(id => [id, byId(id)]));

let drag = null;
let cursor = null;
let selected = null;
let feedback = '';
let feedbackUntil = 0;
const renderer = new Renderer(canvas, matchMedia('(prefers-reduced-motion: reduce)'));

function getState() {
  const index = drag?.hover ?? cursor ?? 0;
  return {
    selfId: player,
    players: { [player]: { connected: true, x: index % COLS, z: Math.floor(index / COLS) } },
    phase: phases[game.phase] ?? game.phase,
    result: game.result,
  };
}

function getStats() {
  return {
    tick: game.tick, score: game.score, level: game.level + 1, wave: game.wave, gold: game.gold,
    health: game.hp, kills: game.kills, merges: game.merges,
  };
}

function sendAction(action, details) {
  const data = typeof action === 'string' ? details : action;
  let type = typeof action === 'string' ? action : action?.type ?? action?.action ?? action?.name;
  if (type === 'primary') type = data?.from === undefined ? 'recruit' : 'move';
  if (type === 'start' && game.phase === 'title') {
    if (data?.level !== undefined && (!Number.isInteger(data.level) || !STAGES[data.level - 1])) return false;
    if (data?.mode !== undefined && !Object.hasOwn(MODES, data.mode)) return false;
    if (data?.level !== undefined) game.action({ type: 'select_stage', level: data.level });
    if (data?.mode !== undefined) game.action({ type: 'select_mode', mode: data.mode });
  }
  const before = game.phase;
  const accepted = game.action({ ...data, type });
  if (accepted) {
    if (['start', 'restart', 'title', 'next_level'].includes(type)) {
      renderer.clear();
      feedback = '';
      cursor = null;
    }
    if (game.phase !== 'playing' || before !== 'playing' || type === 'restart') {
      drag = null;
      selected = null;
    }
    syncUI();
    if (game.phase !== before || type === 'restart') focusPhase();
  }
  return accepted;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

for (const [index, stage] of STAGES.entries()) {
  ui.stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}`, index + 1));
}
for (const [id, mode] of Object.entries(MODES)) ui.mode.add(new Option(mode.name, id));

const write = (name, value) => { if (ui[name].textContent !== value) ui[name].textContent = value; };

function syncUI() {
  const { phase } = game;
  const title = phase === 'title';
  const modal = !title && phase !== 'playing';
  ui.title.hidden = !title;
  ui.title.inert = !title;
  ui.battle.hidden = title;
  ui.battle.inert = phase !== 'playing';
  ui.overlay.hidden = !modal;
  ui.sound.hidden = modal;
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  if (title) {
    ui.stage.value = game.level + 1;
    ui.mode.value = game.mode;
    return;
  }
  write('mission', `BATTLEFIELD ${String(game.level + 1).padStart(2, '0')}  /  ${MODES[game.mode].name}`);
  write('stage-name', game.stage.name);
  write('health', `${game.hp} / ${game.maxHp}`);
  write('gold', String(game.gold));
  write('wave', `${game.wave} / ${game.stage.waves.length}`);
  write('wave-label', game.active ? 'Assault in progress' : `Wave ${game.wave + 1} in ${Math.ceil(game.timer)}s`);
  ui['send-wave'].hidden = game.active;
  const boss = game.enemies.find(enemy => ENEMIES[enemy.type].boss && enemy.hp > 0);
  ui['boss-meter'].hidden = !boss;
  if (boss) {
    write('boss-name', `${boss.type} • siege boss`);
    ui['boss-fill'].style.transform = `scaleX(${boss.hp / boss.maxHp})`;
  }
  const hasLink = game.board.some((unit, index) => unit && game.links(index).length > 0);
  const hint = hasLink ? 'SYNERGY ACTIVE  ·  Linked defenders fire faster' :
    game.merges ? 'Pair different classes beside a rank 2+ defender' : 'Drag matching defenders together to upgrade';
  write('help', performance.now() < feedbackUntil && feedback ? feedback : hint);
  write('draft', DEFENDERS[game.recruitType].name);
  write('cost', String(COST));
  ui.recruit.disabled = !game.canRecruit;
  ui.pulse.disabled = game.pulse > 0 || !game.enemies.some(enemy => enemy.hp > 0);
  write('pulse-state', game.pulse > 0 ? `${Math.ceil(game.pulse)}s` : ui.pulse.disabled ? 'Await targets' : 'Ready');
  if (!modal) return;
  const won = phase === 'victory';
  const paused = phase === 'paused';
  const final = game.level === STAGES.length - 1;
  write('dialog-title', paused ? 'Siege paused' : won ? (final ? 'Campaign complete' : 'Fortress secured') : 'Fortress fallen');
  write('summary', paused ? 'Your defenders are holding position.' : `${game.score.toLocaleString()} score · ${game.kills} defeats · ${game.merges} merges`);
  write('continue', paused ? 'Resume' : won && !final ? 'Next battlefield' : won ? 'Campaign menu' : 'Try again');
  ui.retry.hidden = phase === 'gameover';
  ui.exit.hidden = won && final;
}

function focusPhase() {
  const destination = game.phase === 'title' ? ui.play : game.phase === 'playing' ? canvas : ui.continue;
  destination.focus({ preventScroll: true });
}

function interact(action, details) {
  audio.unlock();
  return sendAction(action, details);
}

ui.stage.addEventListener('change', () => interact('select_stage', { level: Number(ui.stage.value) }));
ui.mode.addEventListener('change', () => interact('select_mode', { mode: ui.mode.value }));
for (const [id, action] of Object.entries({
  play: 'start', 'send-wave': 'send_wave', recruit: 'recruit', pulse: 'pulse',
  pause: 'pause', retry: 'restart', exit: 'title',
})) ui[id].addEventListener('click', () => interact(action));
ui.continue.addEventListener('click', () => {
  const action = game.phase === 'paused' ? 'resume' : game.phase === 'gameover' ? 'restart' :
    game.level === STAGES.length - 1 ? 'title' : 'next_level';
  interact(action);
});
ui.sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  ui.sound.setAttribute('aria-pressed', String(!audio.muted));
});

function localPoint(event) {
  const box = canvas.getBoundingClientRect();
  return { x: (event.clientX - box.left) * WIDTH / box.width, y: (event.clientY - box.top) * HEIGHT / box.height };
}

function cellAt({ x, y }) {
  const col = POINTS.findIndex(point => Math.abs(point - x) <= 43);
  const row = ROW_Y.findIndex(point => y - point >= -30 && y - point < 28);
  return col < 0 || row < 0 ? null : row * COLS + col;
}

function place(from, to) {
  if (interact('move', { from, to })) return;
  feedback = 'Match the same class and rank, or move to an open tile';
  feedbackUntil = performance.now() + 2200;
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || drag || event.button !== 0) return;
  const point = localPoint(event);
  const from = cellAt(point);
  if (from === null) return;
  if (selected !== null && selected !== from) {
    place(selected, from);
    selected = null;
    cursor = null;
    return;
  }
  if (!game.board[from]) return;
  event.preventDefault();
  audio.unlock();
  cursor = null;
  drag = { ...point, id: event.pointerId, from, hover: from, wasSelected: selected === from };
  selected = null;
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== drag?.id) return;
  const point = localPoint(event);
  Object.assign(drag, point, { hover: cellAt(point) });
});

canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== drag?.id) return;
  const { from, wasSelected } = drag;
  const to = cellAt(localPoint(event));
  drag = null;
  if (to === null) return;
  if (to !== from) place(from, to);
  else if (!wasSelected) selected = from;
});

function cancelDrag(event) {
  if (event.pointerId === drag?.id) drag = null;
}
canvas.addEventListener('pointercancel', cancelDrag);
canvas.addEventListener('lostpointercapture', cancelDrag);
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const index = cursor ?? 0;
  const col = index % COLS;
  const row = Math.floor(index / COLS);
  const moves = {
    ArrowLeft: row * COLS + Math.max(0, col - 1), ArrowRight: row * COLS + Math.min(COLS - 1, col + 1),
    ArrowUp: Math.max(0, row - 1) * COLS + col, ArrowDown: Math.min(ROWS - 1, row + 1) * COLS + col,
  };
  if (Object.hasOwn(moves, event.key)) {
    cursor = moves[event.key];
  } else if (event.key === 'Enter' || event.key === ' ') {
    cursor = index;
    if (selected !== null && selected !== index) {
      place(selected, index);
      selected = null;
    } else {
      selected = game.board[index] && selected !== index ? index : null;
    }
  } else return;
  event.preventDefault();
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !['playing', 'paused'].includes(game.phase)) return;
  event.preventDefault();
  interact(game.phase === 'playing' ? 'pause' : 'resume');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function resize() {
  const width = canvas.getBoundingClientRect().width;
  canvas.closest('main').style.setProperty('--view-scale', width / WIDTH);
  renderer.resize();
}
new ResizeObserver(resize).observe(canvas);
resize();
syncUI();

let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - previous) / 1000, .05));
  previous = now;
  const before = game.phase;
  if (before === 'playing') game.update(dt);
  for (const event of game.drainEvents()) {
    renderer.react(event);
    audio.play(event.kind, event);
  }
  if (game.phase !== before) {
    drag = null;
    selected = null;
    audio.play(game.phase);
    syncUI();
    focusPhase();
  } else if (game.phase === 'playing') syncUI();
  renderer.draw(game, drag, dt, selected, cursor);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('merge-fight-td');
