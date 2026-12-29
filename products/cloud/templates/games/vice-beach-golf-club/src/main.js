import { bootstrapGameSdk } from './sdk.js';
import { CLUBS, LEVELS, RIVALS, SHOTS, SWING, WORLD } from './config.js';
import { GolfGame, clamp, distance, medal, shotPoint, terrain } from './game.js';
import { GolfRenderer } from './renderer.js';
import { GolfAudio } from './audio.js';

const byId = id => document.getElementById(id);
const cabinet = document.querySelector('.cabinet');
const canvas = byId('course');
const title = byId('title-screen');
const match = byId('match');
const layer = byId('dialog-layer');
const dialogPrimary = byId('dialog-primary');
const swing = byId('swing');
const stage = byId('stage');
const pause = byId('pause');
const sound = byId('sound');
const preview = byId('preview');
const game = new GolfGame();
const renderer = new GolfRenderer(canvas);
const audio = new GolfAudio();
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const clubButtons = [...document.querySelectorAll('.club-arrow')];
const held = new Set();
const aimKeys = { ArrowLeft: -1, ArrowUp: -1, a: -1, w: -1, ArrowRight: 1, ArrowDown: 1, d: 1, s: 1 };
const fixedStep = 1 / 120;
let lastTime = null;
let accumulated = 0;
let lastDialog = '';
let aimPointer = null;
let swingPointer = null;
let keyboardSwing = false;

function display(id, value) {
  const node = byId(id);
  if (node.textContent !== String(value)) node.textContent = value;
}
const holeNumber = number => String(number).padStart(2, '0');
const relative = number => number === 0 ? 'E' : number > 0 ? '+' + number : '−' + Math.abs(number);

for (const hole of LEVELS) {
  stage.add(new Option(holeNumber(hole.number) + '  ' + hole.name + ' · Par ' + hole.par, hole.number));
}

function state() {
  const result = game.phase === 'victory' ? 'win' : game.phase === 'gameover' ? 'loss' : null;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.ball.x, z: game.ball.z } },
    phase: result ?? (game.phase === 'title' ? 'ready' : game.phase),
    result,
  };
}

function stats() {
  return {
    score: game.score, level: game.hole.number, tick: game.tick, strokes: game.strokes,
    par: game.hole.par, holesCompleted: game.card.length, penalties: game.penalties,
    combo: game.cleanStreak, distance: Math.round(distance(game.ball, game.hole.pin) * WORLD.yards),
  };
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.action;
  if (name === 'sound') {
    const muted = audio.toggle();
    sound.setAttribute('aria-pressed', String(muted));
    sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    display('sound', muted ? 'Sound off' : 'Sound on');
    return true;
  }
  if (!game.action(action)) return false;
  if (['start', 'restart', 'pause', 'resume', 'menu', 'next_level'].includes(name)) {
    held.clear();
    keyboardSwing = false;
    aimPointer = null;
    swingPointer = null;
  }
  refreshScreen();
  return true;
}

// Tests use fresh simulations so the live round, clocks and effects remain intact.
function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  }
  function settle(test) {
    for (let i = 0; i < 480 && test.motion; i++) test.step(fixedStep);
  }
  check('nine_holes', 'All nine tees and cups are on playable turf.', () =>
    LEVELS.length === 9 && LEVELS.every(hole =>
      terrain(hole, hole.tee.x, hole.tee.z) === 'fairway' && terrain(hole, hole.pin.x, hole.pin.z) === 'green'));
  check('clock_and_pause', 'Only playing simulation steps advance the clock.', () => {
    const test = new GolfGame();
    test.step(.01);
    if (test.tick !== 0) return false;
    test.action('start');
    test.step(.01);
    test.action('pause');
    test.step(.01);
    test.action('resume');
    test.step(.01);
    return test.tick === 2;
  });
  check('power_timing', 'Releasing in the gold zone records a clean strike and moves the ball.', () => {
    const test = new GolfGame();
    test.action('start');
    test.action('charge');
    test.step(test.gold * SWING.rise);
    test.action('release');
    settle(test);
    return test.strokes === 1 && test.cleanStreak === 1 && distance(test.ball, test.hole.tee) > 100;
  });
  check('water_drop', 'Water adds one stroke and restores the ball to its previous lie.', () => {
    const test = new GolfGame();
    test.action('start');
    test.action({ action: 'aim', angle: -Math.PI / 2 });
    test.action('swing');
    settle(test);
    return test.strokes === 2 && test.penalties === 1 && distance(test.ball, test.hole.tee) === 0;
  });
  check('curve_and_preview', 'Draw and fade bend in opposite directions and leave the ball untouched.', () => {
    const test = new GolfGame();
    test.action('start');
    test.action({ action: 'aim', angle: 0 });
    const end = () => {
      const plan = test.plan(.76);
      return shotPoint(plan, plan.flight + plan.roll).z;
    };
    const straight = end();
    test.action('shot_type');
    const draw = end();
    test.action('shot_type');
    return draw < straight && end() > straight && test.strokes === 0;
  });
  check('complete_tour', 'Guided shots finish every hole and produce a winning nine-hole scorecard.', () => {
    const test = new GolfGame();
    test.action('start');
    for (let hole = 0; hole < LEVELS.length; hole++) {
      if (test.level !== hole) return false;
      while (!test.complete && test.strokes < test.hole.par + SWING.maxOverPar) {
        test.action('swing');
        settle(test);
      }
      if (!test.complete || test.card.at(-1).pickedUp || !test.action('next_level')) return false;
    }
    return test.phase === 'victory' && test.card.length === 9;
  });
  check('practice_result', 'Over-par practice records a loss and restart clears the card.', () => {
    const test = new GolfGame();
    test.action({ action: 'stage', level: 3 });
    test.action('start');
    test.strokes = test.hole.par + 1;
    test.finish();
    test.action('next_level');
    if (test.phase !== 'gameover' || test.score !== 1) return false;
    test.action('restart');
    return test.phase === 'playing' && test.level === 2 && test.strokes === 0 && test.card.length === 0;
  });
  return results;
}

window.__omGame = { getState: state, getStats: stats, sendAction, runSelfTests };

function leaderboard() {
  const signature = game.mode + '|' + game.card.map(row => row.strokes).join(',');
  const container = byId('rivals');
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  const ranks = game.mode === 'tour'
    ? [{ name: 'You', color: '#fff3d3', score: game.score }, ...RIVALS.map((rival, index) => ({ ...rival, score: game.rivalScore(index) }))]
    : [{ name: 'Practice', color: '#fff3d3', score: game.score }];
  container.replaceChildren(...ranks.map(rank => {
    const row = document.createElement('div');
    row.className = 'rival-line';
    row.style.setProperty('--rival', rank.color);
    const dot = document.createElement('i');
    const name = document.createElement('span');
    const score = document.createElement('strong');
    name.textContent = rank.name;
    score.textContent = relative(rank.score);
    row.append(dot, name, score);
    return row;
  }));
}

function scorecard() {
  const table = document.createElement('table');
  table.className = 'card-table';
  table.setAttribute('aria-label', 'Round scorecard');
  const head = table.createTHead().insertRow();
  const body = table.createTBody();
  const recent = game.card.slice(-9);
  const latest = recent.at(-1);
  const ranks = [{ name: 'You', score: game.score, strokes: latest.strokes, player: true }];
  if (game.mode === 'tour') {
    RIVALS.forEach((rival, i) => ranks.push({
      name: rival.name, score: game.rivalScore(i), strokes: rival.strokes[latest.level], rival,
    }));
  }
  ranks.sort((a, b) => a.score - b.score);
  for (const label of ['Player', ...recent.map(row => holeNumber(row.level + 1)), 'Total']) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    head.append(cell);
  }
  for (const rank of ranks) {
    const row = body.insertRow();
    row.classList.toggle('player-row', Boolean(rank.player));
    row.insertCell().textContent = rank.name;
    for (const hole of recent) row.insertCell().textContent = rank.player ? hole.strokes : rank.rival.strokes[hole.level];
    row.insertCell().textContent = relative(rank.score);
  }
  byId('card').replaceChildren(table);
}

function updateDialog(kind) {
  if (lastDialog === kind) return;
  const wasOpen = Boolean(lastDialog);
  lastDialog = kind;
  layer.hidden = !kind;
  title.inert = match.inert = document.querySelector('.bottom-strip').inert = Boolean(kind);
  if (!kind) {
    if (wasOpen) {
      if (game.phase === 'title') byId('play').focus({ preventScroll: true });
      else canvas.focus({ preventScroll: true });
    }
    return;
  }

  byId('card').replaceChildren();
  if (kind === 'paused') {
    display('dialog-label', 'CLUBHOUSE');
    display('dialog-title', 'Round paused');
    display('dialog-detail', 'Your ball will be where you left it.');
    dialogPrimary.dataset.action = 'resume';
    dialogPrimary.textContent = 'Resume';
  } else if (kind === 'hole') {
    const pickedUp = game.card.at(-1).pickedUp;
    display('dialog-label', 'HOLE ' + holeNumber(game.hole.number) + ' COMPLETE');
    display('dialog-title', pickedUp ? 'Stroke limit' : medal(game.strokes, game.hole.par));
    display('dialog-detail', game.strokes + ' strokes · Par ' + game.hole.par);
    dialogPrimary.dataset.action = 'next_level';
    dialogPrimary.textContent = game.mode === 'tour' && game.level < LEVELS.length - 1 ? 'Next hole' : 'See result';
    scorecard();
  } else {
    const best = Math.min(...RIVALS.map((_, index) => game.rivalScore(index)));
    const won = kind === 'victory';
    display('dialog-label', game.mode === 'tour' ? 'COASTAL TOUR RESULTS' : 'PRACTICE RESULTS');
    display('dialog-title', game.mode === 'practice' ? (won ? 'Par or better' : 'Over par')
      : won ? (game.score === best ? 'Shared first' : 'Tour champion') : 'Round complete');
    display('dialog-detail', game.mode === 'practice' ? 'Hole score ' + relative(game.score)
      : 'Your round ' + relative(game.score) + ' · Best rival ' + relative(best));
    dialogPrimary.dataset.action = 'restart';
    dialogPrimary.textContent = 'Play again';
    scorecard();
  }
  dialogPrimary.focus({ preventScroll: true });
}

function refreshScreen() {
  const ready = game.phase === 'title';
  cabinet.dataset.screen = game.phase;
  title.hidden = !ready;
  match.hidden = ready;
  pause.hidden = game.phase !== 'playing' || game.complete;
  if (ready) {
    for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode));
    stage.value = String(game.selected + 1);
    display('cover-course', game.hole.name);
    display('cover-number', holeNumber(game.hole.number));
  }
  const modal = game.phase === 'paused' || game.phase === 'victory' || game.phase === 'gameover' ? game.phase :
    game.complete && game.rivalTime > .62 ? 'hole' : '';
  updateDialog(modal);
  if (ready) return;
  byId('shot-dock').hidden = game.complete;
  display('hole-number', holeNumber(game.hole.number));
  display('round-label', game.mode === 'tour' ? 'COASTAL TOUR' : 'PRACTICE');
  display('hole-name', game.hole.name);
  display('hole-par', 'Par ' + game.hole.par + ' · ' + game.hole.yards + ' yd');
  display('strokes', game.strokes);
  display('distance', stats().distance + ' yd');
  const [x, z] = game.hole.wind;
  const windAngle = Math.atan2(z, x);
  const arrow = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'][(Math.round(windAngle / (Math.PI / 4)) + 8) % 8];
  display('wind', arrow + ' ' + Math.round(Math.hypot(x, z) * .36) + ' mph');
  leaderboard();

  const putt = game.club === CLUBS.length - 1;
  display('lie', game.lie.toUpperCase());
  display('club', CLUBS[game.club].name);
  display('shot-type', putt ? 'Putt' : SHOTS[game.style].name);
  preview.setAttribute('aria-pressed', String(game.preview));
  display('meter-label', putt ? 'PUTT POWER' : 'SWING POWER');
  display('power-label', Math.round((game.meter ?? game.gold) * 100) + (game.charging ? '%' : '% TARGET'));
  const min = clamp(game.gold - SWING.goldWidth, 0, 1);
  const max = clamp(game.gold + SWING.goldWidth, 0, 1);
  byId('sweet-spot').style.left = (min * 100) + '%';
  byId('sweet-spot').style.width = ((max - min) * 100) + '%';
  byId('meter-needle').style.left = 'calc(' + ((game.meter ?? 0) * 100) + '% - 1px)';
  byId('meter-fill').style.width = ((game.meter ?? 0) * 100) + '%';
  swing.disabled = !game.canSwing;
  for (const button of clubButtons) button.disabled = !game.canSwing || game.charging;
  byId('shot-type').disabled = !game.canSwing || game.charging || putt;
  preview.disabled = !game.canSwing;
  display('hint', game.motion ? (game.hint || (putt ? 'On the roll' : 'Ball in play')) :
    (game.hint || (putt ? 'Aim at the cup and release in gold' : 'Drag to aim · release in gold')));
}

function userAction(action) {
  audio.unlock();
  return sendAction(action);
}

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', event => {
  if (!game.canSwing || aimPointer !== null || event.button !== 0) return;
  aimPointer = event.pointerId;
  canvas.setPointerCapture(aimPointer);
  aimAt(event);
});
function aimAt(event) {
  const bounds = canvas.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width * WORLD.width;
  const z = (event.clientY - bounds.top) / bounds.height * WORLD.height;
  if (distance(game.ball, { x, z }) >= 5) sendAction({ action: 'aim', x, z });
}
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === aimPointer) aimAt(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId !== aimPointer) return;
    if (type === 'pointerup') aimAt(event);
    aimPointer = null;
  });
}
canvas.addEventListener('wheel', event => {
  if (!game.canSwing || !event.deltaY) return;
  event.preventDefault();
  userAction(event.deltaY > 0 ? 'club_next' : 'club_prev');
}, { passive: false });

swing.addEventListener('pointerdown', event => {
  if (event.button !== 0 || swingPointer !== null || !userAction('charge')) return;
  event.preventDefault();
  swingPointer = event.pointerId;
  swing.setPointerCapture(swingPointer);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  swing.addEventListener(type, event => {
    if (event.pointerId !== swingPointer) return;
    swingPointer = null;
    sendAction(type === 'pointerup' ? 'release' : 'cancel_swing');
  });
}
swing.addEventListener('click', event => {
  if (event.detail === 0) userAction('swing');
});

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  if (button.dataset.mode) userAction({ action: 'mode', mode: button.dataset.mode });
  else if (button.dataset.action) userAction(button.dataset.action);
});
stage.addEventListener('change', () => userAction({ action: 'stage', level: Number(stage.value) }));

document.addEventListener('keydown', event => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.ctrlKey || event.altKey || event.metaKey || event.target === stage) return;
  if (key === 'Tab' && !layer.hidden) {
    const buttons = [...layer.querySelectorAll('button')];
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
    return;
  }
  if (key === 'Escape' && !event.repeat && !game.complete) {
    if (game.phase === 'paused' || game.phase === 'playing') userAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (key === 'r' && !event.repeat && game.phase !== 'title') {
    userAction('restart');
    return;
  }
  if (game.phase !== 'playing' || game.complete) return;

  if (Object.hasOwn(aimKeys, key)) {
    event.preventDefault();
    held.add(key);
  }
  if (key === ' ') {
    if (event.target !== swing && event.target.matches?.('button:focus-visible')) return;
    event.preventDefault();
    if (!event.repeat && swingPointer === null) keyboardSwing = userAction('charge');
  }
  if (event.repeat) return;
  const action = { q: 'club_prev', e: 'club_next', f: 'shot_type' }[key];
  if (action) userAction(action);
  if (key === 'Shift') sendAction({ action: 'preview', active: true });
});

document.addEventListener('keyup', event => {
  held.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key);
  if (event.key === 'Shift') sendAction({ action: 'preview', active: false });
  if (event.key === ' ' && keyboardSwing) {
    event.preventDefault();
    keyboardSwing = false;
    sendAction('release');
  }
});
window.addEventListener('blur', () => {
  held.clear();
  keyboardSwing = false;
  swingPointer = null;
  aimPointer = null;
  sendAction('cancel_swing');
  sendAction({ action: 'preview', active: false });
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing' && !game.complete) sendAction('pause');
});

function frame(now) {
  const dt = lastTime === null ? 0 : clamp((now - lastTime) / 1000, 0, .05);
  lastTime = now;
  accumulated += dt;
  const direction = Math.sign([...held].reduce((sum, key) => sum + aimKeys[key], 0));
  while (accumulated >= fixedStep) {
    if (direction && game.canSwing) game.action({ action: 'aim', angle: game.angle + direction * fixedStep * 1.46 });
    game.step(fixedStep);
    accumulated -= fixedStep;
  }
  for (const event of game.events.splice(0)) {
    renderer.event(event);
    audio.play(event);
  }
  renderer.render(game, game.phase === 'paused' ? 0 : dt);
  refreshScreen();
  requestAnimationFrame(frame);
}

refreshScreen();
renderer.render(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('vice-beach-golf-club');
