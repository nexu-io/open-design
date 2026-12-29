import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { Arena } from './game.js';
import { Renderer } from './renderer.js';
import { ArenaAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const game = new Arena();
const audio = new ArenaAudio();
const stage = byId('stage');
const menu = byId('menu');
const play = byId('play');
const pause = byId('pause');
const back = byId('back');
const directions = new Map([
  ['ArrowUp', [0, -1]], ['KeyW', [0, -1]],
  ['ArrowDown', [0, 1]], ['KeyS', [0, 1]],
  ['ArrowLeft', [-1, 0]], ['KeyA', [-1, 0]],
  ['ArrowRight', [1, 0]], ['KeyD', [1, 0]],
]);
const held = new Set();
const step = 1 / 60;
let renderer;
let pointer = null;
let contact = null;
let bridgeAngle = null;
let bridgeBoost = false;
let accumulator = 0;

function resetInput() {
  held.clear();
  contact = pointer = bridgeAngle = null;
  bridgeBoost = false;
  accumulator = 0;
}

function refreshStage() {
  stage.value = game.levelIndex;
  byId('stage-value').textContent = `${String(game.levelIndex + 1).padStart(2, '0')} / ${game.level.name}`;
  byId('previous').disabled = game.levelIndex === 0;
  byId('next').disabled = game.levelIndex === LEVELS.length - 1;
}

function refreshHud() {
  const length = Math.floor(game.player.length);
  byId('length').textContent = length;
  byId('goal').textContent = `STAGE ${game.levelIndex + 1} · GOAL ${game.level.goal}`;
  byId('progress').max = game.level.goal - RULES.startingLength;
  byId('progress').value = Math.max(0, length - RULES.startingLength);
}

function refreshScreen(focus = false) {
  const { phase } = game;
  menu.dataset.phase = phase;
  menu.hidden = phase === 'playing';
  byId('hud').hidden = phase !== 'playing';
  pause.hidden = phase !== 'playing';
  byId('stage-row').hidden = phase !== 'ready';
  back.hidden = phase === 'ready' || phase === 'playing';
  refreshStage();
  if (phase === 'playing') {
    refreshHud();
    return;
  }
  const title = byId('headline');
  const finalLevel = game.levelIndex === LEVELS.length - 1;
  const copy = {
    ready: [`${LEVELS.length}-STAGE CIRCUIT`, 'NEON SNAKE', 'ARENA', 'Grow to the target length. Dodge rival snakes.', 'PLAY'],
    paused: [game.level.name, 'PAUSED', '', `Length ${Math.floor(game.player?.length ?? 0)} of ${game.level.goal}`, 'RESUME'],
    loss: [game.reason, 'WASTED', '', `Final length ${Math.floor(game.player?.length ?? 0)} · Score ${game.score}`, 'PLAY AGAIN'],
    win: [game.level.name, finalLevel ? 'CIRCUIT' : 'STAGE', 'CLEAR', `Final length ${game.level.goal} · Score ${game.score}`, finalLevel ? 'REPLAY CIRCUIT' : 'NEXT STAGE'],
  }[phase];
  const [eyebrow, first, second, description, action] = copy;
  byId('eyebrow').textContent = eyebrow.toUpperCase();
  title.firstElementChild.textContent = first;
  title.lastElementChild.textContent = second;
  title.lastElementChild.hidden = !second;
  byId('description').textContent = description;
  byId('play-label').textContent = action;
  if (focus) play.focus();
}

function start() {
  resetInput();
  game.start();
  renderer.reset(game.player);
  audio.unlock();
  audio.boost(false);
  audio.play('start');
  refreshScreen();
  canvas.focus({ preventScroll: true });
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
      return game.phase !== 'playing' && start();
    case 'restart':
      return start();
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      resetInput();
      audio.boost(false);
      refreshScreen(true);
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      resetInput();
      game.phase = 'playing';
      refreshScreen();
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (game.phase !== 'win') return false;
      game.select((game.levelIndex + 1) % LEVELS.length);
      return start();
    case 'select_level':
      if (game.phase !== 'ready' || !game.select(action.level - 1)) return false;
      refreshStage();
      return true;
    case 'title':
      resetInput();
      audio.boost(false);
      game.phase = 'ready';
      game.player = null;
      game.score = game.tick = game.time = game.combo = 0;
      refreshScreen(true);
      return true;
    case 'steer':
    case 'move': {
      if (game.phase !== 'playing') return false;
      if (Number.isFinite(action.angle)) {
        bridgeAngle = action.angle;
      } else if (Number.isFinite(action.x) && Number.isFinite(action.z ?? action.y)) {
        bridgeAngle = Math.atan2((action.z ?? action.y) - game.player.y, action.x - game.player.x);
      } else if (Number.isFinite(action.dx) && Number.isFinite(action.dy) && (action.dx || action.dy)) {
        bridgeAngle = Math.atan2(action.dy, action.dx);
      } else {
        return false;
      }
      pointer = null;
      return true;
    }
    case 'boost':
    case 'boost_start':
    case 'boost_end':
      if (game.phase !== 'playing') return false;
      bridgeBoost = type !== 'boost_end' && action.active !== false;
      return true;
    default:
      return false;
  }
}

function runSelfTests() {
  const report = {};
  const test = (name, detail, check) => {
    const arena = new Arena(() => .53);
    try {
      report[name] = { pass: Boolean(check(arena)), detail };
    } catch (error) {
      report[name] = { pass: false, detail: error.message };
    }
  };
  test('stages', 'Ten distinct sectors have strictly increasing length goals and rival counts.', () =>
    LEVELS.length === 10 && new Set(LEVELS.map(level => level.name)).size === 10 &&
    LEVELS.every((level, i) => !i || level.goal > LEVELS[i - 1].goal && level.rivals > LEVELS[i - 1].rivals));
  test('clock', 'Reads and paused steps leave the tick alone; a playing step advances it.', arena => {
    arena.start();
    arena.step(step, {});
    arena.phase = 'paused';
    arena.step(step, {});
    return arena.stats().tick === 1 && arena.stats().tick === 1;
  });
  test('steering', 'Aimed movement turns and advances the player.', arena => {
    arena.start();
    const { x, y } = arena.player;
    arena.step(step, { angle: Math.PI / 2 });
    return arena.player.x > x && arena.player.y > y && arena.player.angle > 0;
  });
  test('pellets', 'Collected pellets award length and score and continue a combo.', arena => {
    arena.start();
    arena.bots = [];
    const { x, y } = arena.player;
    arena.food = [{ x, y, color: 'mint', value: 2 }, { x: x + 1, y, color: 'mint', value: 2 }];
    arena.step(step, {});
    return arena.player.length === 22 && arena.score === 6 && arena.combo === 2;
  });
  test('boost', 'Boost increases travel, spends length, and stops at the minimum.', arena => {
    arena.start();
    arena.bots = [];
    arena.food = [];
    const { x } = arena.player;
    arena.step(step, { boost: true });
    const drained = arena.player.length < RULES.startingLength && arena.player.x - x > RULES.speed * step;
    arena.player.length = RULES.minimumLength;
    arena.step(step, { boost: true });
    return drained && !arena.player.boosting;
  });
  test('crashes', 'Rival body and arena wall collisions both end a run.', arena => {
    arena.start();
    const bot = arena.bots[0];
    bot.body[1] = { x: arena.player.x, y: arena.player.y };
    const hitRival = arena.collision(arena.player, [arena.player, bot]) === 'Hit a rival';
    arena.player.x = arena.size - 5;
    arena.step(step, {});
    return hitRival && arena.phase === 'loss' && arena.reason === 'Hit the arena wall';
  });
  test('clear', 'Reaching the stage length goal clears the stage.', arena => {
    arena.start();
    arena.bots = [];
    arena.player.length = arena.level.goal - 1;
    arena.food = [{ x: arena.player.x, y: arena.player.y, color: 'mint', value: 2 }];
    arena.step(step, {});
    return arena.phase === 'win' && arena.player.length === arena.level.goal;
  });
  return report;
}

window.__omGame = {
  getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player?.x ?? 0, z: game.player?.y ?? 0 } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
    };
  },
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

renderer = new Renderer(canvas, byId('map'));
for (const [i, level] of LEVELS.entries()) stage.add(new Option(`${i + 1} / ${level.name}`, i));
stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) + 1 }));
for (const [id, offset] of [['previous', -1], ['next', 1]]) {
  byId(id).addEventListener('click', () => sendAction({ type: 'select_level', level: game.levelIndex + 1 + offset }));
}
play.addEventListener('click', () => {
  const action = { ready: 'start', paused: 'resume', loss: 'restart', win: 'next_level' }[game.phase];
  sendAction(action);
});
back.addEventListener('click', () => sendAction('title'));
pause.addEventListener('click', () => sendAction('pause'));

const sound = byId('sound');
sound.addEventListener('click', () => {
  audio.unlock();
  audio.mute(!audio.muted);
  sound.setAttribute('aria-pressed', audio.muted);
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});

const fullscreen = byId('fullscreen');
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    // Embedded hosts can restrict fullscreen requests.
  }
});
document.addEventListener('fullscreenchange', () => {
  fullscreen.setAttribute('aria-label', document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen');
});

function aim(event) {
  const bounds = canvas.getBoundingClientRect();
  pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  bridgeAngle = null;
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || contact) return;
  audio.unlock();
  aim(event);
  contact = { id: event.pointerId, at: performance.now() };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing') return;
  if (contact ? contact.id === event.pointerId : event.pointerType === 'mouse') aim(event);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (contact?.id !== event.pointerId) return;
    contact = null;
    if (event.pointerType !== 'mouse') pointer = null;
  });
}
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing' || !directions.has(event.code) && event.code !== 'Space') return;
  if (event.code === 'Space' && event.target instanceof HTMLButtonElement) return;
  event.preventDefault();
  held.add(event.code);
});
window.addEventListener('keyup', event => held.delete(event.code));
window.addEventListener('blur', resetInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

function sampleInput(now) {
  let x = 0;
  let y = 0;
  for (const code of held) {
    const direction = directions.get(code);
    if (!direction) continue;
    x += direction[0];
    y += direction[1];
  }
  let angle = bridgeAngle ?? game.player.angle;
  if (x || y) {
    angle = Math.atan2(y, x);
  } else if (pointer) {
    const world = renderer.target(pointer.x, pointer.y);
    const dx = world.x - game.player.x;
    const dy = world.y - game.player.y;
    if (Math.hypot(dx, dy) > 10) angle = Math.atan2(dy, dx);
  }
  return { angle, boost: bridgeBoost || held.has('Space') || Boolean(contact && now - contact.at > 140) };
}

let last = performance.now();
let resultDelay = 0;
function frame(now) {
  const dt = Math.max(0, Math.min(.05, (now - last) / 1000));
  last = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    const input = sampleInput(now);
    while (accumulator >= step && game.phase === 'playing') {
      game.step(step, input);
      accumulator -= step;
    }
    for (const event of game.events.splice(0)) {
      renderer.consume(event);
      if (event.type !== 'crash' || event.player) audio.play(event.type, event.combo);
    }
    audio.boost(game.phase === 'playing' && game.player.boosting);
    if (game.phase !== 'playing') {
      resultDelay = .30;
      resetInput();
    }
    refreshHud();
  }
  if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0 && (game.phase === 'loss' || game.phase === 'win')) refreshScreen(true);
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

refreshScreen();
requestAnimationFrame(frame);
bootstrapGameSdk('xhu8jgxommyetduju0kri1-sv');
