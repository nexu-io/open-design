import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PALETTE, RULES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { MosaicAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('field');
const scene = document.querySelector('.scene');
const game = new Game();
const renderer = new Renderer(canvas, scene);
const audio = new MosaicAudio();
const title = byId('title');
const setup = byId('setup');
const select = byId('stage-select');
const hud = byId('hud');
const controls = byId('controls');
const launchers = byId('launchers');
const overlay = byId('overlay');
const primary = byId('continue');
const retry = byId('retry');
const menu = byId('menu');
const pause = byId('pause');
const sound = byId('sound');
const score = byId('score');
const shots = byId('shot-count');
const pixels = byId('pixels');
const progress = document.querySelector('.progress');
const firstStageTip = byId('first-stage-tip');
const stageIndex = byId('stage-index');
const stageName = byId('stage-name');
const number = new Intl.NumberFormat();
let revealAt = null;
let shown = false;
let precedingTime;
let drawnLevel = -1;

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: dispatch,
  runSelfTests,
};

for (const [index, level] of LEVELS.entries()) {
  select.add(new Option(`${String(index + 1).padStart(2, '0')}  ·  ${level.name}`, String(index)));
}

function buildLaunchers() {
  launchers.replaceChildren();
  for (const id of game.colors) {
    const color = PALETTE[id];
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.color = id;
    button.style.setProperty('--gem-light', color.light);
    button.style.setProperty('--gem', color.face);
    button.style.setProperty('--gem-deep', color.deep);
    const gem = document.createElement('i');
    gem.setAttribute('aria-hidden', 'true');
    button.append(gem, document.createElement('span'));
    button.addEventListener('click', () => dispatch({ type: 'fire', color: id }));
    launchers.append(button);
  }
}

function sync() {
  const ready = game.phase === 'title';
  const playing = game.phase === 'playing';
  title.hidden = setup.hidden = !ready;
  hud.hidden = controls.hidden = ready;
  firstStageTip.hidden = !playing || game.level !== 0 || game.cleared > 0;
  controls.inert = !playing;
  overlay.hidden = !shown;
  if (drawnLevel !== game.level) {
    drawnLevel = game.level;
    select.value = String(game.level);
    stageIndex.textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
    stageName.textContent = LEVELS[game.level].name;
    buildLaunchers();
  }
  score.textContent = number.format(game.score);
  pixels.textContent = `${game.remaining} PIXELS LEFT`;
  shots.textContent = `${game.shots} ${game.shots === 1 ? 'SHOT' : 'SHOTS'} LEFT`;
  shots.classList.toggle('low', game.shots <= 2);
  const percent = Math.round(game.cleared / game.initial * 100);
  progress.setAttribute('aria-valuenow', String(percent));
  progress.firstElementChild.style.width = `${percent}%`;
  for (const [index, button] of Array.from(launchers.children).entries()) {
    const color = button.dataset.color;
    const remaining = game.board.filter((cell) => cell === color).length;
    button.disabled = !playing || remaining === 0;
    button.lastElementChild.textContent = remaining;
    button.setAttribute('aria-label', `${PALETTE[color].name} launcher, ${remaining} pixels`);
    button.setAttribute('aria-keyshortcuts', String(index + 1));
    button.title = `${PALETTE[color].name} · ${index + 1}`;
  }
}

function showOutcome() {
  shown = true;
  revealAt = null;
  const info = {
    paused: ['TAKE A BREATHER', 'Paused', 'Your mosaic is right here.', 'Resume'],
    victory: ['MOSAIC CLEARED', 'Brilliant!', `${number.format(game.score)} points · ${game.shots} shots to spare`,
      game.level === LEVELS.length - 1 ? 'Stage select' : 'Next stage'],
    gameover: ['OUT OF SHOTS', 'So close', `${game.remaining} pixels left in this mosaic.`, 'Try again'],
  }[game.phase];
  [byId('outcome-kicker').textContent, byId('outcome').textContent, byId('outcome-info').textContent, primary.textContent] = info;
  retry.hidden = game.phase === 'gameover';
  menu.hidden = game.phase === 'victory' && game.level === LEVELS.length - 1;
  sync();
  primary.focus({ preventScroll: true });
}

function launch(level) {
  if (!game.start(level)) return false;
  renderer.reset();
  revealAt = null;
  shown = false;
  audio.cue('start');
  return true;
}

function dispatch(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  if (navigator.userActivation?.isActive) audio.unlock();
  let accepted;
  switch (input.type ?? input.action) {
    case 'start':
      accepted = launch(input.level === undefined ? game.level : input.level - 1);
      break;
    case 'restart':
      accepted = launch(game.level);
      break;
    case 'next_level':
      accepted = game.level < LEVELS.length - 1 && launch(game.level + 1);
      break;
    case 'select_level':
      accepted = game.select(input.level - 1);
      break;
    case 'menu':
      game.phase = 'title';
      game.load(game.level);
      renderer.reset();
      shown = false;
      revealAt = null;
      accepted = true;
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      showOutcome();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      shown = false;
      accepted = true;
      break;
    case 'tap':
    case 'clear': {
      const { row, col } = input;
      const validCoords = Number.isInteger(row) && row >= 0 && row < RULES.rows &&
        Number.isInteger(col) && col >= 0 && col < RULES.columns;
      accepted = game.clearCell(input.index ?? (validCoords ? row * RULES.columns + col : -1));
      break;
    }
    case 'fire':
      accepted = game.fire(input.color);
      break;
    default:
      return false;
  }
  if (!accepted) return false;
  const events = game.events.splice(0);
  for (const event of events) {
    renderer.clear(event);
    audio.clear(event);
  }
  if (events.length && (game.phase === 'victory' || game.phase === 'gameover')) {
    if (game.phase === 'victory') renderer.celebrate();
    audio.cue(game.phase);
    revealAt = renderer.time + (renderer.motion.matches ? .18 : .78);
  }
  sync();
  return true;
}

byId('play').addEventListener('click', () => {
  if (dispatch('start')) pause.focus({ preventScroll: true });
});
select.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(select.value) + 1 }));
pause.addEventListener('click', () => dispatch('pause'));
primary.addEventListener('click', () => {
  const action = game.phase === 'paused' ? 'resume' : game.phase === 'gameover' ? 'restart'
    : game.level < LEVELS.length - 1 ? 'next_level' : 'menu';
  if (dispatch(action)) (action === 'menu' ? select : pause).focus({ preventScroll: true });
});
retry.addEventListener('click', () => {
  if (dispatch('restart')) pause.focus({ preventScroll: true });
});
menu.addEventListener('click', () => {
  if (dispatch('menu')) select.focus({ preventScroll: true });
});
sound.addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  sound.setAttribute('aria-pressed', String(audio.enabled));
});
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !event.isPrimary || game.phase !== 'playing') return;
  event.preventDefault();
  dispatch({ type: 'tap', index: renderer.hit(event.clientX, event.clientY) });
});
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType !== 'mouse' || game.phase !== 'playing') return;
  renderer.hover = renderer.hit(event.clientX, event.clientY);
  canvas.style.cursor = game.board[renderer.hover] ? 'pointer' : '';
});
canvas.addEventListener('pointerleave', () => {
  renderer.hover = -1;
  canvas.style.cursor = '';
});

document.addEventListener('keydown', (event) => {
  if (shown && event.key === 'Tab') {
    const buttons = [primary, retry, menu].filter((button) => !button.hidden);
    const first = buttons[0];
    const last = buttons.at(-1);
    if (!buttons.includes(document.activeElement) ||
        (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Escape' && (game.phase === 'paused' || game.phase === 'playing')) {
    event.preventDefault();
    if (game.phase === 'paused') {
      dispatch('resume');
      pause.focus({ preventScroll: true });
    } else dispatch('pause');
  }
  if (game.phase === 'playing' && /^[1-6]$/.test(event.key)) {
    dispatch({ type: 'fire', color: game.colors[Number(event.key) - 1] });
  }
});

function frame(time) {
  const dt = precedingTime === undefined ? 0 : Math.min(RULES.maxDelta, (time - precedingTime) / 1000);
  precedingTime = time;
  if (game.phase === 'playing') game.step();
  if (game.phase !== 'paused') renderer.advance(dt);
  if (revealAt !== null && renderer.time >= revealAt) showOutcome();
  renderer.draw(game);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('pixel-block-clear');
