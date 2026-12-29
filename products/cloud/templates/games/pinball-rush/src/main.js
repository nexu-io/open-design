import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BALLS_PER_TABLE, STEP, levels, physics } from './config.js';
import { PinballGame } from './game.js';
import { PinballRenderer } from './renderer.js';
import { PinballAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('table');
const selector = byId('stage');
const pauseButton = byId('pause');
const launchButton = byId('launch');
const continueButton = byId('continue');
const soundButton = byId('sound');
const renderer = new PinballRenderer(canvas);
const audio = new PinballAudio();
const storageSlot = 'pinball-rush-v2-best';
const format = new Intl.NumberFormat('en-US');
const pad = n => String(n).padStart(2, '0');
const pointers = new Map();
const heldCodes = new Set();
const leftCodes = ['ArrowLeft', 'KeyA'];
const rightCodes = ['ArrowRight', 'KeyD'];

let best = 0;
try { best = Math.max(0, Number(sdkStorage.getItem(storageSlot)) || 0); } catch { /* Storage can be disabled in embeds. */ }
let hudSignature = '';
let visiblePhase = '';
let visibleBallMode = '';
let clock = 0;

const game = new PinballGame(event => {
  renderer.event(event, game.level.palette);
  audio.play(event);
  if (event.points && game.score > best) {
    best = game.score;
    try { sdkStorage.setItem(storageSlot, String(best)); } catch { /* The session record still works. */ }
  }
});

function runSelfTests() {
  const fixture = new PinballGame();
  const results = {};
  const check = (name, pass, detail) => { results[name] = { pass: Boolean(pass), detail }; };
  const step = (count = 1) => { for (let i = 0; i < count; i++) fixture.advance(STEP); };

  const validTables = levels.length >= 8 && levels.length <= 12
    && new Set(levels.map(level => level.name)).size === levels.length
    && levels.every((level, i) => i === 0 || level.goal > levels[i - 1].goal);
  check('tableProgression', validTables, 'Distinct editable tables have increasing score goals.');

  fixture.start();
  fixture.launch();
  step(180);
  check('shooterLane', fixture.ball.mode === 'live' && fixture.ball.x < 330 && fixture.ball.vx < 0, 'The plunger transfers the chrome ball onto the upper playfield.');

  fixture.start();
  fixture.flip(0);
  step(17);
  check('independentFlippers', fixture.flippers[0].angle < 0 && fixture.flippers[1].angle === physics.restAngle, 'A left tap raises only the left flipper.');
  fixture.flippers[0].angle = physics.restAngle;
  Object.assign(fixture.ball, { mode: 'live', x: 139, y: 588, vx: 0, vy: 195 });
  step();
  check('flipperStrike', fixture.ball.vy < -250 && fixture.shots === 1, 'A moving flipper sends an incoming ball back upfield.');

  fixture.start();
  const bumper = fixture.bumpers[0];
  Object.assign(fixture.ball, { mode: 'live', x: bumper.x, y: bumper.y - bumper.radius - 7, vx: 0, vy: 170 });
  step();
  check('bumperScoring', fixture.score === 225 && fixture.ball.vy < 0 && bumper.flashUntil > fixture.time, 'A bumper awards points, rebounds the ball and lights its cap.');

  fixture.score = fixture.level.goal;
  step();
  const needsShot = fixture.phase === 'playing';
  fixture.shots = fixture.level.shots;
  step();
  const cleared = fixture.phase === 'victory';
  fixture.start(1);
  check('clearAndReset', needsShot && cleared && fixture.index === 1 && fixture.score === 0 && fixture.balls === BALLS_PER_TABLE && fixture.ball.mode === 'loaded', 'A clear requires both score and flipper shots. The next table reloads the shooter and resets the round.');

  fixture.pause();
  const tickAtPause = fixture.tick;
  step(8);
  const pausedTick = fixture.tick;
  fixture.resume();
  Object.assign(fixture.ball, { mode: 'live', x: 187, y: 605, vx: 0, vy: 700 });
  step(32);
  const reload = fixture.balls === 2 && fixture.ball.mode === 'loaded';
  fixture.balls = 1;
  Object.assign(fixture.ball, { mode: 'live', x: 187, y: 681, vx: 0, vy: 700 });
  step(2);
  check('pauseAndDrain', pausedTick === tickAtPause && fixture.tick > pausedTick && reload && fixture.phase === 'gameover' && fixture.balls === 0, 'Pause freezes ticks, drains reload the reserve and the final drain ends the round.');
  return results;
}

function releaseControls() {
  heldCodes.clear();
  pointers.clear();
  game.releaseInputs();
}

function start(index = game.index) {
  audio.unlock();
  releaseControls();
  renderer.clear();
  game.start(index);
  syncUI();
  return true;
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start':
      return game.phase === 'title' && start(request.level == null ? game.index : Number(request.level) - 1);
    case 'restart':
      return start();
    case 'pause':
      if (!game.pause()) return false;
      releaseControls();
      syncUI();
      return true;
    case 'resume':
      if (!game.resume()) return false;
      audio.unlock();
      syncUI();
      return true;
    case 'next_level':
      return game.phase === 'victory' && game.index < levels.length - 1 && start(game.index + 1);
    case 'select_level':
      if (game.phase !== 'title' || !Number.isInteger(request.level) || request.level < 1 || request.level > levels.length) return false;
      selectTable(request.level - 1);
      return true;
    case 'launch':
      audio.unlock();
      return game.launch();
    case 'left':
    case 'flip_left':
      return game.flip(0, request.pressed !== false, request.pressed === undefined);
    case 'right':
    case 'flip_right':
      return game.flip(1, request.pressed !== false, request.pressed === undefined);
    case 'flip':
      return ['left', 'right'].includes(request.side) && game.flip(request.side === 'left' ? 0 : 1, request.pressed !== false, request.pressed === undefined);
    default:
      return false;
  }
}

const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
window.__omGame = {
  getState() {
    const phase = phases[game.phase] || game.phase;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x: game.ball.x, z: game.ball.y } }, phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    return { score: game.score, level: game.index + 1, tick: game.tick, balls: game.balls, combo: game.combo, hits: game.hits, goal: game.level.goal, shots: game.shots, shotGoal: game.level.shots, best };
  },
  sendAction,
  runSelfTests,
};

function selectTable(index) {
  game.select(index);
  renderer.clear();
  syncUI();
}

function syncUI() {
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const last = game.index === levels.length - 1;
  if (visiblePhase !== game.phase || visibleBallMode !== game.ball.mode) {
    const active = document.activeElement;
    byId('title-screen').hidden = !title;
    byId('hud').hidden = title;
    pauseButton.style.visibility = playing ? '' : 'hidden';
    launchButton.hidden = !playing || game.ball.mode !== 'loaded';
    byId('flip-hint').hidden = !playing;
    byId('status-screen').hidden = title || playing;
    if (!title && !playing) {
      byId('status-kicker').textContent = `TABLE ${pad(game.index + 1)} / ${pad(levels.length)}`;
      byId('status-title').textContent = paused ? 'Paused' : won ? (last ? 'Circuit clear' : 'Table clear') : 'Game over';
      byId('status-detail').textContent = `${game.level.name} · ${format.format(game.score)} points`;
      continueButton.textContent = paused ? 'RESUME' : won && !last ? 'NEXT TABLE' : 'PLAY AGAIN';
      if (visiblePhase !== game.phase) continueButton.focus({ preventScroll: true });
    } else if (title && visiblePhase) {
      byId('play').focus({ preventScroll: true });
    } else if (playing && !launchButton.hidden && visiblePhase !== game.phase && active?.tagName === 'BUTTON') {
      launchButton.focus({ preventScroll: true });
    } else if (active === launchButton && launchButton.hidden) {
      launchButton.blur();
    }
    visiblePhase = game.phase;
    visibleBallMode = game.ball.mode;
  }

  const signature = [game.index, game.score, game.balls, game.shots, best].join('/');
  if (signature === hudSignature) return;
  hudSignature = signature;
  selector.value = String(game.index);
  byId('best').textContent = format.format(best);
  byId('score').textContent = format.format(game.score);
  byId('stage-label').textContent = `TABLE ${pad(game.index + 1)} · GOAL`;
  byId('goal').textContent = format.format(game.level.goal);
  const shotLabel = byId('shots');
  shotLabel.textContent = `FLIP SHOTS ${Math.min(game.shots, game.level.shots)}/${game.level.shots}`;
  shotLabel.dataset.met = String(game.shots >= game.level.shots);
  byId('progress').value = Math.min(100, game.score * 100 / game.level.goal);
  byId('balls').setAttribute('aria-label', `${game.balls} ${game.balls === 1 ? 'ball' : 'balls'} remaining`);
  [...byId('balls').children].forEach((dot, i) => dot.classList.toggle('spent', i >= game.balls));
}

for (const [index, level] of levels.entries()) selector.add(new Option(`${pad(index + 1)} · ${level.name}`, index));
selector.addEventListener('change', () => selectTable(Number(selector.value)));
byId('previous').onclick = () => selectTable((game.index + levels.length - 1) % levels.length);
byId('next').onclick = () => selectTable((game.index + 1) % levels.length);
byId('play').onclick = () => sendAction('start');
pauseButton.onclick = () => sendAction('pause');
launchButton.onclick = () => sendAction('launch');
continueButton.onclick = () => sendAction(game.phase === 'paused' ? 'resume' : game.phase === 'victory' && game.index < levels.length - 1 ? 'next_level' : 'restart');
byId('tables').onclick = () => { releaseControls(); selectTable(game.index); };
soundButton.onclick = () => {
  audio.setEnabled(!audio.enabled);
  if (audio.enabled) audio.unlock();
  soundButton.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  soundButton.setAttribute('aria-pressed', String(audio.enabled));
};

function refreshHold(side) {
  const codes = side === 0 ? leftCodes : rightCodes;
  const active = codes.some(code => heldCodes.has(code)) || [...pointers.values()].includes(side);
  game.flip(side, active, false);
}

function pointerSide(event) {
  const rect = canvas.getBoundingClientRect();
  return event.clientX - rect.left < rect.width / 2 ? 0 : 1;
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  if (game.ball.mode === 'loaded') {
    sendAction('launch');
    return;
  }
  const side = pointerSide(event);
  canvas.setPointerCapture(event.pointerId);
  game.flip(side);
  pointers.set(event.pointerId, side);
  refreshHold(side);
});
canvas.addEventListener('pointermove', event => {
  const previous = pointers.get(event.pointerId);
  if (previous === undefined) return;
  const next = pointerSide(event);
  if (next === previous) return;
  pointers.set(event.pointerId, next);
  refreshHold(previous);
  game.flip(next);
  refreshHold(next);
});
function endPointer(event) {
  const side = pointers.get(event.pointerId);
  if (side === undefined) return;
  pointers.delete(event.pointerId);
  refreshHold(side);
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, endPointer);

window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing') return;
  if (event.code === 'Space' && game.ball.mode === 'loaded') {
    event.preventDefault();
    if (!event.repeat) sendAction('launch');
    return;
  }
  const side = leftCodes.includes(event.code) ? 0 : rightCodes.includes(event.code) ? 1 : -1;
  if (side < 0) return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  game.flip(side);
  heldCodes.add(event.code);
  refreshHold(side);
});
window.addEventListener('keyup', event => {
  if (!heldCodes.delete(event.code)) return;
  refreshHold(leftCodes.includes(event.code) ? 0 : 1);
});
window.addEventListener('blur', releaseControls);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

let lastTime;
function frame(now) {
  const dt = lastTime === undefined ? 0 : Math.min(Math.max((now - lastTime) / 1000, 0), .05);
  lastTime = now;
  clock += dt;
  game.advance(dt);
  syncUI();
  renderer.draw(game, clock, dt);
  requestAnimationFrame(frame);
}
syncUI();
requestAnimationFrame(frame);
bootstrapGameSdk('pinball-rush');
