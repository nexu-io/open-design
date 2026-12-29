import { bootstrapGameSdk } from './sdk.js';
import { COLORS, RULES, STAGES } from './config.js';
import { Game, cellAt, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { JellyAudio } from './audio.js';

const game = new Game();
const audio = new JellyAudio();
const $ = id => document.getElementById(id);
const canvas = $('scene');
const machine = document.querySelector('.machine');
const topbar = document.querySelector('.topbar');
const title = $('title-screen');
const hud = $('hud');
const toolbox = $('toolbox');
const modal = $('modal');
const stagePicker = $('stage-select');
const modePicker = $('mode-select');
const scoreFormatter = new Intl.NumberFormat('en');
const dialogs = {
  paused: ['Paused', 'Take a breather. Your board is waiting.', 'Resume'],
  victory: ['Stage clear!', '', 'Next stage'],
  gameover: ['Out of moves', 'Try a longer chain or save a blast for the last few targets.', 'Try again'],
};
let renderer;
let pointer = null;
let previousPoint;
let stateShown;
let boardShown;
let lastActivity = 0;
let hintText = '';
let hintUntil = 0;
let hintChain = [];
let lastHudKey = '';
let previousFrame = performance.now();
let clock = 0;


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.state),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction,
  runSelfTests,
};

function indexFrom(value) {
  if (value === null || value === undefined) return -1;
  if (Number.isInteger(value)) return value;
  if (Number.isInteger(value.index)) return value.index;
  if (Number.isInteger(value.row) && Number.isInteger(value.col) &&
      value.row >= 0 && value.row < RULES.rows && value.col >= 0 && value.col < RULES.columns) {
    return cellAt(value.row, value.col);
  }
  return -1;
}

function sendAction(action, payload) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const data = typeof action === 'string' ? payload : action;
  let result = true;
  switch (type) {
    case 'start':
    case 'restart': game.start(); break;
    case 'pause': result = game.pause(); break;
    case 'resume': result = game.resume(); break;
    case 'next_level': result = game.nextLevel(); break;
    case 'title': game.title(); break;
    case 'select_level': result = game.setLevel(Number(data?.level ?? data) - 1); break;
    case 'select_mode': result = game.setMode(data?.mode ?? data); break;
    case 'mute': audio.toggle(); updateMute(); return true;
    case 'begin':
    case 'tap': result = game.begin(indexFrom(data)); break;
    case 'extend': result = game.extend(indexFrom(data)); break;
    case 'release': result = game.release(); break;
    case 'cancel': game.cancel(); break;
    case 'blast':
      result = aimBlast(data);
      break;
    case 'chain':
    case 'primary': {
      const cells = data?.cells ?? (Array.isArray(data) ? data : game.findChain());
      if (!Array.isArray(cells) || !cells.length || !game.ready) return false;
      const indices = cells.map(indexFrom);
      if (game.armed || !game.board[indices[0]] || game.board[indices[0]].orb) return false;
      result = game.begin(indices[0]);
      for (const index of indices.slice(1)) {
        if (result && !game.extend(index)) {
          game.cancel();
          result = false;
        }
      }
      if (result) result = game.release();
      break;
    }
    default: return false;
  }
  if (result) activity();
  update();
  return result;
}

function aimBlast(data) {
  if (data === undefined || (typeof data === 'object' && data !== null &&
      !('index' in data) && !('row' in data) && !('col' in data))) return game.arm();
  const index = indexFrom(data);
  const ball = game.board[index];
  if (!ball || !game.ready) return false;
  if (!game.armed && !ball.orb && !game.arm()) return false;
  return game.begin(index);
}

function updateMute() {
  $('mute').setAttribute('aria-pressed', String(audio.muted));
  $('mute').setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function paintGoals() {
  const goals = game.goals.map(goal => {
    const color = COLORS[goal.color];
    const badge = document.createElement('span');
    const gem = document.createElement('i');
    badge.className = 'goal';
    badge.dataset.done = String(goal.left === 0);
    badge.setAttribute('aria-label', goal.left ? goal.left + ' ' + color.name + ' remaining' : color.name + ' collected');
    gem.setAttribute('aria-hidden', 'true');
    gem.style.setProperty('--gem', color.hex);
    gem.style.setProperty('--glint', color.light);
    badge.append(gem, String(goal.left));
    return badge;
  });
  $('goals').replaceChildren(...goals);
}

function paintState() {
  if (stateShown === game.state) return;
  const prior = stateShown;
  stateShown = game.state;
  machine.dataset.state = game.state;
  const dialog = dialogs[game.state];
  const isTitle = game.state === 'title';
  title.hidden = !isTitle;
  hud.hidden = isTitle;
  toolbox.hidden = isTitle;
  $('pause').hidden = game.state !== 'playing';
  modal.hidden = !dialog;
  topbar.inert = toolbox.inert = Boolean(dialog);
  if (dialog) {
    const [heading, note, action] = dialog;
    const final = game.level === STAGES.length - 1;
    $('modal-title').textContent = game.state === 'victory' && final ? 'Grand finale!' : heading;
    $('modal-note').textContent = note || scoreFormatter.format(game.score) + ' points · all targets collected';
    $('modal-primary').textContent = game.state === 'victory' && final ? 'Stage select' : action;
    $('restart').hidden = game.state === 'gameover';
    $('home').hidden = game.state === 'victory' && final;
    $('modal-primary').focus({ preventScroll: true });
    if (game.state === 'victory') audio.chime([392, 523, 659, 784, 1047], 0.085);
    if (game.state === 'gameover') audio.chime([440, 349, 262], 0.12);
  } else if (prior) {
    $(isTitle ? 'play' : 'pause').focus({ preventScroll: true });
  }
  if (prior === 'title' || isTitle) renderer?.resize();
}

function paintHud() {
  const level = STAGES[game.level];
  const key = [game.level, game.moves, game.score, game.charge, game.armed, game.ready, ...game.goals.map(goal => goal.left)].join('|');
  if (lastHudKey !== key) {
    lastHudKey = key;
    $('stage-label').textContent = (game.level + 1) + ' / ' + STAGES.length + ' · ' + level.name;
    $('score').textContent = scoreFormatter.format(game.score) + ' pts';
    $('moves').textContent = game.moves;
    $('moves').parentElement.dataset.low = String(game.moves <= 3);
    paintGoals();
    const charged = game.charge >= RULES.chargeSize;
    $('blast').disabled = !game.ready || !charged;
    $('blast').setAttribute('aria-pressed', String(game.armed));
    $('blast-note').textContent = game.armed ? 'Tap a ball to blast' : charged ? 'Ready to place' : game.charge + ' / ' + RULES.chargeSize + ' charged';
    $('blast-fill').style.transform = 'scaleX(' + game.charge / RULES.chargeSize + ')';
  }
  const length = game.chain.length;
  const message = game.armed ? 'Tap any ball to blast the area.' : length >= RULES.orbChain ? length + ' linked · Release for a Blast Orb'
    : length >= RULES.minChain ? length + ' linked · Release to pop'
    : length ? length + ' linked · Keep tracing'
    : clock < hintUntil ? hintText
    : game.board.some(ball => ball.orb) ? 'Tap a gold Blast Orb to clear its neighbors.'
    : 'Chain 6 balls to make a Blast Orb.';
  if ($('hint').textContent !== message) $('hint').textContent = message;
}

function activity() {
  lastActivity = clock;
  hintChain = [];
}

function update() {
  paintState();
  if (boardShown !== game.board) {
    boardShown = game.board;
    stagePicker.value = game.level;
    modePicker.value = game.mode;
    renderer?.reset(game.board);
    hintUntil = 0;
    activity();
  }
  for (const event of game.drainEvents()) {
    if (event.type === 'link') audio.link(event.length);
    if (event.type === 'pop') {
      activity();
      renderer?.pop(event, game.board);
      audio.pop(event.length, event.blasts.length);
    }
    if (event.type === 'mix') {
      renderer?.mix(event, game.board);
      hintText = 'Fresh links are ready at the top.';
      hintUntil = clock + 3;
    }
  }
  const showHint = game.ready && !game.chain.length && !game.armed && clock - lastActivity > 4.4;
  if (showHint && !hintChain.length) hintChain = game.findChain();
  renderer?.setChain(game.chain, showHint ? hintChain : [], game.armed);
  paintHud();
}

function frame(time) {
  const dt = Math.min(0.034, Math.max(0, (time - previousFrame) / 1000));
  previousFrame = time;
  clock += dt;
  if (game.state === 'playing' && game.busy && !renderer?.remaining) {
    game.settle();
    activity();
  }
  update();
  renderer?.update(dt, game.state);
  requestAnimationFrame(frame);
}

function advancePointer(event) {
  const x = event.clientX;
  const y = event.clientY;
  if (renderer && game.chain.length && previousPoint) {
    const { x: startX, y: startY } = previousPoint;
    const steps = Math.max(1, Math.ceil(Math.hypot(x - startX, y - startY) / Math.max(4, renderer.bounds.scale * 0.23)));
    for (let i = 1; i <= steps; i++) {
      const step = i / steps;
      game.extend(renderer.hit(startX + (x - startX) * step, startY + (y - startY) * step));
    }
  }
  previousPoint = { x, y };
}

function endPointer(event, commit) {
  if (event.pointerId !== pointer) return;
  if (commit) advancePointer(event);
  pointer = null;
  previousPoint = null;
  if (commit) game.release();
  else game.cancel();
  update();
}

canvas.addEventListener('pointerdown', event => {
  if (pointer !== null || !renderer || event.button !== 0) return;
  audio.unlock();
  const index = renderer.hit(event.clientX, event.clientY);
  if (!game.begin(index)) return;
  activity();
  pointer = event.pointerId;
  previousPoint = { x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(pointer);
  update();
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== pointer || !game.chain.length) return;
  const samples = event.getCoalescedEvents?.();
  if (samples?.length) samples.forEach(advancePointer);
  advancePointer(event);
  update();
});
canvas.addEventListener('pointerup', event => endPointer(event, true));
canvas.addEventListener('pointercancel', event => endPointer(event, false));
canvas.addEventListener('lostpointercapture', event => endPointer(event, false));

const controls = {
  play: 'start', pause: 'pause', restart: 'restart', home: 'title', mute: 'mute', blast: 'blast',
};
for (const [id, action] of Object.entries(controls)) {
  $(id).addEventListener('click', () => {
    if (action !== 'mute') audio.unlock();
    sendAction(action);
    if (action === 'start') audio.chime([392, 523, 659], 0.065);
  });
}
$('modal-primary').addEventListener('click', () => {
  audio.unlock();
  sendAction({ paused: 'resume', victory: 'next_level', gameover: 'restart' }[game.state]);
});
stagePicker.replaceChildren(...STAGES.map((stage, index) => {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = (index + 1) + ' · ' + stage.name;
  return option;
}));
stagePicker.addEventListener('change', () => sendAction('select_level', Number(stagePicker.value) + 1));
modePicker.addEventListener('change', () => sendAction('select_mode', modePicker.value));

window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.armed) sendAction('blast');
    else if (game.state === 'playing') sendAction('pause');
    else if (game.state === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button:not([hidden])')];
    const end = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === end || !modal.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') sendAction('pause');
});

export function init(THREE) {
  try {
    renderer = new Renderer(THREE, canvas, $('board-slot'), $('effects'));
    new ResizeObserver(() => renderer.resize()).observe(machine);
  } catch (error) {
    $('render-error').hidden = false;
    console.error('Unable to initialize the marble renderer.', error);
  }
  updateMute();
  update();
  requestAnimationFrame(frame);
}
bootstrapGameSdk('ball-match');
