import { bootstrapGameSdk } from './sdk.js';
import { FIELD, ITEMS, LEVELS } from './config.js';
import { clamp, runSelfTests, SiegeGame } from './game.js';
import { SiegeRenderer } from './renderer.js';
import { SiegeAudio } from './audio.js';

const game = new SiegeGame();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

function getState() {
  const phase = phases[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.cat.x, z: game.cat.z } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.index + 1, tick: game.tick, combo: game.combo,
    round: game.round + 1, playerHealth: game.cat.hp, rivalHealth: game.dog.hp,
    wind: game.wind, power: game.power,
  };
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const board = {
  title: byId('title'), hud: byId('hud'), overlay: byId('overlay'),
  picker: byId('stage-picker'), play: byId('play'), pause: byId('pause'),
  sound: byId('sound'), throw: byId('throw'), turn: byId('turn'), score: byId('score'),
  stageName: byId('stage-name'), stageNumber: byId('stage-number'),
  catHealth: byId('cat-health'), dogHealth: byId('dog-health'),
  catBar: byId('cat-bar'), dogBar: byId('dog-bar'), charge: byId('charge-bar'), guide: byId('charge-guide'),
  windArrow: byId('wind-arrow'), windLabel: byId('wind-label'),
  kicker: byId('outcome-kicker'), heading: byId('outcome-title'), copy: byId('outcome-copy'),
  proceed: byId('continue'), menu: byId('menu'),
};
const itemButtons = [...document.querySelectorAll('[data-item]')];
const renderer = new SiegeRenderer(canvas);
const audio = new SiegeAudio();
const formatNumber = new Intl.NumberFormat('en');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let pointer = null;
let keyboard = false;
let previousFrame = null;
let lastHud = '';
let lastPhase = '';

for (const [index, stage] of LEVELS.entries()) {
  board.picker.add(new Option(String(index + 1).padStart(2, '0') + '  ·  ' + stage.name, index + 1));
}
for (const button of itemButtons) button.title = ITEMS[button.dataset.item].hint;

function updateInterface(force = false) {
  const phase = game.phase;
  const inMatch = phase !== 'title';
  const showingOverlay = inMatch && phase !== 'playing';
  if (phase !== lastPhase) {
    const firstRender = !lastPhase;
    lastPhase = phase;
    board.title.hidden = inMatch;
    board.hud.hidden = !inMatch;
    board.hud.inert = showingOverlay;
    canvas.inert = phase !== 'playing';
    board.overlay.hidden = !showingOverlay;
    if (showingOverlay) {
      const win = phase === 'victory';
      const paused = phase === 'paused';
      const finalStage = game.index === LEVELS.length - 1;
      board.kicker.textContent = paused ? 'MATCH PAUSED' : win && finalStage ? 'BACKYARD CHAMPION' : game.stage.name.toUpperCase();
      board.heading.textContent = paused ? 'Time out' : win ? 'Yard secured!' : 'Dogs take it';
      board.copy.textContent = paused ? 'Your turn will be here when you return.'
        : win ? formatNumber.format(game.score) + ' points' : 'Try a different charge or bring a power-up.';
      board.proceed.textContent = paused ? 'RESUME' : win && !finalStage ? 'NEXT STAGE' : 'PLAY AGAIN';
      board.proceed.focus({ preventScroll: true });
    } else if (!firstRender) {
      (inMatch ? canvas : board.play).focus({ preventScroll: true });
    }
  }
  if (!inMatch) return;

  const power = Math.round(game.power * 100);
  board.charge.style.width = game.turn === 'charge' ? power + '%' : '0%';
  const signature = [phase, game.index, game.turn, game.round, game.cat.hp, game.dog.hp,
    game.score, game.wind, game.armed, ...Object.values(game.charges)].join('/');
  if (signature === lastHud && !force) return;
  lastHud = signature;

  board.stageName.textContent = game.stage.name;
  board.stageNumber.textContent = 'STAGE ' + String(game.index + 1).padStart(2, '0');
  board.catHealth.textContent = game.cat.hp + ' / ' + game.cat.max;
  board.dogHealth.textContent = game.dog.hp + ' / ' + game.dog.max;
  board.catBar.style.width = game.cat.hp / game.cat.max * 100 + '%';
  board.dogBar.style.width = game.dog.hp / game.dog.max * 100 + '%';
  const wind = game.armed === 'sock' ? 0 : game.wind;
  board.windArrow.dataset.direction = !wind ? 'calm' : wind > 0 ? 'tail' : 'head';
  board.windLabel.textContent = game.armed === 'sock' ? 'Wind Sock armed'
    : !wind ? 'Wind calm' : (wind > 0 ? 'Tailwind ' : 'Headwind ') + Math.abs(wind);
  const turns = {
    aim: game.index === 0 && game.round === 0 ? 'Try two-thirds power' : 'Your shot',
    charge: 'Release to throw', counter: 'Dog lining up…', recover: 'Switching turns…',
    flight: game.shot?.owner === 'cat' ? 'Cat throws!' : 'Dog throws!',
  };
  board.guide.hidden = game.index !== 0 || game.round !== 0;
  board.turn.textContent = turns[game.turn];
  board.score.textContent = formatNumber.format(game.score) + ' PTS';
  board.throw.textContent = game.turn === 'charge' ? 'RELEASE TO THROW' : game.turn === 'aim' ? 'HOLD TO THROW' : 'WAIT FOR YOUR TURN';
  board.throw.disabled = phase !== 'playing' || !['aim', 'charge'].includes(game.turn);

  for (const button of itemButtons) {
    const id = button.dataset.item;
    button.querySelector('b').textContent = game.charges[id];
    if (id !== 'milk') button.setAttribute('aria-pressed', String(game.armed === id));
    button.disabled = phase !== 'playing' || game.turn !== 'aim' || game.charges[id] === 0
      || (id === 'milk' && game.cat.hp === game.cat.max);
  }
}

function sendAction(action, payload) {
  const input = typeof action === 'string' ? { ...payload, type: action } : action;
  const type = input?.type ?? input?.action;
  const requested = Number(input?.level ?? input?.stage);
  if (type === 'start' && Number.isInteger(requested)) game.select(requested);

  let changed;
  switch (type) {
    case 'start': changed = game.start(); break;
    case 'restart': changed = game.restart(); break;
    case 'pause': changed = game.pause(); break;
    case 'resume': changed = game.resume(); break;
    case 'next_level': changed = game.next(); break;
    case 'title': changed = game.title(); break;
    case 'select_stage': changed = game.select(requested); break;
    case 'primary':
    case 'primary_down':
    case 'charge':
    case 'charge_start': changed = game.charge(); break;
    case 'primary_up':
    case 'release':
    case 'charge_release': changed = game.release(); break;
    case 'cancel': changed = game.cancel(); break;
    case 'throw':
      changed = game.turn === 'charge' || game.charge();
      if (changed) {
        if (Number.isFinite(input.power)) game.power = clamp(input.power, FIELD.powerFloor, 1);
        changed = game.release();
      }
      break;
    case 'item':
    case 'use_item': changed = game.useItem(input.item ?? input.id); break;
    default: return false;
  }
  if (!changed) return false;
  if (['start', 'restart', 'next_level', 'title', 'pause'].includes(type)) {
    clearInput();
    if (type !== 'pause') renderer.clear();
    if (['start', 'restart', 'next_level'].includes(type)) game.events.push({ type: 'start' });
  }
  board.picker.value = String(game.index + 1);
  updateInterface();
  return true;
}

function clearInput() {
  const captured = pointer;
  pointer = null;
  keyboard = false;
  if (captured?.target.hasPointerCapture(captured.id)) captured.target.releasePointerCapture(captured.id);
}

function startPointer(event) {
  if (pointer || keyboard || event.button !== 0 || !sendAction('charge')) return;
  event.preventDefault();
  audio.unlock();
  const target = event.currentTarget;
  pointer = { id: event.pointerId, target };
  target.setPointerCapture(event.pointerId);
}

function endPointer(event) {
  if (pointer?.id !== event.pointerId) return;
  clearInput();
  sendAction(event.type === 'pointerup' ? 'release' : 'cancel');
}

for (const target of [canvas, board.throw]) {
  target.addEventListener('pointerdown', startPointer);
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) target.addEventListener(event, endPointer);
}
board.throw.addEventListener('click', event => {
  if (event.detail === 0) {
    audio.unlock();
    sendAction('throw', { power: .66 });
  }
});

board.picker.addEventListener('change', () => sendAction('select_stage', { stage: board.picker.value }));
board.play.addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
board.pause.addEventListener('click', () => sendAction('pause'));
board.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  board.sound.setAttribute('aria-pressed', String(muted));
  board.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
board.proceed.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction('restart');
});
board.menu.addEventListener('click', () => sendAction('title'));
for (const button of itemButtons) {
  button.addEventListener('click', () => {
    audio.unlock();
    sendAction('item', { item: button.dataset.item });
  });
}

window.addEventListener('keydown', event => {
  if (game.phase === 'title') return;
  if (event.code === 'Escape' && !event.repeat) {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  } else if (event.code === 'Tab' && !board.overlay.hidden) {
    const first = board.proceed;
    const last = board.menu;
    if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  } else if (event.code === 'Space' && (event.target === canvas || event.target === board.throw)) {
    event.preventDefault();
    if (!event.repeat && !pointer && sendAction('charge')) {
      audio.unlock();
      keyboard = true;
    }
  }
});
window.addEventListener('keyup', event => {
  if (event.code !== 'Space' || !keyboard) return;
  event.preventDefault();
  keyboard = false;
  sendAction('release');
});
window.addEventListener('blur', () => {
  clearInput();
  sendAction('cancel');
});

function resize() {
  const rect = canvas.getBoundingClientRect();
  const density = Math.min(devicePixelRatio || 1, 2.5);
  canvas.width = Math.max(1, Math.round(rect.width * density));
  canvas.height = Math.max(1, Math.round(rect.height * density));
  renderer.draw(game, 0);
}
new ResizeObserver(resize).observe(canvas);
resize();
updateInterface(true);

function frame(now) {
  const dt = previousFrame === null ? 0 : clamp((now - previousFrame) / 1000, 0, 1 / 30);
  previousFrame = now;
  game.step(dt);
  for (const event of game.events) {
    renderer.react(event);
    audio.play(event);
  }
  game.events.length = 0;
  if (reducedMotion.matches) renderer.shake = 0;
  renderer.draw(game, game.phase === 'paused' ? 0 : dt);
  updateInterface();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('cats-vs-dogs-td');
