import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, PALETTE } from './config.js';
import { angleTo, BubbleGame, trace } from './game.js';
import { Renderer } from './renderer.js';
import { GroveAudio } from './audio.js';

const game = new BubbleGame();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const number = new Intl.NumberFormat('en');
const element = id => document.getElementById(id);

function getState() {
  const phase = phases[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: FIELD.shooterX, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    tick: game.tick,
    score: game.score,
    level: game.level + 1,
    shots: game.shots,
    fired: game.fired,
    bubbles: game.board.size,
    rescued: game.rescued,
    cubs: game.cubs,
    combo: game.combo,
  };
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

const canvas = element('scene');
const stage = element('stage');
const title = element('title');
const hud = element('hud');
const overlay = element('overlay');
const continueButton = element('continue');
const swapButton = element('swap');
const levelText = element('level');
const rescuedText = element('rescued');
const scoreText = element('score');
const shotsText = element('shots');
const renderer = new Renderer(canvas);
const audio = new GroveAudio();

let pointer = null;
let resultTime = 0;
let displayed = '';

LEVELS.forEach((level, index) => {
  const label = String(index + 1).padStart(2, '0') + '  ·  ' + level.name;
  stage.add(new Option(label, index));
});

function releasePointer() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
}

function begin(level) {
  releasePointer();
  game.start(level);
  stage.value = String(game.level);
  resultTime = 0;
}

function showStages() {
  releasePointer();
  game.phase = 'title';
  game.aiming = false;
  syncHud();
  element('play').focus();
}

function sendAction(action, payload) {
  const data = typeof action === 'string' ? { ...payload, type: action } : action;
  const type = data?.type ?? data?.action;
  if (!type) return false;
  const requested = Number(data.level ?? data.stage);
  const selected = Number.isInteger(requested) && requested >= 1 && requested <= LEVELS.length
    ? requested - 1 : Number(stage.value);
  const angle = Number.isFinite(data.angle) ? data.angle
    : Number.isFinite(data.x) && Number.isFinite(data.y) ? angleTo(data.x, data.y) : game.angle;
  let accepted = true;
  switch (type) {
    case 'start': begin(selected); break;
    case 'restart': begin(game.level); break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      releasePointer();
      game.aiming = false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.level >= LEVELS.length - 1) return false;
      begin(game.level + 1);
      break;
    case 'select_level':
    case 'select_stage':
      if (game.phase !== 'title' || !Number.isInteger(requested) || requested < 1 || requested > LEVELS.length) return false;
      game.level = selected;
      stage.value = String(selected);
      break;
    case 'aim': accepted = game.aim(angle); break;
    case 'fire':
    case 'shoot': accepted = game.shoot(angle); break;
    case 'swap': accepted = game.swap(); break;
    default: return false;
  }
  if (accepted) syncHud();
  return accepted;
}

function syncHud() {
  const showResult = game.phase === 'paused' || ((game.phase === 'victory' || game.phase === 'gameover') && resultTime >= .7);
  const signature = [game.phase, showResult, game.level, game.shots, game.rescued, game.score, game.swapped,
    Boolean(game.projectile), game.current, game.next].join('/');
  if (displayed === signature) return;
  displayed = signature;
  const onTitle = game.phase === 'title';
  title.hidden = !onTitle;
  hud.hidden = onTitle;
  overlay.hidden = !showResult;
  hud.inert = game.phase !== 'playing';
  levelText.textContent = String(game.level + 1).padStart(2, '0');
  rescuedText.textContent = game.rescued + ' / ' + game.cubs;
  scoreText.textContent = number.format(game.score);
  shotsText.textContent = game.shots;
  shotsText.parentElement.classList.toggle('low', game.shots <= 4);
  swapButton.disabled = Boolean(game.projectile) || game.swapped || game.current === game.next;
  if (!showResult) return;
  const victory = game.phase === 'victory';
  const paused = game.phase === 'paused';
  const last = game.level === LEVELS.length - 1;
  element('result-icon').textContent = paused ? 'Ⅱ' : victory ? '✦' : '◇';
  element('result-title').textContent = paused ? 'Take a breath' : victory ? (last ? 'Grove champion!' : 'Cubs rescued!') : 'Try another shot';
  element('result-copy').textContent = paused ? 'Your cubs can wait a moment.'
    : victory ? game.rescued + ' cubs safe · ' + number.format(game.score) + ' points' : game.reason;
  continueButton.textContent = paused ? 'Resume' : victory ? (last ? 'Stage select' : 'Next stage') : 'Retry';
  element('stages').hidden = victory && last;
  continueButton.focus();
}

function pointerAngle(event) {
  const rect = canvas.getBoundingClientRect();
  return angleTo((event.clientX - rect.left) * FIELD.width / rect.width,
    (event.clientY - rect.top) * FIELD.height / rect.height);
}

stage.addEventListener('change', () => { game.level = Number(stage.value); });
element('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
  canvas.focus();
});
element('pause').addEventListener('click', () => sendAction('pause'));
swapButton.addEventListener('click', () => {
  audio.unlock();
  sendAction('swap');
  canvas.focus();
});
element('stages').addEventListener('click', showStages);
continueButton.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'victory' && game.level === LEVELS.length - 1) {
    showStages();
    return;
  }
  sendAction(game.phase === 'paused' ? 'resume' : game.phase === 'victory' ? 'next_level' : 'restart');
  canvas.focus();
});

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointer !== null || !game.aim(pointerAngle(event))) return;
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  canvas.focus();
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) game.aim(pointerAngle(event));
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  game.shoot(pointerAngle(event));
  game.aiming = false;
  releasePointer();
});
function cancelAim(event) {
  if (event.pointerId !== pointer) return;
  pointer = null;
  game.aiming = false;
}
canvas.addEventListener('pointercancel', cancelAim);
canvas.addEventListener('lostpointercapture', cancelAim);

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    if (game.phase === 'playing') canvas.focus();
  }
  if (event.target !== canvas || game.phase !== 'playing') return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    game.aim(game.angle + (event.key === 'ArrowLeft' ? -.055 : .055));
  }
  if (!event.repeat && (event.code === 'Space' || event.key === 'Enter' || event.code === 'KeyX')) {
    event.preventDefault();
    audio.unlock();
    sendAction(event.code === 'KeyX' ? 'swap' : 'shoot');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

let lastTime = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - lastTime) / 1000, .034));
  lastTime = now;
  if (game.phase === 'playing') game.update(dt);
  if (game.phase === 'victory' || game.phase === 'gameover') resultTime += dt;
  for (const event of game.events.splice(0)) {
    renderer.react(event);
    audio.react(event);
  }
  renderer.draw(game, dt);
  syncHud();
  requestAnimationFrame(frame);
}
syncHud();
requestAnimationFrame(frame);

function runSelfTests() {
  const inspect = (pass, detail) => ({ pass: Boolean(pass), detail });
  const before = JSON.stringify([getState(), getStats()]);
  const sandbox = new BubbleGame();
  const fireAndSettle = (angle) => {
    const fired = sandbox.shoot(angle);
    for (let frame = 0; sandbox.projectile && frame < 100; frame++) sandbox.update(.025);
    return fired && !sandbox.projectile;
  };
  const validStages = LEVELS.every((stage, index) => {
    sandbox.start(index);
    return stage.rows.every((row, rowIndex) => row.length === FIELD.cols - rowIndex % 2 &&
      [...row].every(char => char === '.' || PALETTE[char.toLowerCase()])) && sandbox.cubs > 0 &&
      sandbox.shots === stage.shots;
  });
  sandbox.start(0);
  const bank = trace(sandbox.board, 1.14);
  const didBank = bank.segments.some(segment => segment.bounce &&
    (Math.abs(segment.toX - FIELD.left) < .00001 || Math.abs(segment.toX - FIELD.right) < .00001));
  const bankLanded = fireAndSettle(1.14) && sandbox.events.some(event => event.type === 'bounce');
  sandbox.start(0);
  const swapped = sandbox.swap() && sandbox.current === 'm' && sandbox.next === 'r' && !sandbox.swap();
  sandbox.start(0);
  const spot = trace(sandbox.board, .15).cell;
  const matched = fireAndSettle(.15) && sandbox.rescued > 0 && sandbox.score > 0;
  sandbox.update(.13);
  const mintAngles = Array.from({ length: 61 }, (_, index) => (index - 30) * .042);
  const mint = mintAngles.find(angle => trace(sandbox.board, angle).hit?.color === 'm');
  const win = matched && mint !== undefined && fireAndSettle(mint) && sandbox.phase === 'victory';
  sandbox.start(0);
  sandbox.shots = 1;
  const lost = fireAndSettle(-1.25) && sandbox.phase === 'gameover' && sandbox.shots === 0;
  sandbox.start(1);
  sandbox.phase = 'paused';
  const tick = sandbox.tick;
  sandbox.update(.025);
  const frozen = sandbox.tick === tick;
  sandbox.phase = 'playing';
  sandbox.update(.025);
  const state = getState();
  return {
    stages: inspect(validStages && LEVELS.length === 10, 'Ten authored grids have valid rows, colors, cubs and shot budgets.'),
    bank: inspect(didBank && bankLanded, 'Live and predicted paths reflect off the bamboo wall.'),
    swap: inspect(swapped, 'Current and next bubble swap once per shot.'),
    match: inspect(spot && matched, 'A three-bubble match scores and rescues a cub.'),
    win: inspect(win, 'Rescuing all cubs ends the stage in victory.'),
    loss: inspect(lost, 'An unresolved board loses when the last shot settles.'),
    bridge: inspect(frozen && sandbox.tick === tick + 1 && state.players[state.selfId]?.connected &&
      before === JSON.stringify([getState(), getStats()]), 'Only playing simulation advances the tick; the bridge reads live state.'),
  };
}
bootstrapGameSdk('panda-bubble-pop');
