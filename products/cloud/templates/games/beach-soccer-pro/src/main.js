import { bootstrapGameSdk } from './sdk.js';
import { PITCH, STAGES, VIEW, clamp } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { BeachAudio } from './audio.js';

const $ = id => document.getElementById(id);
const canvas = $('pitch');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new BeachAudio();
const modes = [...document.querySelectorAll('[data-mode]')];
const labels = {
  blocked: 'BLOCKED', saved: 'SAVED', wide: 'WIDE', woodwork: 'OFF THE POST', goal: 'GOAL!',
};
const screens = {
  paused: ['ON THE BEACH', 'PAUSED', 'Pick up where you left off.', 'Resume', 'resume'],
  gameover: ['FULL TIME', 'OUT OF SHOTS', '', 'Try again', 'restart'],
  victory: ['FULL TIME', 'STAGE CLEAR', '', 'Next fixture', 'next_level'],
};

let pointer = null;
let lastScreen;
let lastResult;
let lastReplay = false;
let previousTime = 0;
let accumulated = 0;
let hudKey = '';
const tick = 1 / 120;

function refreshTitle() {
  $('fixture-count').textContent = `${String(game.selected + 1).padStart(2, '0')} / 08`;
  $('fixture-name').textContent = game.stage.name;
  $('venue-name').textContent = game.stage.name;
  $('previous').disabled = game.selected === 0;
  $('next').disabled = game.selected === STAGES.length - 1;
  modes.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode)));
}

function refreshScreen() {
  if (lastScreen === game.state) return;
  const state = game.state;
  const from = lastScreen;
  lastScreen = state;
  $('title').hidden = state !== 'title';
  $('match').hidden = state === 'title';
  $('pause').hidden = state !== 'playing';
  $('overlay').hidden = !screens[state];
  $('actions').hidden = state !== 'playing';
  $('hint').hidden = state !== 'playing';
  if (!screens[state]) {
    if (state === 'playing' && from) canvas.focus({ preventScroll: true });
    if (state === 'title' && from) document.querySelector('.play').focus({ preventScroll: true });
    return;
  }
  let [kicker, title, copy, primary, action] = screens[state];
  if (state === 'victory' || state === 'gameover') {
    copy = `${game.goals} of ${game.goalTarget} goals · ${game.score} points`;
  }
  if (state === 'victory' && (game.mode === 'quick' || game.level === STAGES.length - 1)) {
    title = game.mode === 'cup' ? 'CUP CHAMPION' : 'MATCH WON';
    kicker = game.mode === 'cup' ? 'THE BEACH CUP' : 'FULL TIME';
    primary = 'Play again';
    action = 'restart';
  }
  $('result-kicker').textContent = kicker;
  $('result-title').textContent = title;
  $('result-copy').textContent = copy;
  $('result-primary').textContent = primary;
  $('result-primary').dataset.action = action;
  $('result-restart').hidden = action === 'restart';
  $('result-primary').focus({ preventScroll: true });
}

function refreshHud() {
  if (game.state === 'title') return;
  const stats = game.stats();
  const volley = game.volley > 0;
  const key = [game.state, game.phase, game.level, game.mode, stats.score, stats.goals,
    stats.shots, game.passed, volley, Boolean(pointer)].join('|');
  if (hudKey !== key) {
    hudKey = key;
    $('match-stage').textContent = game.mode === 'cup' ? `CUP · ${stats.level} / ${STAGES.length}` : 'QUICK PLAY';
    $('rival').textContent = game.stage.rival;
    $('goals').textContent = `${stats.goals} / ${stats.target}`;
    $('attempts').textContent = stats.remaining;
    $('points').textContent = stats.score;
    $('pass').disabled = game.state !== 'playing' || game.phase !== 'ready' || game.passed;
    $('shoot').disabled = game.state !== 'playing' || game.phase !== 'ready';
    $('shoot').firstChild.nodeValue = volley ? 'VOLLEY ' : 'SHOOT ';
    $('hint').textContent = {
      ready: volley ? 'Shoot now for a bicycle kick' : pointer ? 'Release to shoot' : 'Tap the net or swipe to shoot',
      pass: 'Set up the return shot',
      shot: 'Shot in flight',
      result: ' ',
    }[game.phase];
    $('hint').hidden = game.state !== 'playing' || game.phase === 'result';
  }
  const result = game.phase === 'result' && game.state === 'playing' ? game.result : null;
  const replay = Boolean(result && game.replay && game.elapsed < .99);
  if (lastResult !== result || lastReplay !== replay) {
    $('callout').hidden = !result;
    if (result) {
      const title = replay ? 'INSTANT REPLAY' : labels[result.type];
      const detail = result.type === 'goal'
        ? `${result.corner ? 'TOP CORNER' : result.volley ? 'BICYCLE KICK' : result.curved ? 'BANANA SHOT' : 'ON TARGET'}  +${result.points}`
        : 'TRY ANOTHER ANGLE';
      $('callout-title').textContent = title;
      $('callout-detail').textContent = detail;
      if (lastResult !== result) $('announcer').textContent = `${labels[result.type]} ${detail}`;
    }
    lastResult = result;
    lastReplay = replay;
  }
}

function clearPointer(restore = false) {
  if (!pointer) return;
  const current = pointer;
  pointer = null;
  if (restore) game.action('aim', current.original);
  if (canvas.hasPointerCapture(current.id)) canvas.releasePointerCapture(current.id);
}

function sendAction(input) {
  const options = typeof input === 'string' ? { action: input } : input;
  const action = options?.action ?? options?.type;
  if (action === 'mute') {
    const muted = audio.toggle();
    $('mute').setAttribute('aria-pressed', String(muted));
    $('mute').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    $('sound-label').textContent = muted ? 'Muted' : 'Sound';
    return true;
  }
  if (['start', 'restart', 'title', 'next_level', 'pause'].includes(action)) clearPointer(true);
  if (!game.action(action, options)) return false;
  if (['start', 'restart', 'title', 'next_level'].includes(action)) {
    renderer.clear();
    $('announcer').textContent = '';
  }
  if (game.state === 'title') refreshTitle();
  refreshScreen();
  refreshHud();
  return true;
}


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

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height,
  };
}

function aimFromPointer(end, gesture) {
  const dx = end.x - gesture.start.x;
  const dy = end.y - gesture.start.y;
  const distance = Math.hypot(dx, dy);
  const isSwipe = distance >= 30;
  const inNet = end.y >= VIEW.horizon - PITCH.bar - 26 && end.y <= VIEW.horizon + 32 &&
    Math.abs(end.x - VIEW.center) <= PITCH.goalHalf + 30;
  if (!isSwipe && !inNet) return null;
  const bend = (gesture.bendPoint.x - gesture.start.x) * dy - (gesture.bendPoint.y - gesture.start.y) * dx;
  const spin = isSwipe ? clamp((distance ? bend / distance : 0) / 50 + dx / 350, -1, 1) : 0;
  const power = isSwipe ? clamp(.44 + distance / 410, .53, 1) : .75;
  if (inNet) {
    return {
      x: (end.x - VIEW.center) / 226 - spin * .06,
      lift: (VIEW.horizon - end.y - 13 - (game.volley > 0 ? 9 : 0)) / 106,
      power, spin,
    };
  }
  return {
    x: clamp(dx / Math.max(132, Math.abs(dy) * .83), -.96, .96),
    lift: clamp(.44 - dy / 410, .23, game.volley > 0 ? .87 : .97),
    power, spin,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointer || game.state !== 'playing' || game.phase !== 'ready') return;
  audio.unlock();
  const start = canvasPoint(event);
  pointer = { id: event.pointerId, start, bendPoint: start, trail: [start], original: { ...game.aim } };
  canvas.setPointerCapture(event.pointerId);
  refreshHud();
});
canvas.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const end = canvasPoint(event);
  const last = pointer.trail.at(-1);
  if (Math.hypot(end.x - last.x, end.y - last.y) >= 8) pointer.trail.push(end);
  pointer.bendPoint = pointer.trail[Math.floor(pointer.trail.length / 2)];
  const aim = aimFromPointer(end, pointer);
  if (aim) game.action('aim', aim);
});
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  const aim = aimFromPointer(canvasPoint(event), pointer);
  clearPointer(!aim);
  if (aim) sendAction({ action: 'shoot', ...aim });
  refreshHud();
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id !== event.pointerId) return;
    clearPointer(true);
    refreshHud();
  });
}

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  if (button.dataset.action !== 'mute') audio.unlock();
  if (button.dataset.action) sendAction(button.dataset.action);
  if (button.dataset.mode) sendAction({ action: 'mode', mode: button.dataset.mode });
  if (button.id === 'previous' || button.id === 'next') {
    sendAction({ action: 'stage', level: game.selected + (button.id === 'next' ? 2 : 0) });
  }
});

document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key;
  if (key === 'Escape' || key.toLowerCase() === 'p') {
    if (!event.repeat) sendAction(game.state === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.state !== 'playing') return;
  const adjustments = {
    ArrowLeft: { x: game.aim.x - .10 }, ArrowRight: { x: game.aim.x + .10 },
    ArrowUp: { lift: game.aim.lift + .10 }, ArrowDown: { lift: game.aim.lift - .10 },
    q: { spin: game.aim.spin - .20 }, e: { spin: game.aim.spin + .20 },
  };
  if (Object.hasOwn(adjustments, key)) {
    event.preventDefault();
    sendAction({ action: 'aim', ...adjustments[key] });
    return;
  }
  if (event.repeat || (['Enter', ' '].includes(key) && event.target.closest?.('button'))) return;
  const action = { ' ': 'shoot', Enter: 'shoot', a: 'pass' }[key.toLowerCase()];
  if (action) {
    event.preventDefault();
    audio.unlock();
    sendAction(action);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previousTime ? clamp((now - previousTime) / 1000, 0, .05) : 0;
  previousTime = now;
  accumulated += dt;
  while (accumulated >= tick) {
    game.update(tick);
    accumulated -= tick;
  }
  for (const event of game.events.splice(0)) {
    renderer.event(event);
    audio.play(event);
  }
  renderer.render(game, game.state === 'paused' ? 0 : dt, Boolean(pointer));
  refreshScreen();
  refreshHud();
  requestAnimationFrame(frame);
}

refreshTitle();
refreshScreen();
renderer.render(game, 0, false);
requestAnimationFrame(frame);
bootstrapGameSdk('beach-soccer-pro');
