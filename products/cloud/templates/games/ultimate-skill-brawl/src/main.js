import { bootstrapGameSdk } from './sdk.js';
import { STAGES, RULES, VIEW } from './config.js';
import { Game, clamp, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ArenaAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new ArenaAudio();
const controls = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
const held = new Set();
let gesture = null;
let remoteMove = null;
let previousFrame;
let renderedPhase;

const viewPhase = {
  title: 'ready', playing: 'playing', scroll: 'paused', paused: 'paused', victory: 'win', gameover: 'loss',
};

function clearInput() {
  const id = gesture?.id;
  gesture = null;
  held.clear();
  remoteMove = null;
  if (id !== undefined && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function selectStage(index) {
  if (game.phase !== 'title' || !Number.isInteger(index) || !STAGES[index]) return false;
  game.stage = index;
  byId('stages').value = index;
  byId('stage-detail').textContent = STAGES[index].hint;
  byId('previous').disabled = index === 0;
  byId('following').disabled = index === STAGES.length - 1;
  return true;
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : action?.type ?? action?.action;
  const before = game.phase;
  let applied;
  switch (name) {
    case 'start':
      applied = before === 'title' && game.start(action?.stage ?? game.stage);
      break;
    case 'restart':
      applied = game.start();
      break;
    case 'pause':
      applied = game.pause();
      break;
    case 'resume':
      applied = game.resume();
      break;
    case 'next_level':
      applied = game.nextLevel();
      break;
    case 'select_stage':
      return selectStage(action?.stage);
    case 'title':
      game.reset();
      game.phase = 'title';
      applied = true;
      break;
    case 'move':
    case 'drag':
      if (before !== 'playing') return false;
      if (!Number.isFinite(action.x) || !Number.isFinite(action.z ?? action.y)) return false;
      remoteMove = { x: clamp(action.x, -1, 1), z: clamp(action.z ?? action.y, -1, 1) };
      return true;
    case 'stop':
    case 'release':
      remoteMove = null;
      return true;
    case 'tap':
    case 'attack':
      return game.fire(true);
    case 'ultimate':
      return game.ultimate();
    case 'choose_scroll':
      applied = game.choose(action?.id ?? action?.scroll);
      break;
    default:
      return false;
  }
  if (!applied) return false;
  if (name === 'start' || name === 'restart' || name === 'next_level' || name === 'title') renderer.clear();
  if (before !== game.phase || name === 'restart') paintPhase();
  return true;
}

window.__omGame = {
  getState() {
    const phase = viewPhase[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level, stage: game.stage + 1, wave: game.wave,
      health: game.player.hp, kills: game.kills, combo: game.combo, bestCombo: game.bestCombo,
      charge: Math.round(game.charge), tick: game.tick,
    };
  },
  sendAction,
  runSelfTests,
};

function uiAction(action) {
  audio.unlock();
  sendAction(action);
}

function button(label, action, style, parent) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = style;
  element.textContent = label;
  element.addEventListener('click', () => uiAction(action));
  parent.append(element);
  return element;
}

function paintPhase() {
  clearInput();
  renderedPhase = game.phase;
  const title = game.phase === 'title';
  const overlay = !title && game.phase !== 'playing';
  byId('title').hidden = !title;
  byId('hud').hidden = title;
  byId('pause').hidden = game.phase !== 'playing';
  byId('interlude').hidden = !overlay;
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  if (title) {
    selectStage(game.stage);
    if (document.activeElement !== document.body) byId('play').focus({ preventScroll: true });
    return;
  }
  if (!overlay) {
    canvas.focus({ preventScroll: true });
    return;
  }

  const options = byId('scrolls');
  const actions = byId('panel-actions');
  options.replaceChildren();
  actions.replaceChildren();
  const label = byId('panel-label');
  const heading = byId('panel-heading');
  const body = byId('panel-body');
  label.textContent = STAGES[game.stage].name;
  switch (game.phase) {
    case 'scroll':
      label.textContent = 'LEVEL ' + game.level;
      heading.textContent = 'Choose a scroll';
      body.textContent = 'Learn a technique and recover 12 health.';
      for (const scroll of game.offers) {
        const choice = button('', { type: 'choose_scroll', id: scroll.id }, 'scroll', options);
        const mark = document.createElement('span');
        mark.className = 'scroll-mark';
        mark.setAttribute('aria-hidden', 'true');
        mark.style.color = scroll.color;
        mark.textContent = scroll.mark;
        const copy = document.createElement('span');
        const name = document.createElement('b');
        name.textContent = scroll.name;
        const desc = document.createElement('small');
        desc.textContent = scroll.detail;
        copy.append(name, desc);
        choice.append(mark, copy);
      }
      break;
    case 'paused':
      heading.textContent = 'Paused';
      body.textContent = 'Resume whenever you’re ready.';
      button('Resume', 'resume', 'primary', actions);
      button('Back to trials', 'title', 'secondary', actions);
      break;
    case 'victory': {
      const next = STAGES[game.stage + 1];
      heading.textContent = next ? 'Trial cleared' : 'Master of Ultimates';
      body.textContent = game.score.toLocaleString() + ' points · Best combo ×' + game.bestCombo;
      if (next) button('Next trial', 'next_level', 'primary', actions);
      else button('Play again', 'restart', 'primary', actions);
      button('Back to trials', 'title', 'secondary', actions);
      break;
    }
    case 'gameover':
      heading.textContent = 'Defeated';
      body.textContent = game.score.toLocaleString() + ' points · Reached wave ' + game.wave;
      button('Try again', 'restart', 'primary', actions);
      button('Back to trials', 'title', 'secondary', actions);
      break;
  }
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

function setMeter(node, value) {
  const meter = byId(node);
  meter.style.transform = 'scaleX(' + value / 100 + ')';
  meter.parentElement.setAttribute('aria-valuenow', Math.round(value));
}

let hudSignature = '';
function paintHud() {
  if (game.phase === 'title') return;
  const p = game.player;
  const announcement = game.phase === 'playing' && game.noticeTime > 0 ? game.notice : '';
  const signature = [game.stage, game.wave, game.score, game.charge, p.hp, p.maxHp, announcement].join('/');
  if (signature === hudSignature) return;
  hudSignature = signature;
  const ready = game.charge >= RULES.ultimateCharge;
  byId('wave').textContent = 'TRIAL ' + (game.stage + 1) + ' · WAVE ' + game.wave + '/' + STAGES[game.stage].waves.length;
  byId('health-text').textContent = p.hp + ' / ' + p.maxHp;
  byId('score').textContent = game.score.toLocaleString();
  byId('technique').textContent = 'Heaven Breaker';
  byId('charge-text').textContent = ready ? 'READY' : Math.floor(game.charge / RULES.ultimateCharge * 100) + '%';
  byId('combat-hint').textContent = ready ? 'Tap or press Space to unleash' : 'Drag to dodge · Release to strike';
  byId('technique').closest('.hud-bottom').classList.toggle('ready', ready);
  if (announcement !== byId('announcement').textContent) byId('announcement').textContent = announcement;
  setMeter('health', p.hp / p.maxHp * 100);
  setMeter('charge', game.charge / RULES.ultimateCharge * 100);
}

for (const [index, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = String(index + 1).padStart(2, '0') + ' · ' + stage.name;
  byId('stages').append(option);
}
byId('stages').addEventListener('change', event => selectStage(Number(event.target.value)));
byId('previous').addEventListener('click', () => selectStage(game.stage - 1));
byId('following').addEventListener('click', () => selectStage(game.stage + 1));
byId('play').addEventListener('click', () => uiAction('start'));
byId('pause').addEventListener('click', () => uiAction('pause'));

function point(event) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) * VIEW.width / bounds.width, z: (event.clientY - bounds.top) * VIEW.height / bounds.height };
}
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || gesture || event.button !== 0) return;
  audio.unlock();
  const origin = point(event);
  gesture = { id: event.pointerId, origin, target: origin, dragged: false };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (gesture?.id !== event.pointerId) return;
  gesture.target = point(event);
  const { origin, target } = gesture;
  if (Math.hypot(target.x - origin.x, target.z - origin.z) > 9) gesture.dragged = true;
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  if (!gesture.dragged) sendAction('tap');
  gesture = null;
});
for (const eventName of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
}

document.addEventListener('keydown', event => {
  if (event.code === 'Escape' && !event.repeat && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    uiAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || event.target !== canvas) return;
  if (controls[event.code]) {
    event.preventDefault();
    held.add(event.code);
  } else if (event.code === 'Space' && !event.repeat) {
    event.preventDefault();
    uiAction('tap');
  }
});
document.addEventListener('keyup', event => held.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
  previousFrame = undefined;
});

function movement() {
  if (gesture?.dragged) {
    const { target, origin } = gesture;
    const radius = 29;
    const x = target.x - origin.x;
    const z = target.z - origin.z;
    const distance = Math.hypot(x, z);
    const divisor = Math.max(radius, distance);
    return distance > 6 ? { x: x / divisor, z: z / divisor } : { x: 0, z: 0 };
  }
  if (remoteMove) return remoteMove;
  let x = 0;
  let z = 0;
  for (const code of held) {
    x += controls[code][0];
    z += controls[code][1];
  }
  return { x, z };
}

const resize = new ResizeObserver(() => renderer.resize());
resize.observe(canvas);
renderer.resize();

function frame(now) {
  const dt = previousFrame === undefined ? 0 : clamp((now - previousFrame) / 1000, 0, .032);
  previousFrame = now;
  game.update(dt, movement());
  if (game.phase !== renderedPhase) paintPhase();
  for (const event of game.events.splice(0)) {
    renderer.consume(event);
    audio.play(event);
  }
  paintHud();
  renderer.draw(game, dt, gesture?.dragged ? gesture : null);
  requestAnimationFrame(frame);
}
paintPhase();
requestAnimationFrame(frame);
bootstrapGameSdk('ultimate-skill-brawl');
