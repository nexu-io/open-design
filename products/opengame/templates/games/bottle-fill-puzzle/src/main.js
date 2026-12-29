import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, PHYSICS, PIECES } from './config.js';
import { Game } from './game.js';
import { Renderer, drawPiece } from './renderer.js';
import { JarAudio } from './audio.js';

const $ = id => document.getElementById(id);
const el = Object.fromEntries([
  'field', 'title', 'stages', 'play', 'hud', 'stage-number', 'stage-name', 'score',
  'progress-fill', 'hint', 'queue', 'drop', 'sound', 'pause', 'dialog', 'dialog-label',
  'dialog-title', 'dialog-copy', 'dialog-primary', 'retry', 'menu',
].map(id => [id, $(id)]));
const PHASE = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const game = new Game();
const renderer = new Renderer(el.field);
const audio = new JarAudio();
const actionButtons = [el['dialog-primary'], el.retry, el.menu];
let pointer = null;
let frameTime = 0;
let accumulator = 0;
let clock = 0;
let reveal = 0;
let seenPhase;
let displayedQueue = '';
let dialogAction = '';

function stateOf(simulation) {
  const phase = PHASE[simulation.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: simulation.aim, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function statsOf(simulation) {
  return {
    score: simulation.score,
    level: simulation.index + 1,
    tick: simulation.tick,
    packed: simulation.packed,
    dropped: simulation.dropped,
    remaining: simulation.level.queue.length - simulation.dropped,
    combo: simulation.combo,
  };
}

function playRoute(simulation, route) {
  for (const x of route) {
    simulation.drop(x);
    while (simulation.active) simulation.step(PHYSICS.step);
  }
}

function runSelfTests() {
  const checks = {
    'Stage definitions': () => LEVELS.length === 10 && LEVELS.every(stage =>
      stage.queue.length > 0 && stage.queue.every(id => PIECES[id]) &&
      stage.widths.every(([y, w], i) => w > 0 && (!i || y > stage.widths[i - 1][0]))),
    'Bridge state and read-only tick': sim => {
      const ready = stateOf(sim);
      sim.start();
      sim.step(PHYSICS.step);
      return ready.selfId === 'player-1' && ready.players['player-1'].connected && ready.phase === 'ready' &&
        ready.result === null && stateOf(sim).phase === 'playing' && statsOf(sim).tick === 1 && statsOf(sim).tick === 1;
    },
    'Aim clamps and drops are serialized': sim => {
      sim.start();
      sim.setAim(-1000);
      const left = sim.aim;
      sim.setAim(1000);
      const right = sim.aim;
      return left > 0 && right < FIELD.width && left < right && !sim.setAim(NaN) &&
        sim.drop(left) && !sim.drop(right) && sim.dropped === 1 && sim.active.x === left;
    },
    'Pause freezes simulation and resumes': sim => {
      sim.start();
      sim.drop();
      sim.step(PHYSICS.step);
      const y = sim.active.y;
      const tick = sim.tick;
      sim.pause();
      sim.step(PHYSICS.step);
      const frozen = sim.tick === tick && sim.active.y === y && !sim.drop() && stateOf(sim).phase === 'paused';
      sim.resume();
      sim.step(PHYSICS.step);
      return frozen && sim.tick === tick + 1 && sim.active.y > y;
    },
    'Physics packs a mixed stage and advances': sim => {
      sim.start();
      playRoute(sim, [169, 280, 112, 289, 181, 107, 164, 194, 181, 115, 112]);
      return stateOf(sim).result === 'win' && sim.packed === LEVELS[0].queue.length &&
        sim.score === 2325 && sim.nextLevel() && statsOf(sim).level === 2 && sim.score === 0;
    },
    'Overflow ends the run and retry clears it': sim => {
      sim.select(9);
      sim.start();
      playRoute(sim, Array(sim.level.queue.length).fill(FIELD.width / 2));
      const spilled = stateOf(sim).result === 'loss' && sim.packed < sim.dropped && !sim.nextLevel();
      sim.start();
      return spilled && sim.canDrop && sim.score === 0 && sim.bodies.length === 0 && sim.index === 9;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = !!check(new Game());
      return [name, { pass, detail: pass ? 'Passed in a separate simulation.' : 'The observed behavior differed from the expected result.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}

function resetPresentation() {
  accumulator = 0;
  reveal = 0;
  if (pointer !== null && el.field.hasPointerCapture(pointer)) el.field.releasePointerCapture(pointer);
  pointer = null;
  renderer.clear();
}

function sendAction(action) {
  const command = typeof action === 'string' ? { type: action } : action;
  if (!command || typeof command !== 'object') return false;
  if (command.type === 'start' || command.type === 'restart' || command.type === 'drop' || command.type === 'resume') {
    if (navigator.userActivation?.isActive) audio.unlock();
  }
  let accepted;
  switch (command.type) {
    case 'start':
      if (game.phase === 'playing') return true;
      if (game.phase !== 'title') return false;
      accepted = game.start();
      break;
    case 'restart': accepted = game.start(); break;
    case 'next_level': accepted = game.nextLevel(); break;
    case 'select_level': accepted = game.select(command.level - 1); break;
    case 'menu': accepted = game.select(game.index); break;
    case 'pause': accepted = game.pause(); break;
    case 'resume': accepted = game.resume(); break;
    case 'aim':
    case 'move': return game.setAim(command.x);
    case 'drop': return game.drop(command.x);
    default: return false;
  }
  if (accepted && command.type !== 'pause' && command.type !== 'resume') resetPresentation();
  if (accepted) syncUI();
  return accepted;
}

window.__omGame = {
  getState: () => stateOf(game),
  getStats: () => statsOf(game),
  sendAction,
  runSelfTests,
};

function makeQueue() {
  for (let i = 0; i < 3; i++) {
    const card = document.createElement('canvas');
    card.width = 76;
    card.height = 64;
    card.setAttribute('aria-hidden', 'true');
    el.queue.append(card);
  }
}

function syncQueue() {
  const upcoming = game.level.queue.slice(game.dropped + (game.active ? 0 : 1), game.dropped + (game.active ? 0 : 1) + 3);
  const label = upcoming.map(id => PIECES[id].name).join(', ') || 'No more pieces after the current drop';
  if (label === displayedQueue) return;
  displayedQueue = label;
  el.queue.setAttribute('aria-label', 'Up next. ' + label);
  [...el.queue.children].forEach((card, index) => {
    const ctx = card.getContext('2d');
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 38, 32);
    ctx.beginPath();
    ctx.roundRect(1, 1, 36, 30, 6);
    ctx.fillStyle = '#ffffffa8';
    ctx.fill();
    const piece = upcoming[index];
    card.classList.toggle('empty', !piece);
    if (piece) drawPiece(ctx, piece, 19, 16, -0.22, 0.37, false);
  });
}

function showDialog() {
  const last = game.index === LEVELS.length - 1;
  const content = {
    paused: ['Stage ' + game.level.label, 'Paused', 'Your jar is right where you left it.', 'Resume', 'resume'],
    gameover: ['Stage ' + game.level.label, 'Over the rim', game.packed + ' of ' + game.level.queue.length + ' pieces packed. Try a different drop.', 'Try again', 'restart'],
    victory: ['Stage ' + game.level.label + ' complete', last ? 'Pantry packed!' : 'Perfect fit!', 'Every piece below the rim. You scored ' + game.score.toLocaleString() + ' points.', last ? 'Choose a stage' : 'Next stage', last ? 'menu' : 'next_level'],
  }[game.phase];
  [el['dialog-label'].textContent, el['dialog-title'].textContent, el['dialog-copy'].textContent,
    el['dialog-primary'].textContent, dialogAction] = content;
  el.retry.hidden = game.phase === 'gameover';
  el.menu.hidden = game.phase === 'victory' && last;
  el.dialog.hidden = false;
  el['dialog-primary'].focus({ preventScroll: true });
}

function syncUI() {
  const { phase, packed, level } = game;
  el.title.hidden = phase !== 'title';
  el.hud.hidden = phase === 'title';
  el.hud.inert = phase !== 'playing';
  if (phase !== seenPhase) {
    seenPhase = phase;
    el.dialog.hidden = true;
    if (phase === 'title') {
      el.stages.value = String(game.index + 1);
      el.play.focus({ preventScroll: true });
    } else if (phase === 'playing') el.field.focus({ preventScroll: true });
    else if (phase === 'paused') showDialog();
  }
  if (!el.title.hidden) {
    el.stages.value = String(game.index + 1);
    return;
  }
  el['stage-number'].textContent = 'Stage ' + level.label;
  el['stage-name'].textContent = level.name;
  el.score.textContent = game.score.toLocaleString();
  el['progress-fill'].style.width = (100 * packed / level.queue.length) + '%';
  const progress = el['progress-fill'].parentElement;
  progress.setAttribute('aria-valuemax', level.queue.length);
  progress.setAttribute('aria-valuenow', packed);
  progress.setAttribute('aria-valuetext', packed + ' of ' + level.queue.length + ' pieces packed');
  const hint = game.active ? 'Settling…' : phase === 'playing'
    ? 'Drag to aim · Release to drop' : packed + ' / ' + level.queue.length + ' packed';
  if (el.hint.textContent !== hint) el.hint.textContent = hint;
  el.drop.disabled = !game.canDrop;
  syncQueue();
}

function localPointer(event) {
  const rect = el.field.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height,
  };
}

function inDropZone(y) { return y >= FIELD.spawn - 66 && y <= FIELD.rim + 4; }

el.field.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || pointer !== null || !game.canDrop) return;
  const { x, y } = localPointer(event);
  if (!inDropZone(y)) return;
  event.preventDefault();
  audio.unlock();
  pointer = event.pointerId;
  el.field.setPointerCapture(pointer);
  game.setAim(x);
  renderer.aimX = game.aim;
});

el.field.addEventListener('pointermove', event => {
  if (!event.isPrimary) return;
  const { x, y } = localPointer(event);
  if (pointer === event.pointerId || (event.pointerType === 'mouse' && inDropZone(y))) game.setAim(x);
});

el.field.addEventListener('pointerup', event => {
  if (pointer !== event.pointerId) return;
  pointer = null;
  if (game.drop(localPointer(event).x)) syncUI();
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  el.field.addEventListener(type, event => {
    if (pointer === event.pointerId) pointer = null;
  });
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const { code } = event;
  if (code === 'Tab' && !el.dialog.hidden) {
    const visible = actionButtons.filter(button => !button.hidden);
    const edge = visible[event.shiftKey ? 0 : visible.length - 1];
    if (document.activeElement === edge || !visible.includes(document.activeElement)) {
      event.preventDefault();
      visible[event.shiftKey ? visible.length - 1 : 0].focus();
    }
  }
  if (code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (game.phase !== 'playing') return;
  if (code === 'ArrowLeft' || code === 'ArrowRight') {
    event.preventDefault();
    game.setAim(game.aim + (code === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 22 : 8));
  }
  if (code === 'Space' && event.target.tagName !== 'BUTTON') {
    event.preventDefault();
    if (!event.repeat && sendAction('drop')) syncUI();
  }
});

for (const level of LEVELS) el.stages.add(new Option(level.label + ' · ' + level.name, String(Number(level.label))));
makeQueue();
syncUI();

el.play.addEventListener('click', () => sendAction('start'));
el.pause.addEventListener('click', () => sendAction('pause'));
el.drop.addEventListener('click', () => { if (sendAction('drop')) syncUI(); });
el.stages.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(el.stages.value) }));
el['dialog-primary'].addEventListener('click', () => sendAction(dialogAction));
el.retry.addEventListener('click', () => sendAction('restart'));
el.menu.addEventListener('click', () => sendAction('menu'));
el.sound.setAttribute('aria-pressed', 'false');
el.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  el.sound.setAttribute('aria-pressed', String(muted));
  el.sound.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
  el.sound.title = el.sound.getAttribute('aria-label');
});

const resize = () => renderer.resize();
new ResizeObserver(resize).observe(el.field);
resize();

function frame(timestamp) {
  const dt = frameTime ? Math.min(0.05, Math.max(0, (timestamp - frameTime) / 1000)) : 0;
  frameTime = timestamp;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= PHYSICS.step && game.phase === 'playing') {
      game.step(PHYSICS.step);
      accumulator -= PHYSICS.step;
    }
  } else accumulator = 0;
  for (const event of game.drainEvents()) {
    renderer.burst(event);
    audio.play(event);
    if (event.type === 'win' || event.type === 'loss') reveal = renderer.reduce.matches ? 0.08 : 0.72;
    if (event.type !== 'impact') syncUI();
  }
  if (reveal > 0) {
    reveal -= dt;
    if (reveal <= 0) showDialog();
  }
  const displayDt = game.phase === 'paused' ? 0 : dt;
  clock += displayDt;
  renderer.draw(game, clock, displayDt);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('bottle-fill-puzzle');
