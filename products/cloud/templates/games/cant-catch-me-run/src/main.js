import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, RUN, STAGES } from './config.js';
import { Game, clamp } from './game.js';
import { Renderer } from './renderer.js';
import { ChaseAudio } from './audio.js';

const STORAGE_SLOT = 'cant-catch-me-run.v2';
const PHASE = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const byId = (id) => document.getElementById(id);
const canvas = byId('arena');
const game = new Game();
const renderer = new Renderer(canvas);
const axes = new Map([
  ['ArrowUp', [0, -1]], ['w', [0, -1]], ['ArrowDown', [0, 1]], ['s', [0, 1]],
  ['ArrowLeft', [-1, 0]], ['a', [-1, 0]], ['ArrowRight', [1, 0]], ['d', [1, 0]],
]);
const held = new Set();
const preferences = readPreferences();
const audio = new ChaseAudio(preferences.muted);
const stagePicker = byId('stages');
const dashButton = byId('dash');
const primary = byId('continue');
const progress = byId('progress-fill');
let pointer = null;
let selected = preferences.level;
let accumulator = 0;
let lastTime = null;
let sceneTime = 0;
let bestAtStart = preferences.best;

function readPreferences() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {};
    return {
      best: Number.isSafeInteger(saved.best) ? Math.max(0, saved.best) : 0,
      level: Number.isInteger(saved.level) ? clamp(saved.level, 0, STAGES.length - 1) : 0,
      muted: saved.muted === true,
    };
  } catch {
    return { best: 0, level: 0, muted: false };
  }
}

function persist() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(preferences)); } catch {
    // Runs still work when sandboxed or private storage is unavailable.
  }
}

function stateOf(run) {
  const phase = PHASE[run.mode];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: run.player?.x ?? 0, z: run.player?.y ?? 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function statsOf(run) {
  return {
    score: run.score,
    level: run.level + 1,
    tick: run.tick,
    elapsed: run.elapsed,
    remaining: run.remaining,
    coins: run.coins,
    crashes: run.crashes,
    combo: run.comboTimer > 0 ? run.combo : 0,
    best: Math.max(preferences.best, run.score),
  };
}

function text(id, value) {
  const node = byId(id);
  const next = String(value);
  if (node.textContent !== next) node.textContent = next;
}

function showMode(focus = false) {
  const title = game.mode === 'title';
  const playing = game.mode === 'playing';
  const paused = game.mode === 'paused';
  const won = game.mode === 'victory';
  const last = game.level === STAGES.length - 1;
  byId('title-screen').hidden = !title;
  byId('hud').hidden = title;
  byId('run-controls').hidden = !playing;
  byId('overlay').hidden = title || playing;
  if (title) {
    stagePicker.value = String(selected);
    text('stage-count', (selected + 1) + ' / ' + STAGES.length);
    text('stage-note', game.stage.note);
    text('best', 'BEST ' + preferences.best.toLocaleString());
    text('sound-label', audio.muted ? 'Sound off' : 'Sound on');
    byId('sound').setAttribute('aria-pressed', String(!audio.muted));
  } else if (!playing) {
    text('result-kicker', 'STAGE ' + String(game.level + 1).padStart(2, '0') + ' / ' + STAGES.length);
    text('result-title', paused ? 'Paused' : won ? last ? 'Clover Crown!' : 'You got away!' : 'Caught!');
    text('result-copy', paused ? game.stage.name : won ? last ? 'You outran the whole pack.' : 'Arena clear · +' + RUN.clearBonus + ' points' :
      'Survived ' + Math.floor(game.elapsed) + ' of ' + game.stage.seconds + ' seconds');
    byId('results').hidden = paused;
    byId('retry').hidden = !paused && !won;
    text('final-score', game.score.toLocaleString());
    text('final-best', preferences.best.toLocaleString());
    primary.textContent = paused ? 'Resume' : won && !last ? 'Next arena' : 'Play again';
    byId('pause').blur();
  }
  updateHud();
  if (focus) (title ? byId('play') : playing ? canvas : primary).focus({ preventScroll: true });
}

function updateHud() {
  if (game.mode === 'title') return;
  text('score', game.score.toLocaleString());
  text('timer', Math.ceil(game.remaining) + 's');
  text('stage-label', 'Stage ' + String(game.level + 1).padStart(2, '0'));
  progress.style.width = (game.elapsed / game.stage.seconds * 100).toFixed(1) + '%';
  let status = '';
  if (game.shield) status = 'Shield ' + Math.ceil(game.shield) + 's';
  if (game.frost) status += (status ? '  ·  ' : '') + 'Chill ' + Math.ceil(game.frost) + 's';
  if (game.comboTimer && game.combo > 1) status += (status ? '  ·  ' : '') + '×' + game.combo + ' combo';
  byId('effect').hidden = !status;
  text('effect', status);
  const cooldown = game.dashCooldown;
  dashButton.disabled = cooldown > 0;
  dashButton.style.setProperty('--charge', (1 - cooldown / RUN.dashCooldown) * 100 + '%');
  text('dash-label', cooldown ? cooldown.toFixed(1) + 's' : 'DASH');
  byId('hint').hidden = game.elapsed > 7;
}

function clearInput() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
  held.clear();
  game.aim = null;
  game.setAxis(0, 0);
}

function start(level) {
  clearInput();
  game.reset(level);
  selected = game.level;
  preferences.level = selected;
  bestAtStart = preferences.best;
  persist();
  renderer.reset();
  audio.beat = -1;
  audio.cue('start');
  accumulator = 0;
  showMode(true);
}

function enterMenu(level = selected) {
  clearInput();
  selected = level;
  preferences.level = level;
  game.reset(level, 'title');
  renderer.reset();
  persist();
  showMode();
}

function selectLevel(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= STAGES.length ? value - 1 : selected;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  switch (data?.type ?? data?.action) {
    case 'start':
      start(selectLevel(data.level));
      return true;
    case 'restart':
      start(game.level);
      return true;
    case 'pause':
      if (game.mode !== 'playing') return false;
      clearInput();
      game.mode = 'paused';
      showMode(true);
      return true;
    case 'resume':
      if (game.mode !== 'paused') return false;
      game.mode = 'playing';
      accumulator = 0;
      showMode(true);
      return true;
    case 'next_level':
      if (game.mode !== 'victory' || game.level === STAGES.length - 1) return false;
      start(game.level + 1);
      return true;
    case 'move':
    case 'drag':
      return game.mode === 'playing' && game.steer(data.x, data.z ?? data.y);
    case 'release':
      game.aim = null;
      game.setAxis(0, 0);
      return true;
    case 'dash':
      return game.dash();
    default:
      return false;
  }
}

function runSelfTests() {
  const result = {};
  const check = (name, detail, assertion) => {
    try {
      result[name] = { pass: Boolean(assertion()), detail };
    } catch (error) {
      result[name] = { pass: false, detail: error.message };
    }
  };
  const enemy = (x, y) => ({ x, y, age: RUN.spawnGrace, dead: false, radius: 14 });
  check('stage_config', 'Ten set pieces have valid gates, traps and escalating survival targets.', () =>
    STAGES.length === 10 && STAGES.every((stage, index) =>
      (!index || stage.seconds > STAGES[index - 1].seconds) && stage.waves.length >= 4 &&
      stage.traps.every(([x, y]) => x > FIELD.left && x < FIELD.right && y > FIELD.top && y < FIELD.bottom)));
  check('state_and_clock', 'Bridge reads are pure; only playing simulation steps advance the tick.', () => {
    const probe = new Game();
    if (stateOf(probe).phase !== 'ready') return false;
    probe.step(RUN.step);
    if (statsOf(probe).tick !== 0) return false;
    probe.reset(0);
    probe.step(RUN.step);
    const playing = stateOf(probe);
    probe.mode = 'paused';
    probe.step(RUN.step);
    return playing.phase === 'playing' && playing.players['player-1'].connected &&
      stateOf(probe).phase === 'paused' && statsOf(probe).tick === 1 && statsOf(probe).tick === 1;
  });
  check('steering_and_dash', 'Steering clamps to the arena and dash observes cooldown.', () => {
    const probe = new Game();
    probe.reset(0);
    probe.steer(-1000, probe.player.y);
    const before = probe.player.x;
    const fired = probe.dash();
    const immediate = probe.dash();
    probe.step(RUN.step);
    return fired && !immediate && probe.player.x < before && probe.aim.x === FIELD.left + RUN.radius;
  });
  check('crash_combo', 'Chaser impacts remove both enemies and build a score multiplier.', () => {
    const probe = new Game();
    probe.reset(0);
    probe.chasers = [enemy(80, 190), enemy(85, 193), enemy(250, 190), enemy(247, 191)];
    probe.resolveContacts();
    return probe.chasers.length === 0 && probe.crashes === 4 && probe.combo === 2 && probe.score === RUN.crashValue * 6;
  });
  check('trap_shockwave', 'A tripped pad clears nearby chasers and enters cooldown.', () => {
    const probe = new Game();
    probe.reset(0);
    const trap = probe.traps[0];
    probe.player.x = trap.x;
    probe.player.y = trap.y;
    probe.chasers = [enemy(trap.x + 40, trap.y)];
    probe.updateTraps(RUN.step);
    if (trap.fuse <= 0) return false;
    probe.updateTraps(RUN.trapFuse + RUN.step);
    probe.resolveContacts();
    return trap.cooldown > 0 && probe.crashes === 1 && !probe.chasers.length;
  });
  check('pickups_and_shield', 'Coins award points and the bubble absorbs one hit.', () => {
    const probe = new Game();
    probe.reset(0);
    probe.pickups = ['coin', 'shield', 'frost'].map((kind) => ({ ...probe.player, kind, life: 5 }));
    probe.collectPickups(RUN.step);
    probe.chasers = [enemy(probe.player.x, probe.player.y)];
    probe.resolveContacts();
    return probe.coins === 1 && probe.frost > 0 && probe.shield === 0 && probe.grace > 0 && probe.mode === 'playing';
  });
  check('win_and_loss', 'The time target clears the arena and a direct hit ends the run.', () => {
    const probe = new Game();
    probe.reset(0);
    probe.elapsed = probe.stage.seconds - RUN.step / 2;
    probe.step(RUN.step);
    if (stateOf(probe).result !== 'win') return false;
    probe.reset(0);
    probe.chasers = [enemy(probe.player.x, probe.player.y)];
    probe.resolveContacts();
    return stateOf(probe).result === 'loss' && stateOf(probe).phase === 'loss';
  });
  return result;
}

window.__omGame = { getState: () => stateOf(game), getStats: () => statsOf(game), sendAction, runSelfTests };

for (const [index, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = String(index);
  option.textContent = String(index + 1).padStart(2, '0') + '  ·  ' + stage.name + '  /  ' + stage.seconds + 's';
  stagePicker.append(option);
}
stagePicker.addEventListener('change', () => enterMenu(Number(stagePicker.value)));
byId('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('menu').addEventListener('click', () => {
  enterMenu();
  byId('play').focus({ preventScroll: true });
});
byId('retry').addEventListener('click', () => { audio.unlock(); sendAction('restart'); });
primary.addEventListener('click', () => {
  audio.unlock();
  if (game.mode === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction('restart');
});
byId('sound').addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  preferences.muted = audio.muted;
  persist();
  showMode();
});
dashButton.addEventListener('click', () => { audio.unlock(); sendAction('dash'); });

function aimFromPointer(event) {
  const bounds = canvas.getBoundingClientRect();
  game.steer((event.clientX - bounds.left) / bounds.width * FIELD.width,
    (event.clientY - bounds.top) / bounds.height * FIELD.height);
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.mode !== 'playing' || pointer !== null || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  aimFromPointer(event);
});
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerId === pointer) aimFromPointer(event);
});
function endPointer(event) {
  if (event.pointerId !== pointer) return;
  pointer = null;
  game.aim = null;
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, endPointer);

function updateAxis() {
  let x = 0;
  let y = 0;
  for (const key of held) {
    const axis = axes.get(key);
    x += axis[0];
    y += axis[1];
  }
  game.setAxis(x, y);
}

window.addEventListener('keydown', (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if ((key === 'Escape' || key === 'p') && !event.repeat && (game.mode === 'playing' || game.mode === 'paused')) {
    event.preventDefault();
    sendAction(game.mode === 'playing' ? 'pause' : 'resume');
  }
  if (game.mode !== 'playing') return;
  if (axes.has(key)) {
    event.preventDefault();
    held.add(key);
    updateAxis();
  } else if (key === ' ' && event.target !== dashButton && event.target !== byId('pause')) {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      sendAction('dash');
    }
  }
});
window.addEventListener('keyup', (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (held.delete(key)) updateAxis();
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  lastTime = null;
  if (document.hidden) sendAction('pause');
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
enterMenu(selected);
renderer.resize();

function loop(time) {
  const dt = lastTime === null ? 0 : clamp((time - lastTime) / 1000, 0, RUN.maxFrame);
  lastTime = time;
  const before = game.mode;
  if (game.mode !== 'paused') sceneTime += dt;
  if (before === 'playing') {
    accumulator += dt;
    while (accumulator >= RUN.step && game.mode === 'playing') {
      game.step(RUN.step);
      accumulator -= RUN.step;
    }
    audio.chase(game.elapsed, game.stage.pace);
    if (game.score > bestAtStart && game.score > preferences.best) preferences.best = game.score;
  }
  const events = game.drainEvents();
  for (const { kind } of events) audio.cue(kind);
  renderer.consume(events);
  if (game.mode !== before) {
    clearInput();
    persist();
    showMode(true);
  } else if (game.mode === 'playing') updateHud();
  renderer.draw(game, sceneTime, game.mode === 'paused' ? 0 : dt);
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
bootstrapGameSdk('cant-catch-me-run');
