import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { CoveAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const select = byId('stage-select');
const controls = byId('controls');
const swap = byId('swap');
const play = byId('play');
const round = byId('round-panel');
const roundAction = byId('round-action');
const title = byId('title-panel');
const meter = byId('shot-meter');
const score = byId('score');
const audio = new CoveAudio();
const renderer = new Renderer(canvas);
const number = new Intl.NumberFormat('en-US');
const padded = index => String(index + 1).padStart(2, '0');
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const playerId = 'player-1';
let activePointer = null;
let roundReveal = 0;
let renderHud = true;
let nextColor = '';
let previous = null;

const game = new Game((type, info) => {
  renderer.event(type, info);
  audio.play(type, info);
  renderHud = true;
  if (type === 'victory' || type === 'gameover') roundReveal = renderer.time + (renderer.reduced.matches ? 0 : .55);
});

for (const [index, stage] of STAGES.entries()) {
  select.add(new Option(padded(index) + ' · ' + stage.name, index));
}
const spriteUrls = Object.fromEntries(Object.entries(renderer.sprites).map(([color, sprite]) => [color, sprite.toDataURL()]));

function syncHud() {
  renderHud = false;
  const { level, phase, misses, current, next, shot } = game;
  const stage = STAGES[level];
  const inGame = phase === 'playing';
  byId('stage-stamp').textContent = 'Stage ' + padded(level);
  score.textContent = number.format(game.score);
  byId('stage-name').textContent = stage.name;
  byId('stage-intel').hidden = controls.hidden = byId('hint').hidden = !inGame;
  title.hidden = phase !== 'title';
  canvas.tabIndex = inGame ? 0 : -1;
  while (meter.childElementCount !== stage.misses) {
    if (meter.childElementCount < stage.misses) meter.append(document.createElement('i'));
    else meter.lastElementChild.remove();
  }
  Array.from(meter.children).forEach((dot, index) => dot.classList.toggle('available', index < misses));
  meter.setAttribute('aria-label', misses + ' misses before the ceiling drops');
  swap.disabled = !inGame || Boolean(shot) || !next;
  swap.setAttribute('aria-label', next ? 'Swap ' + colorName(current) + ' crystal for ' + colorName(next) : 'Swap crystals');
  if (next !== nextColor) {
    nextColor = next;
    byId('next-gem').style.backgroundImage = next ? 'url("' + spriteUrls[next] + '")' : 'none';
  }

  const showRound = phase === 'paused' || (phase === 'victory' || phase === 'gameover') && renderer.time >= roundReveal;
  const wasHidden = round.hidden;
  round.hidden = !showRound;
  if (!showRound) return;
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const final = level === STAGES.length - 1;
  byId('round-title').textContent = paused ? 'Paused' : won ? (final ? 'Cove cleared!' : 'Stage clear!') : 'Out of room';
  byId('round-description').textContent = paused ? stage.name : won
    ? number.format(game.score) + ' points · ' + game.popped + ' crystals cleared'
    : 'The crystals reached the break line. Try banking around the lower clusters.';
  roundAction.textContent = paused ? 'Resume' : won ? (final ? 'Choose a stage' : 'Next stage') : 'Try again';
  byId('replay').hidden = !paused;
  byId('stages').hidden = won && final;
  if (wasHidden && (document.activeElement === canvas || document.activeElement === document.body)) {
    roundAction.focus({ preventScroll: true });
  }
}

function colorName(color) {
  return { A: 'teal', B: 'pink', C: 'amber', D: 'violet', E: 'green' }[color];
}

function cancelDrag() {
  if (activePointer !== null && canvas.hasPointerCapture(activePointer)) canvas.releasePointerCapture(activePointer);
  activePointer = null;
  game.aiming = false;
}

function load(level, phase = 'playing') {
  cancelDrag();
  renderer.reset();
  game.load(level, phase);
  select.value = level;
  if (phase === 'playing') {
    game.aiming = true;
    audio.play('start');
  }
}

function validLevel(level) {
  return Number.isInteger(level) && level >= 1 && level <= STAGES.length;
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data) return false;
  switch (data.type) {
    case 'start':
      if (data.level !== undefined && !validLevel(data.level)) return false;
      load(data.level === undefined ? game.level : data.level - 1);
      break;
    case 'restart':
      load(game.level);
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      cancelDrag();
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.level === STAGES.length - 1) return false;
      load(game.level + 1);
      break;
    case 'select_level':
      if (game.phase !== 'title' || !validLevel(data.level)) return false;
      load(data.level - 1, 'title');
      break;
    case 'title':
      load(game.level, 'title');
      break;
    case 'aim':
      return game.aim(data.x, data.y);
    case 'shoot':
    case 'fire':
      if ((data.x !== undefined || data.y !== undefined) && !game.aim(data.x, data.y)) return false;
      if (!game.fire()) return false;
      break;
    case 'swap':
      if (!game.swap()) return false;
      break;
    default:
      return false;
  }
  syncHud();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: playerId,
      players: { [playerId]: { connected: true, x: FIELD.launcherX, z: FIELD.launcherY } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, shots: game.shots, popped: game.popped,
      combo: game.combo, bankBounces: game.banks, remaining: game.board.size, misses: game.misses,
    };
  },
  sendAction,
  runSelfTests,
};

function useAction(action) {
  audio.unlock();
  if (!sendAction(action)) return;
  if (game.phase === 'playing') canvas.focus({ preventScroll: true });
  else if (game.phase === 'paused') roundAction.focus({ preventScroll: true });
  else if (game.phase === 'title') play.focus({ preventScroll: true });
}

play.addEventListener('click', () => useAction('start'));
select.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(select.value) + 1 }));
byId('pause').addEventListener('click', () => useAction('pause'));
byId('replay').addEventListener('click', () => useAction('restart'));
byId('stages').addEventListener('click', () => useAction('title'));
swap.addEventListener('click', () => useAction('swap'));
byId('mute').addEventListener('click', event => {
  event.currentTarget.setAttribute('aria-pressed', String(audio.toggle()));
});
roundAction.addEventListener('click', () => {
  const { phase, level } = game;
  if (phase === 'paused') useAction('resume');
  if (phase === 'gameover') useAction('restart');
  if (phase === 'victory') useAction(level === STAGES.length - 1 ? 'title' : 'next_level');
});

canvas.addEventListener('pointerdown', event => {
  if (activePointer !== null || event.button !== 0 || game.phase !== 'playing' || game.shot) return;
  event.preventDefault();
  audio.unlock();
  activePointer = event.pointerId;
  canvas.setPointerCapture(activePointer);
  const { x, y } = renderer.position(event.clientX, event.clientY);
  if (y < FIELD.launcherY - 8) game.aim(x, y);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== activePointer) return;
  const { x, y } = renderer.position(event.clientX, event.clientY);
  if (y < FIELD.launcherY - 8) game.aim(x, y);
  else game.aiming = false;
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== activePointer) return;
  const { x, y } = renderer.position(event.clientX, event.clientY);
  if (y < FIELD.launcherY - 8) sendAction({ type: 'shoot', x, y });
  cancelDrag();
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId === activePointer) cancelDrag();
  });
}

document.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const { key } = event;
  if (key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    useAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || event.target !== canvas) return;
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    event.preventDefault();
    const angle = game.angle + (key === 'ArrowLeft' ? -.045 : .045);
    game.aim(FIELD.launcherX + Math.sin(angle) * 150, FIELD.launcherY - Math.cos(angle) * 150);
  } else if ((key === ' ' || key === 'Enter') && !event.repeat) {
    event.preventDefault();
    useAction('shoot');
  } else if (key.toLowerCase() === 's' && !event.repeat) {
    useAction('swap');
  }
});

document.addEventListener('visibilitychange', () => {
  previous = null;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previous === null ? 0 : Math.min(.033, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (dt > 0 && game.phase === 'playing') game.update(dt);
  renderer.draw(game, dt);
  if (renderHud || ((game.phase === 'victory' || game.phase === 'gameover') && round.hidden && renderer.time >= roundReveal)) syncHud();
  requestAnimationFrame(frame);
}

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
syncHud();
requestAnimationFrame(frame);
bootstrapGameSdk('bubble-hex-dragon');
