import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, TRAY_SIZE, TYPES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ToyAudio } from './audio.js';

const game = new Game();
const audio = new ToyAudio();
const $ = selector => document.querySelector(selector);
const host = $('.game');
const canvas = $('#world');
const hud = $('#hud');
const title = $('.title-screen');
const overlay = $('#overlay');
const select = $('#stages');
const tray = $('#tray');
const effectLayer = $('.effects');
const announcement = $('#announcement');
const continueButton = $('#continue');
const progress = $('.progress');
const boosterButtons = [...document.querySelectorAll('[data-booster]')];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let renderer;

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: dispatch,
  runSelfTests,
};

const slots = Array.from({ length: TRAY_SIZE }, () => {
  const slot = document.createElement('span');
  slot.className = 'slot';
  tray.append(slot);
  return slot;
});
LEVELS.forEach((level, index) => {
  select.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, index + 1));
});

function updateHUD(announce = false) {
  const { phase } = game.state();
  const stats = game.stats();
  const level = LEVELS[game.index];
  const total = level.mix.length / 3;
  const wasOpen = !overlay.hidden;
  host.dataset.phase = phase;
  title.hidden = phase !== 'ready';
  hud.hidden = phase === 'ready';
  select.value = stats.level;
  $('#previous').disabled = stats.level === 1;
  $('#next').disabled = stats.level === LEVELS.length;
  $('#round-number').textContent = `STAGE ${String(stats.level).padStart(2, '0')} / ${LEVELS.length}`;
  $('#round-name').textContent = level.name;
  $('#score').textContent = stats.score.toLocaleString('en-US');
  progress.setAttribute('aria-valuemax', total);
  progress.setAttribute('aria-valuenow', stats.matches);
  progress.firstElementChild.style.width = `${stats.matches / total * 100}%`;
  $('#progress-text').textContent = `${stats.matches} of ${total} trios`;
  $('#capacity').textContent = `${stats.tray} / ${TRAY_SIZE}`;
  tray.classList.toggle('danger', stats.tray >= TRAY_SIZE - 1);
  slots.forEach((slot, index) => {
    const piece = game.tray[index];
    if (slot.dataset.type === (piece?.type ?? '')) return;
    slot.dataset.type = piece?.type ?? '';
    slot.replaceChildren();
    if (!piece) return;
    const image = new Image();
    image.alt = TYPES[piece.type].name;
    if (renderer) image.src = renderer.icons[piece.type];
    slot.append(image);
  });
  for (const button of boosterButtons) {
    const type = button.dataset.booster;
    button.disabled = !game.canUse(type);
    button.querySelector('b').textContent = stats[type];
  }
  overlay.hidden = !(phase === 'paused' || phase === 'win' || phase === 'loss');
  hud.inert = !overlay.hidden;
  if (!overlay.hidden) {
    const final = stats.level === LEVELS.length;
    $('#message-title').textContent = { paused: 'Taking a catnap?', win: final ? 'All baskets cleared!' : 'Basket cleared!', loss: 'Tray full!' }[phase];
    $('#message-copy').textContent = {
      paused: 'Your basket will be right here.',
      win: `${stats.score.toLocaleString('en-US')} points · ${stats.matches} trios collected`,
      loss: 'Try finishing a trio before the last slot fills.',
    }[phase];
    const [label, action] = {
      paused: ['Resume', 'resume'], win: final ? ['Play again', 'restart'] : ['Next stage', 'next_level'],
      loss: ['Try again', 'restart'],
    }[phase];
    continueButton.textContent = label;
    continueButton.dataset.action = action;
    if (!wasOpen) continueButton.focus({ preventScroll: true });
  }
  if (announce) {
    const available = TRAY_SIZE - stats.tray;
    announcement.textContent = phase === 'playing'
      ? `${stats.matches} of ${total} trios. ${available} tray ${available === 1 ? 'slot' : 'slots'} open.`
      : '';
  }
}

function atSlot(index) {
  const target = slots[Math.min(index, TRAY_SIZE - 1)].getBoundingClientRect();
  const bounds = host.getBoundingClientRect();
  return { x: target.left + target.width / 2 - bounds.left, y: target.top + target.height / 2 - bounds.top };
}

function animateEffect(element, at, keyframes, options) {
  element.style.left = `${at.x}px`;
  element.style.top = `${at.y}px`;
  effectLayer.append(element);
  const animation = element.animate(keyframes, options);
  animation.onfinish = () => element.remove();
  animation.oncancel = () => element.remove();
}

function present(events, origin) {
  for (const event of events) {
    const kind = event.kind;
    if (kind === 'pick') {
      audio.play(kind, event.piece.id);
      if (reducedMotion || !renderer || !origin) continue;
      const target = atSlot(event.slot);
      const image = new Image();
      image.className = 'fly';
      image.alt = '';
      image.src = renderer.icons[event.piece.type];
      const dx = target.x - origin.x;
      const dy = target.y - origin.y;
      animateEffect(image, origin, [
        { transform: 'scale(1.12)' },
        { transform: `translate(${dx * .41}px, ${dy * .14 - 28}px) scale(1.22)`, offset: .39 },
        { transform: `translate(${dx}px, ${dy}px) scale(.74)`, opacity: .18 },
      ], { duration: 280, easing: 'cubic-bezier(.3,.1,.36,1)' });
      renderer.burst(event.piece.type, origin);
    } else if (kind === 'match') {
      audio.play(kind, event.combo);
      if (reducedMotion) continue;
      const at = { x: host.clientWidth / 2, y: atSlot(3).y - 44 };
      const popup = document.createElement('div');
      popup.className = 'popup';
      popup.textContent = event.combo > 1 ? `${event.combo}× combo  +${event.points}` : `Trio!  +${event.points}`;
      animateEffect(popup, at, [
        { transform: 'translateY(10px) scale(.8)', opacity: 0 },
        { transform: 'translateY(-5px) scale(1.1)', opacity: 1, offset: .19 },
        { transform: 'translateY(-59px) scale(.98)', opacity: 0 },
      ], { duration: 830, easing: 'ease-out' });
      renderer?.burst(event.type, { x: at.x, y: at.y - 16 }, true);
    } else audio.play(kind);
  }
}

function dispatch(action, inputPoint) {
  const type = typeof action === 'string' ? action : action?.type;
  const origin = inputPoint ?? (Number.isInteger(action?.id)
    ? renderer?.anchor({ id: action.id })
    : Number.isInteger(action?.index) && game.exposed()[action.index]
      ? renderer?.anchor(game.exposed()[action.index]) : null);
  const previousPile = game.pile;
  const previousTick = game.tick;
  if (!game.action(action)) return false;
  const restarted = game.tick === 0 && game.pile !== previousPile &&
    ['start', 'restart', 'next_level', 'select_level', 'menu'].includes(type);
  if (restarted) effectLayer.replaceChildren();
  updateHUD(true);
  if (['start', 'restart', 'next_level'].includes(type)) audio.play('start');
  present(game.events.splice(0), origin);
  if (restarted || previousTick === 0) renderer?.draw(0, game);
  return true;
}

$('#play').addEventListener('click', () => { audio.unlock(); dispatch('start'); });
$('#previous').addEventListener('click', () => dispatch({ type: 'select_level', level: game.index }));
$('#next').addEventListener('click', () => dispatch({ type: 'select_level', level: game.index + 2 }));
select.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(select.value) }));
$('#pause').addEventListener('click', () => dispatch('pause'));
$('#sound').addEventListener('click', event => {
  audio.muted = !audio.muted;
  audio.unlock();
  event.currentTarget.setAttribute('aria-pressed', audio.muted);
  event.currentTarget.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
});
$('#menu').addEventListener('click', () => { dispatch('menu'); $('#play').focus(); });
continueButton.addEventListener('click', () => {
  audio.unlock();
  dispatch(continueButton.dataset.action);
  $('#pause').focus();
});
for (const button of boosterButtons) {
  button.addEventListener('click', () => { audio.unlock(); dispatch(button.dataset.booster); });
}
canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing' || !renderer) return;
  const id = renderer.hit(event.clientX, event.clientY, game.exposed());
  if (id === null) return;
  event.preventDefault();
  audio.unlock();
  const { left, top } = canvas.getBoundingClientRect();
  dispatch({ type: 'pick', id }, { x: event.clientX - left, y: event.clientY - top });
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (dispatch(game.phase === 'paused' ? 'resume' : 'pause')) {
      event.preventDefault();
      if (game.phase === 'playing') $('#pause').focus();
    }
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const edge = event.shiftKey ? continueButton : $('#menu');
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? $('#menu') : continueButton).focus();
    }
  }
});

updateHUD();
try {
  renderer = new Renderer(canvas);
} catch (error) {
  $('#display-error').hidden = false;
  $('#play').disabled = true;
  console.error('Unable to start the 3D renderer', error);
}
let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min((now - previous) / 1000, .04));
  previous = now;
  game.step(dt);
  renderer?.draw(dt, game);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('catch-kitty-3d');
