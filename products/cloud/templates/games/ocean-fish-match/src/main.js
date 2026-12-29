import { bootstrapGameSdk } from './sdk.js';
import { COLS, ROWS, CREATURES, LEVELS, PULSE_CHARGE, TIMING } from './config.js';
import { ReefGame, column, row, runSelfTests } from './game.js';
import { ReefRenderer } from './renderer.js';
import { ReefAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('ocean');
const stagePicker = byId('stage');
const playfield = byId('playfield');
const pauseButton = byId('pause');
const soundButton = byId('sound');
const pulseButton = byId('pulse');
const boardSpace = byId('board-space');
const overlay = byId('overlay');
const proceed = byId('continue');
const game = new ReefGame();
const audio = new ReefAudio();
const renderer = new ReefRenderer(canvas, byId('mascots'), boardSpace);
let hudSignature = '';
let goalMarkers = [];
let dragging = null;

function getState() {
  const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] ?? game.phase;
  return {
    selfId: 'player-1',
    players: {
      'player-1': { connected: true, x: game.cursor === null ? 0 : column(game.cursor), z: game.cursor === null ? 0 : row(game.cursor) },
    },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score,
    level: game.level + 1,
    moves: game.moves,
    cleared: game.cleared,
    combo: game.cascade,
    bestCombo: game.bestCascade,
    goalsRemaining: Object.values(game.goals).reduce((total, count) => total + count, 0) + game.pearls.size,
    pearlsRemaining: game.pearls.size,
    charge: game.charge,
    tick: game.tick,
  };
}

function boardIndex(value) {
  if (Number.isInteger(value) && value >= 0 && value < COLS * ROWS) return value;
  if (!value || typeof value !== 'object') return null;
  const x = value.col ?? value.x;
  const y = value.row ?? value.y ?? value.z;
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < COLS && y >= 0 && y < ROWS ? y * COLS + x : null;
}

function start(level) {
  if (!game.start(level)) return false;
  renderer.reset();
  stagePicker.value = String(game.level);
  renderPhase();
  canvas.focus({ preventScroll: true });
  return true;
}

function sendAction(input, payload = {}) {
  const action = typeof input === 'string' ? { ...payload, type: input } : input;
  switch (action?.type ?? action?.action) {
    case 'start':
      return start(action.level === undefined ? Number(stagePicker.value) : action.level - 1);
    case 'restart':
      return start(game.level);
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      renderPhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      renderPhase();
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      return game.phase === 'victory' && start(game.level + 1);
    case 'select_stage':
    case 'select_level':
      if (game.phase !== 'title' || !LEVELS[action.level - 1]) return false;
      stagePicker.value = String(action.level - 1);
      return true;
    case 'tap':
    case 'select':
      return game.tap(boardIndex(action.index ?? action.cell ?? action));
    case 'swap':
      return game.swap(boardIndex(action.from ?? action.a), boardIndex(action.to ?? action.b));
    case 'booster':
    case 'pulse': {
      const target = action.index ?? action.cell ?? (action.row !== undefined || action.x !== undefined ? action : null);
      return target === null ? game.togglePulse() : game.pulse(boardIndex(target));
    }
    case 'title':
      if (game.phase === 'title') return false;
      game.phase = 'title';
      game.events.length = 0;
      renderPhase();
      byId('play').focus({ preventScroll: true });
      return true;
    default:
      return false;
  }
}

window.__omGame = Object.freeze({ getState, getStats, sendAction, runSelfTests });

for (const [index, stage] of LEVELS.entries()) {
  stagePicker.add(new Option(`${String(index + 1).padStart(2, '0')}  ·  ${stage.name}`, String(index)));
}

function renderPhase() {
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  byId('title').hidden = !title;
  playfield.hidden = title;
  playfield.inert = !playing;
  pauseButton.hidden = !playing;
  overlay.hidden = title || playing;
  canvas.tabIndex = playing ? 0 : -1;
  dragging = null;
  if (!title) {
    const number = String(game.level + 1).padStart(2, '0');
    byId('stage-number').textContent = `STAGE ${number} / ${LEVELS.length}`;
    byId('stage-name').textContent = LEVELS[game.level].name;
    const kinds = Object.keys(game.goals).map(Number);
    if (game.mask.includes('o')) kinds.push('pearl');
    goalMarkers = kinds.map(kind => {
      const wrap = document.createElement('span');
      wrap.className = 'goal';
      const icon = document.createElement('canvas');
      icon.width = icon.height = 60;
      icon.setAttribute('aria-hidden', 'true');
      const count = document.createElement('span');
      wrap.append(icon, count);
      renderer.drawIcon(icon, kind);
      return { kind, wrap, count };
    });
    byId('goals').replaceChildren(...goalMarkers.map(marker => marker.wrap));
  }
  if (!overlay.hidden) {
    const paused = game.phase === 'paused';
    const won = game.phase === 'victory';
    const last = game.level === LEVELS.length - 1;
    byId('result-stage').textContent = LEVELS[game.level].name;
    byId('result-title').textContent = paused ? 'Taking a breath?' : won ? (last ? 'Reef restored!' : 'Stage clear!') : 'Out of moves';
    byId('result-detail').textContent = paused ? 'Your reef is right where you left it.'
      : won ? `${game.score.toLocaleString()} points · ${game.moves} moves left`
        : `${getStats().goalsRemaining} left to collect · ${game.score.toLocaleString()} points`;
    proceed.textContent = paused ? 'Resume' : won ? (last ? 'Stage select' : 'Next stage') : 'Try again';
    byId('back').hidden = won && last;
    proceed.focus({ preventScroll: true });
  }
  hudSignature = '';
  renderHud();
  renderer.resize();
}

function renderHud() {
  if (game.phase === 'title') return;
  let tip = 'Match four or more to make a booster.';
  if (game.armed) tip = 'Tap a tile to pop the area around it.';
  else if (game.transition?.type === 'shuffle') tip = 'The current shuffled the reef.';
  else if (game.idle >= TIMING.hint && !game.transition && game.selected === null) tip = 'Try swapping the two glowing tiles.';
  else if (game.board.some(tile => tile?.boost)) tip = 'Swap a glowing booster to set it off.';
  else if (game.pearls.size) tip = 'Match over pearls to uncover them.';
  const signature = [game.moves, game.score, game.pearls.size, Object.values(game.goals).join(','), game.charge,
    game.armed, Boolean(game.transition), tip].join('|');
  if (signature === hudSignature) return;
  hudSignature = signature;
  byId('moves').textContent = game.moves;
  byId('moves').classList.toggle('low', game.moves <= 5);
  byId('score').textContent = game.score.toLocaleString();
  for (const { kind, wrap, count } of goalMarkers) {
    const remaining = kind === 'pearl' ? game.pearls.size : game.goals[kind];
    count.textContent = remaining;
    wrap.title = `${kind === 'pearl' ? 'Pearls' : CREATURES[kind].name}: ${remaining} remaining`;
    wrap.setAttribute('aria-label', wrap.title);
    wrap.classList.toggle('done', remaining === 0);
  }
  pulseButton.disabled = game.charge < PULSE_CHARGE || Boolean(game.transition);
  pulseButton.setAttribute('aria-pressed', String(game.armed));
  byId('charge').textContent = game.armed ? 'Choose a tile' : game.charge === PULSE_CHARGE ? 'Ready to pop' : `${game.charge} / ${PULSE_CHARGE} charge`;
  byId('charge-fill').style.width = `${game.charge / PULSE_CHARGE * 100}%`;
  const tipLabel = byId('play-tip');
  if (tipLabel.textContent !== tip) tipLabel.textContent = tip;
}

byId('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
pauseButton.addEventListener('click', () => sendAction('pause'));
pulseButton.addEventListener('click', () => {
  if (sendAction('pulse')) {
    audio.unlock();
    canvas.focus({ preventScroll: true });
  }
});
byId('back').addEventListener('click', () => sendAction('title'));
proceed.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory') {
    if (game.level === LEVELS.length - 1) sendAction('title');
    else sendAction('next_level');
  } else sendAction('restart');
});
soundButton.setAttribute('aria-pressed', String(audio.enabled));
soundButton.addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  audio.unlock();
  soundButton.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  soundButton.setAttribute('aria-pressed', String(audio.enabled));
});

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing' || game.transition) return;
  const index = renderer.hit(event.clientX, event.clientY);
  if (index === null || !game.board[index]) return;
  audio.unlock();
  dragging = { id: event.pointerId, index, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', event => {
  if (dragging?.id !== event.pointerId) return;
  const { index, x, y } = dragging;
  dragging = null;
  const dx = event.clientX - x;
  const dy = event.clientY - y;
  if (game.armed || Math.max(Math.abs(dx), Math.abs(dy)) < renderer.cell * .24) {
    game.tap(index);
    return;
  }
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const target = { x: column(index) + (horizontal ? Math.sign(dx) : 0), y: row(index) + (horizontal ? 0 : Math.sign(dy)) };
  game.swap(index, boardIndex(target));
});
for (const name of ['lostpointercapture', 'pointercancel']) {
  canvas.addEventListener(name, event => { if (dragging?.id === event.pointerId) dragging = null; });
}

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing' || game.transition) return;
  if (Object.hasOwn(directions, event.key)) {
    event.preventDefault();
    const delta = directions[event.key];
    const index = game.cursor ?? game.hint?.[0];
    if (index === undefined) return;
    let x = column(index);
    let y = row(index);
    while (true) {
      x += delta[0]; y += delta[1];
      const next = boardIndex({ x, y });
      if (next === null) return;
      if (game.board[next]) {
        game.cursor = next;
        game.idle = 0;
        return;
      }
    }
  }
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    const index = game.cursor ?? game.hint?.[0];
    if (index !== undefined) game.tap(index);
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'playing') {
    if (game.armed) game.togglePulse();
    else sendAction('pause');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

const resizeObserver = new ResizeObserver(() => renderer.resize());
resizeObserver.observe(byId('aquarium'));
resizeObserver.observe(boardSpace);
let lastTime = null;
function frame(now) {
  const dt = lastTime === null ? 0 : Math.max(0, Math.min(.05, (now - lastTime) / 1000));
  lastTime = now;
  const prior = game.phase;
  game.update(dt);
  if (game.phase !== prior) renderPhase();
  for (const event of game.events.splice(0)) {
    audio.play(event);
    renderer.consume(event);
  }
  renderHud();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
renderPhase();
requestAnimationFrame(frame);
bootstrapGameSdk('ocean-fish-match');
