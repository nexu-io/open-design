import { bootstrapGameSdk } from './sdk.js';
import { CANNON, FIELD, LEVELS, STEP, clamp } from './config.js';
import { aimFromDrag, Game } from './game.js';
import { Renderer } from './renderer.js';
import { CannonAudio } from './audio.js';

const byId = id => document.getElementById(id);
const cabinet = byId('cabinet');
const canvas = byId('field');
const stageSelect = byId('stage-select');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new CannonAudio();
const number = new Intl.NumberFormat('en');
let pointer = null;
let accumulator = 0;
let lastFrame = null;
let sceneTime = 0;

function updateText(id, content) {
  const element = byId(id);
  if (element.textContent !== String(content)) element.textContent = content;
}

function renderHud() {
  const stats = game.getStats();
  updateText('hud-stage', 'STAGE ' + String(stats.level).padStart(2, '0') + ' / ' + LEVELS.length);
  updateText('hud-name', game.level.name);
  updateText('hud-score', number.format(stats.score));
  updateText('hud-waves', stats.waves);
  const power = Math.round(game.power * 100) + '%';
  const fill = byId('power-fill');
  if (fill.style.width !== power) fill.style.width = power;
  const message = game.finish ? (game.remaining ? 'Out of waves' : 'Defenses cleared')
    : game.cooldown > 0 ? 'Volley in flight'
    : pointer?.moved ? 'Power ' + power
    : 'Pull back & release';
  updateText('aim-status', message);
}

function renderPhase(focus = false) {
  const previous = cabinet.dataset.phase;
  if (previous === game.phase && !focus) return;
  cabinet.dataset.phase = game.phase;
  const playing = game.phase === 'playing';
  const ready = game.phase === 'ready';
  byId('title').hidden = !ready;
  byId('hud').hidden = ready;
  byId('dock').hidden = !playing;
  byId('overlay').hidden = ready || playing;
  canvas.tabIndex = playing ? 0 : -1;
  stageSelect.value = String(game.stage + 1);
  if (ready || playing) {
    if (focus) (ready ? stageSelect : canvas).focus({ preventScroll: true });
    return;
  }

  const primary = byId('overlay-primary');
  const lastStage = game.stage === LEVELS.length - 1;
  updateText('overlay-stage', game.level.name);
  if (game.phase === 'paused') {
    updateText('overlay-title', 'Paused');
    updateText('overlay-detail', 'Your volley is on hold.');
    primary.textContent = 'RESUME';
    primary.dataset.action = 'resume';
  } else if (game.phase === 'win') {
    updateText('overlay-title', lastStage ? 'Fortress toppled!' : 'Stage cleared!');
    updateText('overlay-detail', number.format(game.score) + ' points · ' + game.bestCombo + ' best combo');
    primary.textContent = lastStage ? 'PLAY AGAIN' : 'NEXT STAGE';
    primary.dataset.action = lastStage ? 'restart' : 'next_level';
  } else {
    updateText('overlay-title', 'Out of waves');
    updateText('overlay-detail', game.remaining + ' defenses still standing. Aim through a boost gate for more firepower.');
    primary.textContent = 'TRY AGAIN';
    primary.dataset.action = 'restart';
  }
  primary.focus({ preventScroll: true });
}

function clearPointer(restoreAim = false) {
  if (!pointer) return;
  const { id, angle, power } = pointer;
  pointer = null;
  if (restoreAim) game.aim(angle, power);
  if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const resetsStage = ['start', 'restart', 'next_level', 'select_level', 'menu'].includes(type);
  if (type === 'pause' && game.phase === 'playing') clearPointer(true);
  const accepted = game.action(action);
  if (!accepted) return false;
  if (resetsStage) {
    clearPointer();
    renderer.reset();
  }
  if (resetsStage || type === 'pause' || type === 'resume') {
    accumulator = 0;
    renderPhase(type !== 'select_level');
  }
  renderHud();
  return true;
}

function runSelfTests() {
  const checks = {};
  const test = (name, detail, check) => {
    try {
      checks[name] = { pass: Boolean(check()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  };
  const advance = (sample, seconds) => {
    for (let frame = 0; frame < Math.round(seconds / STEP); frame++) sample.step(STEP);
  };

  test('bridgeState', 'Stable identity, coordinates and ready state', () => {
    const state = new Game().getState();
    const player = state.players[state.selfId];
    return state.selfId === 'player-1' && player.connected && player.x === CANNON.x && state.phase === 'ready' && state.result === null;
  });
  test('stageSelection', 'The campaign supports stage selection, progression and restart', () => {
    const sample = new Game();
    const count = LEVELS.length;
    return count >= 8 && count <= 12 && sample.action({ type: 'select_level', level: count - 1 }) &&
      sample.action('start') && sample.action('next_level') && sample.getStats().level === count &&
      !sample.action('next_level') && sample.action('restart') && sample.waves === LEVELS[count - 1].waves;
  });
  test('tickAndPause', 'Reading stats and pausing keep the simulation tick steady', () => {
    const sample = new Game();
    advance(sample, 0.1);
    if (sample.tick !== 0) return false;
    sample.action('start');
    advance(sample, 0.1);
    const tick = sample.getStats().tick;
    sample.action('pause');
    advance(sample, 0.1);
    if (!tick || sample.getStats().tick !== tick) return false;
    sample.action('resume');
    advance(sample, 0.1);
    return sample.getStats().tick === tick * 2;
  });
  test('dragAim', 'Pullback controls angle and power within playable bounds', () => {
    const left = aimFromDrag(60, 110);
    const right = aimFromDrag(-140, 220);
    return left.angle < 0 && right.angle > 0 && left.power < right.power && right.power === 1;
  });
  test('volleyAndGate', 'A wave consumes one charge and the gate splits and powers troopers', () => {
    const sample = new Game();
    sample.action('start');
    const before = sample.waves;
    if (!sample.action('fire') || sample.action('fire')) return false;
    advance(sample, 0.34);
    return sample.waves === before - 1 && sample.shots.some(shot => shot.copy && shot.multiplier === 2) &&
      sample.events.some(event => event.type === 'gate');
  });
  test('barrelChain', 'Exploding barrels damage nearby forts and create a scoring combo', () => {
    const sample = new Game();
    sample.load(2);
    const barrel = sample.targets.find(target => target.kind === 'barrel');
    const forts = sample.targets.filter(target => target.kind === 'fort');
    sample.damage(forts[0], 1, 1);
    sample.damage(barrel, 1, 2);
    return forts[0].hp === 0 && forts[1].hp === 1 && sample.score > 200 && sample.bestCombo >= 2;
  });
  test('roundResults', 'Clearing a stage and spending all waves produce the correct outcomes', () => {
    const sample = new Game();
    sample.action('start');
    sample.action('fire');
    advance(sample, 1.6);
    if (sample.getState().result !== 'win' || sample.getStats().score <= 0) return false;
    sample.action('restart');
    sample.aim(0.65, 0.24);
    for (let i = 0; i < sample.level.waves; i++) {
      sample.fire();
      advance(sample, 1.2);
    }
    advance(sample, 0.25);
    return sample.getState().result === 'loss';
  });
  return checks;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests
};

stageSelect.replaceChildren(...LEVELS.map((level, index) =>
  new Option(String(index + 1).padStart(2, '0') + '  ·  ' + level.name, String(index + 1))
));
stageSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageSelect.value) }));
cabinet.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  sendAction(button.dataset.action);
});
byId('sound').addEventListener('click', event => {
  const muted = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

function fieldPoint(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * FIELD.width / bounds.width,
    y: (event.clientY - bounds.top) * FIELD.height / bounds.height
  };
}

function drag(event) {
  if (pointer?.id !== event.pointerId) return;
  const { x, y } = fieldPoint(event);
  const dx = x - pointer.x;
  const dy = y - pointer.y;
  if (Math.hypot(dx, dy) < 6 && !pointer.moved) return;
  pointer.moved = true;
  const aim = aimFromDrag(dx, dy);
  game.aim(aim.angle, aim.power);
}

canvas.addEventListener('pointerdown', event => {
  if (pointer || event.button !== 0 || game.phase !== 'playing' || game.finish || game.cooldown) return;
  event.preventDefault();
  audio.unlock();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, ...fieldPoint(event), angle: game.angle, power: game.power, moved: false };
});
canvas.addEventListener('pointermove', drag);
canvas.addEventListener('pointerup', event => {
  if (pointer?.id !== event.pointerId) return;
  drag(event);
  clearPointer();
  sendAction('fire');
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) clearPointer(true);
  });
}

document.addEventListener('keydown', event => {
  if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    if (event.repeat) return;
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || event.target.closest('button, select') || event.altKey || event.ctrlKey || event.metaKey) return;
  const arrow = { ArrowLeft: [-0.035, 0], ArrowRight: [0.035, 0], ArrowUp: [0, 0.05], ArrowDown: [0, -0.05] }[event.code];
  if (arrow) {
    event.preventDefault();
    sendAction({ type: 'aim', angle: game.angle + arrow[0], power: game.power + arrow[1] });
  }
  if (event.code === 'Space') {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    sendAction('fire');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
renderHud();

function frame(now) {
  const dt = lastFrame === null ? 0 : clamp((now - lastFrame) / 1000, 0, 0.05);
  lastFrame = now;
  if (game.phase !== 'paused') sceneTime += dt;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= STEP && game.phase === 'playing') {
      game.step(STEP);
      accumulator -= STEP;
    }
  } else accumulator = 0;
  for (const event of game.events.splice(0)) {
    renderer.react(event);
    audio.play(event.type);
  }
  renderPhase();
  renderHud();
  renderer.draw(game, sceneTime, game.phase === 'paused' ? 0 : dt, pointer?.moved);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('human-cannon-blast');
