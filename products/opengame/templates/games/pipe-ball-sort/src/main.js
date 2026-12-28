import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { COINS, LEVELS, STORAGE_SLOT } from './config.js';
import { Game, runSelfTests } from './game.js';
import { MintAudio } from './audio.js';

const $ = id => document.getElementById(id);
const game = new Game();
const player = { connected: true, x: 0, z: 0 };
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const ui = Object.fromEntries([
  'scene', 'title', 'stage-select', 'play', 'playfield', 'sound', 'pause', 'stage-number', 'stage-name',
  'target-coin', 'target-value', 'tray-inputs', 'effects', 'score', 'moves', 'trays', 'hint', 'deal', 'deals',
  'merge', 'overlay', 'dialog-tag', 'dialog-title', 'dialog-detail', 'continue', 'retry', 'menu', 'graphics-error',
].map(id => [id, $(id)]));

let renderer;
let trayButtons = [];
let combo = 0;
let comboTime = -Infinity;
let resultTimer = 0;
let saved = {};
try { saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {}; } catch {}
const audio = new MintAudio(!!saved.muted);
let stageChoice = Number.isInteger(saved.stage) && LEVELS[saved.stage] ? saved.stage : 0;

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return { selfId: 'player-1', players: { 'player-1': { ...player } }, phase, result: phase === 'win' || phase === 'loss' ? phase : null };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, moves: game.moves, merges: game.merges,
      openTrays: game.open, deals: game.rules.deals.length - game.dealt, seconds: game.seconds, combo,
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

function store() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ stage: stageChoice, muted: audio.muted })); } catch {}
}

function text(element, value) {
  if (element.textContent !== String(value)) element.textContent = value;
}

function soundLabel() {
  ui.sound.setAttribute('aria-pressed', audio.muted);
  ui.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function positionTrays() {
  if (!renderer) return;
  trayButtons.forEach((button, index) => {
    const { x, y } = renderer.project(index, .22);
    Object.assign(button.style, { left: `${x}px`, top: `${y}px`, width: `${renderer.scale * 1.43}px`, height: `${renderer.scale * 1.26}px` });
  });
}

function makeTrays() {
  trayButtons = game.stacks.map((_, index) => {
    const button = document.createElement('button');
    button.className = 'tray-input';
    button.addEventListener('click', () => {
      audio.unlock();
      dispatch({ type: 'tap', index });
    });
    return button;
  });
  ui['tray-inputs'].replaceChildren(...trayButtons);
  positionTrays();
}

function renderHud() {
  const { phase, rules } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const overlay = phase === 'paused' || (!resultTimer && (phase === 'victory' || phase === 'gameover'));
  ui.title.hidden = !title;
  ui.playfield.hidden = title;
  ui.playfield.inert = !playing;
  ui.pause.hidden = !playing;
  ui.overlay.hidden = !overlay;
  const coin = COINS[rules.target];
  text(ui['stage-number'], `Stage ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`);
  text(ui['stage-name'], rules.name);
  text(ui['target-coin'], coin.value);
  text(ui['target-value'], `${coin.value} chip`);
  ui['target-coin'].style.setProperty('--coin-color', coin.color);
  ui['target-coin'].style.setProperty('--coin-ink', coin.ink);
  ui['target-coin'].style.setProperty('--coin-edge', coin.edge);
  text(ui.score, game.score.toLocaleString('en'));
  text(ui.moves, game.moves);
  text(ui.trays, game.open);
  text(ui.deals, rules.deals.length - game.dealt);
  ui.deal.disabled = !playing || game.dealIndex() < 0;
  ui.merge.disabled = !playing || game.mergeIndex() < 0;

  const hint = game.event?.message ?? (game.event?.unlocked >= 0 ? 'New tray unlocked.' :
    game.mergeIndex() >= 0 ? 'A matching stack is full. Tap Merge.' :
    game.selected >= 0 ? 'Tap a matching top coin or an empty tray.' :
    game.dealIndex() >= 0 ? 'Tap a stack to sort, or deal into an empty tray.' : 'Tap a stack to pick up matching top coins.');
  text(ui.hint, hint);
  trayButtons.forEach((button, index) => {
    const stack = game.stacks[index];
    const description = index >= game.open ? 'locked' : stack.length
      ? `${stack.map(tier => COINS[tier].value).join(', ')} from bottom to top, ${stack.length} of ${rules.capacity} coins`
      : 'empty';
    button.setAttribute('aria-label', `Tray ${index + 1}, ${description}`);
    button.setAttribute('aria-pressed', game.selected === index);
    button.disabled = !playing;
  });

  if (overlay) {
    const won = phase === 'victory';
    const paused = phase === 'paused';
    text(ui['dialog-tag'], paused ? rules.name : won ? 'Stage cleared' : 'Out of moves');
    text(ui['dialog-title'], paused ? 'Paused' : won ? 'Freshly minted.' : 'Trays jammed.');
    text(ui['dialog-detail'], paused ? 'Your stacks will be here when you return.' :
      won ? `You minted the ${coin.value} chip in ${game.moves} moves and earned ${game.score.toLocaleString('en')} points.` :
        'Every available tray is blocked. Restart to try a different order.');
    text(ui.continue, paused ? 'Resume' : won ? game.level + 1 < LEVELS.length ? 'Next stage' : 'Choose stage' : 'Try again');
    ui.retry.hidden = !paused;
    if (!ui.overlay.contains(document.activeElement)) ui.continue.focus();
  }
}

function popup(index, label) {
  if (!renderer) return;
  const { x, y } = renderer.project(index, .83);
  const element = document.createElement('span');
  element.className = 'popup';
  element.style.left = `${x}px`;
  element.style.top = `${y}px`;
  element.textContent = label;
  element.addEventListener('animationend', () => element.remove(), { once: true });
  ui.effects.append(element);
}

function load(level, phase = 'playing') {
  clearTimeout(resultTimer);
  resultTimer = 0;
  combo = 0;
  comboTime = -Infinity;
  stageChoice = level;
  ui['stage-select'].value = level;
  store();
  game.load(level, phase);
  ui.effects.replaceChildren();
  if (renderer && phase !== 'title') renderer.build(game);
  renderer?.setTitle(phase === 'title');
  if (phase !== 'title') makeTrays();
  renderHud();
  if (phase !== 'title') trayButtons[0]?.focus();
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const index = action?.index ?? action?.tray;
  const level = action?.level;
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      load(Number.isInteger(level) && LEVELS[level] ? level : stageChoice);
      audio.play('start');
      return true;
    case 'restart':
      load(game.phase === 'title' ? stageChoice : game.level);
      audio.play('start');
      return true;
    case 'menu':
      load(game.level, 'title');
      ui.play.focus();
      return true;
    case 'pause':
    case 'resume':
      if (game.phase !== (type === 'pause' ? 'playing' : 'paused')) return false;
      game.phase = type === 'pause' ? 'paused' : 'playing';
      renderHud();
      if (type === 'resume') ui.pause.focus();
      return true;
    case 'next_level':
      if (game.phase !== 'victory') return false;
      if (!LEVELS[game.level + 1]) return dispatch('menu');
      load(game.level + 1);
      audio.play('start');
      return true;
  }
  if (game.phase !== 'playing') return false;
  if (type === 'tap' && (!Number.isInteger(index) || index < 0 || index >= game.stacks.length)) return false;
  if (type === 'merge' && index !== undefined && (!Number.isInteger(index) || index < 0 || index >= game.open)) return false;
  game.event = null;
  let changed;
  switch (type) {
    case 'tap': changed = game.tap(index); break;
    case 'deal': changed = game.deal(); break;
    case 'merge': changed = game.merge(index); break;
    default: return false;
  }
  const event = game.event;
  if (event) {
    renderer?.act(event, game);
    audio.play(game.phase === 'victory' ? 'win' : event.type, event.coins?.length);
    if (event.type === 'merge') {
      combo = game.seconds - comboTime <= 5 ? combo + 1 : 1;
      comboTime = game.seconds;
      popup(event.index, combo > 1 ? `+${event.points} · ${combo}× combo` : `+${event.points}`);
      if (event.unlocked >= 0) popup(event.unlocked, 'Unlocked');
    } else if (event.type === 'move') {
      popup(event.index, `+${event.coins.length * 5}`);
    }
  }
  if (game.phase === 'victory' || game.phase === 'gameover') {
    resultTimer = setTimeout(() => { resultTimer = 0; renderHud(); }, game.phase === 'victory' ? 665 : 330);
  }
  renderHud();
  return changed;
}

LEVELS.forEach((level, index) => {
  const option = document.createElement('option');
  option.value = index;
  option.textContent = `${String(index + 1).padStart(2, '0')} · ${level.name}`;
  ui['stage-select'].append(option);
});
ui['stage-select'].value = stageChoice;
ui['stage-select'].addEventListener('change', () => {
  stageChoice = Number(ui['stage-select'].value);
  store();
});

function bind(button, action) {
  button.addEventListener('click', () => {
    audio.unlock();
    dispatch(action);
  });
}
bind(ui.play, 'start');
bind(ui.pause, 'pause');
bind(ui.deal, 'deal');
bind(ui.merge, 'merge');
bind(ui.retry, 'restart');
bind(ui.menu, 'menu');
ui.continue.addEventListener('click', () => {
  audio.unlock();
  dispatch(game.phase === 'paused' ? 'resume' : game.phase === 'victory' ? 'next_level' : 'restart');
});
ui.sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  soundLabel();
  store();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') dispatch(game.phase === 'paused' ? 'resume' : 'pause');
  if (event.key !== 'Tab' || ui.overlay.hidden) return;
  const buttons = [...ui.overlay.querySelectorAll('button:not([hidden])')];
  const first = buttons[0];
  const last = buttons.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});

soundLabel();
renderHud();
import('./renderer.js').then(({ Renderer }) => {
  renderer = new Renderer(ui.scene);
  if (game.phase !== 'title') renderer.build(game);
  renderer.setTitle(game.phase === 'title');
  positionTrays();
  new ResizeObserver(() => { renderer.resize(); positionTrays(); }).observe(ui.scene);
}).catch(error => {
  ui['graphics-error'].hidden = false;
  console.error(error);
});

let previous = 0;
function frame(now) {
  const dt = previous ? Math.min(.033, Math.max(0, (now - previous) / 1000)) : 0;
  previous = now;
  if (game.phase === 'playing') game.update(dt);
  renderer?.render(dt, game);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('pipe-ball-sort');
