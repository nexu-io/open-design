import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BOARD as B, STAGES, STAGE_COUNT, STORAGE_SLOT, stageFor } from './config.js';
import { createGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createPinballAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const intro = byId('intro');
const overlay = byId('overlay');
const stageSelect = byId('stage');
const audio = createPinballAudio();
const names = new Intl.NumberFormat('en-US');
const STAGE_LABEL = number => String(number).padStart(2, '0');
const FIXED_DT = 1 / 120;
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let pointer = null;
let keyboardAngle = 0;
let paintedPhase = '';
let paintedLevel = 0;
let progress = { level: 1, best: 0, muted: false };
try {
  const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (saved && Number.isInteger(saved.level) && saved.level >= 1 && saved.level <= STAGE_COUNT) progress.level = saved.level;
  if (saved && Number.isFinite(saved.best) && saved.best >= 0) progress.best = saved.best;
  if (saved) progress.muted = saved.muted === true;
} catch {
  // Storage can be disabled for embedded or private sessions.
}

function save() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress)); } catch {
    // The current session can still track scores and progress in memory.
  }
}

const simulation = createGame((type, data) => {
  renderer.event(type, data);
  audio.event(type, data);
  if (type === 'victory' || type === 'gameover') {
    progress.best = Math.max(progress.best, game.score);
    if (type === 'victory') progress.level = Math.min(STAGE_COUNT, Math.max(progress.level, game.level + 1));
    save();
  }
});
const { game } = simulation;
const renderer = createRenderer(canvas, simulation);

function populateStages(selected = progress.level) {
  stageSelect.replaceChildren(...STAGES.map((stage, index) =>
    new Option(STAGE_LABEL(index + 1) + '  ·  ' + stage.name, index + 1)));
  const campaign = progress.level;
  if (campaign > STAGES.length) stageSelect.add(new Option('Continue at stage ' + names.format(campaign), campaign));
  if (selected > STAGES.length && selected !== campaign) stageSelect.add(new Option('Stage ' + names.format(selected), selected));
  stageSelect.value = String(selected);
  if (!stageSelect.value) stageSelect.value = '1';
}

function updateText(id, value) {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
}

function renderHud() {
  const title = game.phase === 'title';
  const modal = game.phase !== 'title' && game.phase !== 'playing';
  if (paintedPhase !== game.phase || paintedLevel !== game.level) {
    paintedPhase = game.phase;
    paintedLevel = game.level;
    intro.hidden = !title;
    byId('hud').hidden = title;
    overlay.hidden = !modal;
    byId('hud').inert = modal;
    canvas.inert = modal || title;
    updateText('mast-title', title ? 'PINBALL BRICKS' : stageFor(game.level).name.toUpperCase());
    updateText('mast-subtitle', title ? 'ARCADE SERIES' : 'STAGE ' + STAGE_LABEL(game.level) + ' / 2999');
    if (modal) {
      const paused = game.phase === 'paused';
      const won = game.phase === 'victory';
      const last = won && game.level === STAGE_COUNT;
      updateText('outcome-stage', 'STAGE ' + STAGE_LABEL(game.level));
      updateText('outcome', paused ? 'PAUSED' : last ? 'CAMPAIGN COMPLETE' : won ? 'STAGE CLEAR' : 'LINE BREACHED');
      updateText('outcome-detail', paused ? stageFor(game.level).name :
        won ? names.format(game.score) + ' points  ·  ' + game.streak + ' best combo' : 'Bricks reached the launch zone.');
      updateText('continue', paused ? 'RESUME' : won && !last ? 'NEXT STAGE' : 'RETRY');
      byId('retry').hidden = !paused;
      byId('continue').focus({ preventScroll: true });
    }
  }
  if (title) return;
  updateText('score', names.format(game.score));
  updateText('best', names.format(Math.max(progress.best, game.score)));
  updateText('bricks', String(game.targets - game.broken));
  updateText('ball-count', game.ballCount + ' BALLS');
  updateText('hint', game.layoutShift ? 'NEXT ROW INCOMING' : simulation.canAim() ? (game.relay ? 'AIM AT THE ROOF' : 'DRAG TO AIM') : 'VOLLEY ' + STAGE_LABEL(game.volley));
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action || typeof action !== 'object') return false;
  switch (action.type ?? action.action) {
    case 'start':
      pointer = null;
      keyboardAngle = 0;
      return simulation.start(action.level ?? Number(stageSelect.value));
    case 'restart': return simulation.start(game.level);
    case 'pause':
      pointer = null;
      return simulation.pause();
    case 'resume': return simulation.resume();
    case 'next_level':
      return game.phase === 'victory' && game.level < STAGE_COUNT && simulation.start(game.level + 1, game.score);
    case 'aim': return simulation.aimAt(action.x, action.y);
    case 'fire':
    case 'shoot':
      if ('x' in action || 'y' in action) simulation.aimAt(action.x, action.y);
      else if (!game.aim) simulation.aimAt(game.origin, B.ceiling);
      return simulation.fire();
    case 'cancel_aim': game.aim = null; return true;
    default: return false;
  }
}

function currentAction(type) {
  audio.unlock();
  const acted = sendAction(type);
  if (acted) {
    renderHud();
    if (game.phase === 'playing') canvas.focus({ preventScroll: true });
  }
}

function runSelfTests() {
  const tests = {};
  const check = (name, detail, verify) => {
    try { tests[name] = { pass: Boolean(verify()), detail }; } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  };
  // Isolated simulations leave the current round, effects, and saved progress intact.
  check('stage_data', 'Ten authored patterns and a deterministic campaign through stage 2,999.', () =>
    STAGES.length === 10 && STAGES.every(stage => [...stage.rows, ...stage.reserve].every(row => /^[.1-9+]{9}$/.test(row))) &&
    JSON.stringify(stageFor(STAGE_COUNT)) === JSON.stringify(stageFor(STAGE_COUNT)) &&
    stageFor(STAGE_COUNT).reserve.length >= 30 && stageFor(STAGE_COUNT).relay);
  check('aim_rail', 'Trajectory reflects from the cabinet wall.', () => {
    const test = createGame();
    test.start(1);
    return test.aimAt(400, 601) && test.guide()[1]?.type === 'rail' &&
      test.guide()[2]?.x < test.guide()[1].x;
  });
  check('stream_damage', 'A volley fires sequential balls and reduces brick health.', () => {
    const test = createGame();
    test.start(1);
    test.aimAt(200, 115);
    test.fire();
    test.update(FIXED_DT);
    if (test.game.pending !== 17 || test.game.balls.length !== 1) return false;
    for (let i = 0; i < 125; i++) test.update(FIXED_DT);
    return test.game.hits > 0 && test.game.score > 0;
  });
  check('roof_bank', 'Roof bounces award a banked hit when they reach a brick.', () => {
    const test = createGame();
    test.start(1);
    test.game.bricks = [{ x: 185, y: 150, hp: 2, color: 0 }];
    test.game.balls = [{ x: 200, y: 130, dx: 0, dy: -1, banked: false }];
    for (let i = 0; i < 20; i++) test.update(FIXED_DT);
    return test.game.banked === 1 && test.game.score === 3;
  });
  check('pause_clock', 'Simulation ticks stop on pause and resume on play.', () => {
    const test = createGame();
    test.start(1);
    test.update(FIXED_DT);
    test.pause();
    test.update(FIXED_DT);
    const pausedTick = test.game.tick;
    test.resume();
    test.update(FIXED_DT);
    return pausedTick === 1 && test.game.tick === 2;
  });
  check('clear_stage', 'Destroying the final brick sets victory.', () => {
    const test = createGame();
    test.start(1);
    test.game.bricks = [{ x: 185, y: 300, hp: 1, color: 0 }];
    test.game.reserve = [];
    test.aimAt(200, 115);
    test.fire();
    for (let i = 0; i < 100; i++) test.update(FIXED_DT);
    return test.game.phase === 'victory' && test.game.broken === 1;
  });
  check('danger_line', 'A returned volley advances bricks and a breach ends the stage.', () => {
    const test = createGame();
    test.start(1);
    test.game.bricks = [{ x: 32, y: 581, hp: 2, color: 0 }];
    test.game.reserve = [];
    test.game.balls = [{ x: 140, y: 639, dx: 0, dy: 1, banked: false }];
    test.update(FIXED_DT);
    return test.game.phase === 'gameover' && test.game.origin === 140;
  });
  return tests;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.origin, z: B.floor } },
    phase: PHASES[game.phase],
    result: game.phase === 'victory' ? 'win' : game.phase === 'gameover' ? 'loss' : null,
  }),
  getStats: () => ({
    score: game.score, level: game.level, tick: game.tick, balls: game.ballCount,
    volley: game.volley, hits: game.hits, bricks: game.targets - game.broken,
    broken: game.broken, combo: game.combo, banked: game.banked, best: Math.max(progress.best, game.score),
  }),
  sendAction,
  runSelfTests,
};

function aimFrom(event) {
  const rect = canvas.getBoundingClientRect();
  simulation.aimAt((event.clientX - rect.left) * B.width / rect.width, (event.clientY - rect.top) * B.height / rect.height);
}

canvas.addEventListener('pointerdown', event => {
  if (pointer !== null || event.button !== 0 || !simulation.canAim()) return;
  event.preventDefault();
  audio.unlock();
  canvas.focus({ preventScroll: true });
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  aimFrom(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer) aimFrom(event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  pointer = null;
  aimFrom(event);
  simulation.fire();
});
for (const type of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(type, event => {
  if (event.pointerId !== pointer) return;
  pointer = null;
  game.aim = null;
});
canvas.addEventListener('keydown', event => {
  if (['ArrowLeft', 'ArrowRight', ' ', 'Enter'].includes(event.key)) event.preventDefault();
  if (!simulation.canAim()) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    keyboardAngle = Math.max(-1.38, Math.min(1.38, keyboardAngle + (event.key === 'ArrowLeft' ? -.06 : .06)));
    simulation.aimAt(game.origin + Math.tan(keyboardAngle) * 240, B.floor - 240);
  }
  if (event.key === ' ' || event.key === 'Enter') currentAction('fire');
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && game.phase === 'playing') currentAction('pause');
  else if (event.key === 'Escape' && game.phase === 'paused') currentAction('resume');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pointer = null;
    if (game.phase === 'playing') simulation.pause();
  }
});
byId('play').addEventListener('click', () => currentAction('start'));
byId('pause').addEventListener('click', () => currentAction('pause'));
byId('retry').addEventListener('click', () => currentAction('restart'));
byId('continue').addEventListener('click', () => {
  const action = game.phase === 'paused' ? 'resume' :
    game.phase === 'victory' && game.level < STAGE_COUNT ? 'next_level' : 'restart';
  currentAction(action);
});
byId('menu').addEventListener('click', () => {
  game.phase = 'title';
  populateStages();
  renderHud();
  byId('play').focus({ preventScroll: true });
});

function applySound() {
  audio.setMuted(progress.muted);
  byId('sound').setAttribute('aria-pressed', String(progress.muted));
  byId('sound').setAttribute('aria-label', progress.muted ? 'Unmute sound' : 'Mute sound');
}
byId('sound').addEventListener('click', () => {
  audio.unlock();
  progress.muted = !progress.muted;
  applySound();
  save();
});
populateStages();
applySound();
renderHud();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);

let lastTime = null;
let accumulator = 0;
let visualTime = 0;
function frame(time) {
  const dt = lastTime === null ? 0 : Math.max(0, Math.min(.05, (time - lastTime) / 1000));
  lastTime = time;
  accumulator = game.phase === 'playing' ? accumulator + dt : 0;
  while (game.phase === 'playing' && accumulator >= FIXED_DT) {
    simulation.update(FIXED_DT);
    accumulator -= FIXED_DT;
  }
  if (game.phase !== 'paused') visualTime += dt;
  renderHud();
  renderer.draw(visualTime, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('pinball-bricks-2999');
