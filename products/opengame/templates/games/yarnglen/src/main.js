import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, ISLANDS, LEVELS, MAX_DT, MOVES, WIDTH } from './config.js';
import { YarnGame, runSelfTests } from './game.js';
import { YarnRenderer } from './renderer.js';
import { YarnAudio } from './audio.js';

const dom = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const canvas = dom.world;
const game = new YarnGame();
const renderer = new YarnRenderer(canvas);
const audio = new YarnAudio();
const portrait = matchMedia('(max-aspect-ratio: 1/1)');
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const directions = Object.keys(MOVES);
let route = [];
let routeAt = 0;
let dialogAt = 0;
let dialogAction = '';
let time = 0;
let message = '';
let gesture = null;

function hud() {
  const phase = phaseNames[game.phase];
  const island = ISLANDS[game.level.island];
  const ready = phase === 'ready';
  const modal = phase === 'paused' || ((phase === 'win' || phase === 'loss') && time >= dialogAt);
  dom.frame.dataset.phase = phase;
  dom.title.hidden = !ready;
  dom['play-hud'].hidden = ready;
  dom.veil.hidden = !modal;
  canvas.inert = phase !== 'playing';
  dom.sound.parentElement.inert = modal;
  dom['play-hud'].inert = modal;
  if (canvas.tabIndex !== (phase === 'playing' ? 0 : -1)) canvas.tabIndex = phase === 'playing' ? 0 : -1;

  dom.stage.value = String(game.index);
  dom['island-index'].textContent = String(game.level.island + 1).padStart(2, '0');
  dom['island-preview'].textContent = island.name;
  dom.island.textContent = `ISLAND ${game.level.island + 1} OF ${ISLANDS.length} · ${island.name.toUpperCase()}`;
  dom['stage-name'].textContent = game.level.name;
  dom.tip.textContent = game.level.hint;
  dom.yarn.textContent = `${game.yarn} / ${game.level.capacity}`;
  if (dom.spools.children.length !== game.level.capacity) {
    dom.spools.replaceChildren(...Array.from({ length: game.level.capacity }, () => document.createElement('i')));
  }
  [...dom.spools.children].forEach((spool, i) => spool.classList.toggle('filled', i < game.yarn));
  dom.blooms.textContent = `${game.blooms.size} / ${game.totalBlooms}`;
  dom.score.textContent = game.score.toLocaleString('en');
  dom.gear.textContent = game.level.hook ? `Deep-gap hook${game.level.rewind ? ` · Mend ${game.canRewind ? 'available' : 'used'}` : ''}` : '';
  if (dom.status.textContent !== message) dom.status.textContent = message;
  dom.sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  dom.sound.setAttribute('aria-pressed', String(!audio.muted));
  dom.rewind.hidden = !game.level.rewind;
  dom.rewind.disabled = !game.previous || !game.canRewind;
  if (!modal) return;

  const last = game.index === LEVELS.length - 1;
  const copy = {
    paused: ['A BREATHER', 'Paused', 'Your stitches are right where you left them.', 'Resume', 'resume'],
    loss: ['THE THREAD RAN OUT', 'Out of yarn', 'Try a different crossing to reach the next spool.', 'Try again', 'restart'],
    win: ['ISLAND PATH COMPLETE', last ? 'Journeys end' : 'Beautifully stitched',
      `${game.level.name} · ${game.score.toLocaleString('en')} points`,
      last ? 'Choose a stage' : 'Next stage', last ? 'stages' : 'next_level'],
  }[phase];
  const [kicker, title, caption, button, action] = copy;
  dom['dialog-kicker'].textContent = kicker;
  dom['dialog-title'].textContent = title;
  dom['dialog-copy'].textContent = caption;
  dom['dialog-primary'].textContent = button;
  dom['dialog-mend'].hidden = phase !== 'loss' || !game.previous || !game.canRewind;
  dom.stages.hidden = action === 'stages';
  dialogAction = action;
}

function load(index, phase) {
  game.load(index, phase);
  renderer.configure(game, portrait.matches);
  renderer.reset(game);
  route = [];
  gesture = null;
  message = '';
  dialogAt = 0;
}

function handleMove(event) {
  if (!event) return false;
  renderer.event(event, time);
  audio.play(event);
  switch (event.type) {
    case 'blocked':
      message = event.tile === '#' ? 'Bramble blocks this patch.' :
        event.tile === ' ' ? 'Look for a marked gap to cross.' :
        Number.isFinite(event.cost) ? `This gap needs ${event.cost} yarn.` : 'You need the deep-gap hook.';
      break;
    case 'stitch': message = `Stitched for ${event.cost} yarn. Cross again for free.`; break;
    case 'spool': message = `Picked up ${event.picked} yarn.`; break;
    case 'bloom':
      message = game.blooms.size === game.totalBlooms ?
        'All blooms gathered. Head for the pennant!' : `Bloom gathered. ${game.totalBlooms - game.blooms.size} to go.`;
      break;
    case 'rewind': message = 'Last step mended.'; break;
    case 'win': message = 'Path complete!'; break;
    default: message = event.tile === 'G' ? 'Gather every bloom to open this pennant.' : message;
  }
  if (game.phase === 'victory' || game.phase === 'gameover') {
    route = [];
    dialogAt = time + (renderer.motion ? .49 : .08);
    if (game.phase === 'gameover') {
      audio.play({ type: 'loss' });
      message = 'No yarn left for another crossing.';
    }
  }
  return event.type !== 'blocked';
}

function step(x, z) {
  return handleMove(game.move(x, z));
}

function tap(x, z) {
  if (!Number.isInteger(x) || !Number.isInteger(z)) return false;
  if (Math.abs(x - game.player.x) + Math.abs(z - game.player.z) === 1) return step(x, z);
  route = game.freeRoute(x, z, true);
  if (!route.length) {
    if (x !== game.player.x || z !== game.player.z) message = 'Tap a reachable tile. Stitch one gap at a time.';
    return false;
  }
  const point = route.shift();
  routeAt = time + .145;
  return step(point.x, point.z);
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const name = input.type ?? input.action;
  const before = game.phase;
  let accepted = true;
  switch (name) {
    case 'start':
      if (game.phase !== 'title') return false;
      load(game.index, 'playing');
      audio.play({ type: 'start' });
      break;
    case 'restart':
      load(game.index, 'playing');
      audio.play({ type: 'start' });
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      route = [];
      gesture = null;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.index === LEVELS.length - 1) return false;
      load(game.index + 1, 'playing');
      audio.play({ type: 'start' });
      break;
    case 'stages': load(game.index, 'title'); break;
    case 'select_level': {
      const index = input.index ?? (input.level - 1);
      if (game.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
      load(index, 'title');
      break;
    }
    case 'mute':
      audio.setMuted(typeof input.muted === 'boolean' ? input.muted : !audio.muted);
      break;
    case 'rewind':
    case 'undo':
      route = [];
      accepted = handleMove(game.rewind());
      break;
    case 'tap':
      if (game.phase !== 'playing') return false;
      route = [];
      accepted = tap(input.x, input.z);
      break;
    default: {
      if (game.phase !== 'playing') return false;
      const direction = name === 'move' || name === 'swipe' ? input.direction : name;
      const offset = directions.includes(direction) ? MOVES[direction] : null;
      route = [];
      if (offset) accepted = step(game.player.x + offset[0], game.player.z + offset[1]);
      else if (name === 'move') accepted = step(input.x, input.z);
      else return false;
    }
  }
  hud();
  if (before !== game.phase) {
    if (game.phase === 'playing') canvas.focus({ preventScroll: true });
    if (game.phase === 'title') dom.play.focus({ preventScroll: true });
    if (game.phase === 'paused') dom['dialog-primary'].focus({ preventScroll: true });
  }
  return accepted;
}

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, moves: game.moves,
      yarn: game.yarn, capacity: game.level.capacity, blooms: game.blooms.size, totalBlooms: game.totalBlooms,
      stitches: game.bridges.size, combo: game.combo, elapsed: game.elapsed,
    };
  },
  sendAction,
  runSelfTests,
};

LEVELS.forEach((level, index) => {
  const label = `${String(index + 1).padStart(2, '0')} · ${level.name}`;
  dom.stage.add(new Option(label, index));
});
const bindings = {
  play: 'start', pause: 'pause', restart: 'restart', sound: 'mute',
  rewind: 'rewind', 'dialog-mend': 'rewind', stages: 'stages',
};
for (const [id, action] of Object.entries(bindings)) {
  dom[id].addEventListener('click', () => {
    if (action !== 'mute') audio.unlock();
    sendAction(action);
  });
}
dom.stage.addEventListener('change', () => sendAction({ type: 'select_level', index: Number(dom.stage.value) }));
dom['dialog-primary'].addEventListener('click', () => { audio.unlock(); sendAction(dialogAction); });
document.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !dom.veil.hidden) {
    const buttons = [...dom.veil.querySelectorAll('button:not([hidden])')];
    const current = buttons.indexOf(document.activeElement);
    if ((event.shiftKey && current <= 0) || (!event.shiftKey && current === buttons.length - 1)) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
    }
  }
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  const key = event.key.toLowerCase();
  const direction = key.startsWith('arrow') ? key.slice(5) : { w: 'up', d: 'right', s: 'down', a: 'left' }[key];
  if (game.phase !== 'playing' || !directions.includes(direction) || event.altKey || event.metaKey || event.ctrlKey) return;
  event.preventDefault();
  if (event.repeat) return;
  audio.unlock();
  sendAction(direction);
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || gesture || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  gesture = null;
  if (Math.hypot(dx, dy) >= 19) {
    const direction = Math.abs(dy) < Math.abs(dx) * .24 ? (dx > 0 ? 'right' : 'left') :
      Math.abs(dx) < Math.abs(dy) * .24 ? (dy > 0 ? 'down' : 'up') :
      dx > 0 ? (dy > 0 ? 'right' : 'up') : (dy > 0 ? 'down' : 'left');
    sendAction(direction);
  } else {
    const rect = canvas.getBoundingClientRect();
    const tile = renderer.tileAt((event.clientX - rect.left) * WIDTH / rect.width,
      (event.clientY - rect.top) * HEIGHT / rect.height);
    if (tile) sendAction({ type: 'tap', x: tile.x, z: tile.z });
  }
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => { if (gesture?.id === event.pointerId) gesture = null; });
}

load(0, 'title');
hud();
let previous = performance.now();
function frame(now) {
  const dt = Math.min(MAX_DT, Math.max(0, (now - previous) / 1000));
  previous = now;
  time += dt;
  game.update(dt);
  if (game.phase === 'playing' && route.length && time >= routeAt) {
    const point = route.shift();
    if (!step(point.x, point.z)) route = [];
    routeAt = time + .145;
    hud();
  }
  if (dialogAt && time >= dialogAt) {
    dialogAt = 0;
    hud();
    dom['dialog-primary'].focus({ preventScroll: true });
  }
  renderer.draw(game, time, dt, portrait.matches);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('yarnglen');
