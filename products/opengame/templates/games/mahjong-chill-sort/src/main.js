import { bootstrapGameSdk } from './sdk.js';
import { FACES, LEVELS, RULES, VIEW } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TileAudio } from './audio.js';

const game = new Game();
const byId = (id) => document.getElementById(id);
const ui = Object.fromEntries([
  'table', 'title-screen', 'title-footer', 'play-screen', 'stage', 'play', 'previous', 'forward',
  'stage-number', 'stage-name', 'score', 'pause', 'progress', 'progress-fill', 'tray-count',
  'hint', 'hint-count', 'undo', 'undo-count', 'sound', 'sound-label', 'tip',
  'overlay', 'overlay-kicker', 'overlay-title', 'overlay-note', 'continue', 'retry', 'leave',
].map((id) => [id, byId(id)]));

const audio = new TileAudio(true);
const renderer = new Renderer(ui.table);
const panel = document.querySelector('.game');
const dialogs = {
  paused: ['Take your time', 'Table paused', 'Your tiles will be here when you’re ready.', 'Resume'],
  win: ['Table cleared', 'Beautifully sorted', '', 'Next stage'],
  loss: ['Sorting tray full', 'Out of room', 'Undo your last pick or start with a fresh deal.', 'Undo last pick'],
};
const instruction = 'Tap free tiles to collect three of a kind.';
const number = (level) => String(level + 1).padStart(2, '0');
const format = new Intl.NumberFormat('en-US');
let tip = instruction;
let focusTile = null;

for (const [level, stage] of LEVELS.entries()) {
  ui.stage.add(new Option(`${number(level)} · ${stage.name}`, level));
}

function refresh(previousPhase = game.phase, moveFocus = false) {
  const { phase, level } = game;
  const ready = phase === 'ready';
  const modal = dialogs[phase];
  ui['title-screen'].hidden = ready === false;
  ui['title-footer'].hidden = ready === false;
  ui['play-screen'].hidden = ready;
  ui['play-screen'].inert = Boolean(modal);
  ui.overlay.hidden = !modal;
  ui.table.tabIndex = phase === 'playing' ? 0 : -1;
  ui.stage.value = level;
  ui.previous.disabled = level === 0;
  ui.forward.disabled = level === LEVELS.length - 1;
  ui['stage-number'].textContent = `Stage ${number(level)} / ${LEVELS.length}`;
  ui['stage-name'].textContent = LEVELS[level].name;
  ui.score.textContent = format.format(game.score);
  const fraction = game.tiles.filter((tile) => tile.place === 'cleared').length / game.tiles.length;
  ui['progress-fill'].style.transform = `scaleX(${fraction})`;
  ui.progress.setAttribute('aria-valuenow', Math.round(fraction * 100));
  ui['tray-count'].textContent = `${game.tray.length} / ${RULES.capacity}`;
  ui['hint-count'].textContent = game.hints;
  ui['undo-count'].textContent = game.undos;
  ui.hint.disabled = !game.hints;
  ui.undo.disabled = !game.undos || !game.history.length;
  ui.sound.setAttribute('aria-pressed', audio.enabled);
  ui['sound-label'].textContent = audio.enabled ? 'Sound on' : 'Sound off';
  if (ui.tip.textContent !== tip) ui.tip.textContent = tip;
  if (modal) {
    const finalStage = level === LEVELS.length - 1;
    const canUndo = Boolean(game.undos && game.history.length);
    const [kicker, title, note, cta] = modal;
    ui['overlay-kicker'].textContent = kicker;
    ui['overlay-title'].textContent = phase === 'win' && finalStage ? 'Collection cleared' : title;
    ui['overlay-note'].textContent = phase === 'win' ? `${format.format(game.score)} points · ${LEVELS[level].name}`
      : phase === 'loss' && !canUndo ? 'Take a fresh deal and try a new route.' : note;
    ui.continue.textContent = phase === 'win' && finalStage ? 'Choose a stage'
      : phase === 'loss' && !canUndo ? 'New deal' : cta;
    ui.retry.hidden = phase === 'loss' && !canUndo;
    ui.leave.hidden = phase === 'win' && finalStage;
  }
  if (moveFocus && previousPhase !== phase) {
    const target = modal ? ui.continue : ready ? ui.play : ui.table;
    target.focus({ preventScroll: true });
  }
}

function sendAction(action, moveFocus = false) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const type = input.type ?? input.action;
  const previousPhase = game.phase;
  let accepted;
  switch (type) {
    case 'select_stage':
      accepted = game.select(input.level);
      break;
    case 'start':
    case 'restart':
    case 'next_level': {
      const target = type === 'next_level' ? game.level + 1 : input.level ?? game.level;
      if (type === 'next_level' && game.phase !== 'win') return false;
      accepted = game.start(target);
      if (accepted) {
        renderer.reset();
        renderer.layout(game.tiles);
        focusTile = null;
        tip = instruction;
        audio.play('start');
      }
      break;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      accepted = true;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      accepted = true;
      break;
    case 'home':
      accepted = game.home();
      renderer.reset();
      focusTile = null;
      tip = instruction;
      break;
    case 'tap':
    case 'pick':
    case 'pick_tile': {
      const id = input.id ?? input.tileId ?? renderer.hit(game, input.x, input.y)?.id;
      accepted = Number.isInteger(id) && game.pick(id);
      break;
    }
    case 'hint':
      accepted = game.hint();
      break;
    case 'undo':
      accepted = game.undo();
      break;
    default:
      return false;
  }
  if (game.events.length) {
    renderer.react(game.events, game);
    for (const event of game.events) {
      const face = FACES[event.tile.face][0];
      audio.play(event.type, event.combo ?? event.tile.face);
      switch (event.type) {
        case 'pick':
          tip = `${face} · ${event.match} of ${RULES.match}`;
          break;
        case 'match':
          tip = event.combo > 1 ? `${event.combo}× combo · ${face} cleared` : `${face} cleared`;
          break;
        case 'blocked':
          tip = 'Clear the tiles above this one first.';
          break;
        case 'hint':
          tip = `Try the highlighted ${face.toLowerCase()} tile.`;
          break;
        case 'undo':
          tip = `${face} returned to the table.`;
          break;
      }
    }
    game.events = [];
  }
  if (game.phase !== previousPhase && ['win', 'loss'].includes(game.phase)) audio.play(game.phase);
  refresh(previousPhase, moveFocus);
  return accepted;
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: ['win', 'loss'].includes(game.phase) ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.level + 1, tick: game.tick, combo: game.combo,
    elapsed: game.elapsed, tray: game.tray.length, hints: game.hints, undos: game.undos,
    tilesLeft: game.tiles.filter((tile) => tile.place !== 'cleared').length,
  }),
  sendAction,
  runSelfTests,
};

function command(action) {
  audio.unlock();
  return sendAction(action, true);
}

ui.play.onclick = () => command('start');
ui.stage.onchange = () => command({ type: 'select_stage', level: Number(ui.stage.value) });
ui.previous.onclick = () => command({ type: 'select_stage', level: game.level - 1 });
ui.forward.onclick = () => command({ type: 'select_stage', level: game.level + 1 });
ui.pause.onclick = () => command('pause');
ui.hint.onclick = () => command('hint');
ui.undo.onclick = () => command('undo');
ui.retry.onclick = () => command('restart');
ui.leave.onclick = () => command('home');
ui.continue.onclick = () => {
  if (game.phase === 'paused') command('resume');
  if (game.phase === 'win') command(game.level < LEVELS.length - 1 ? 'next_level' : 'home');
  if (game.phase === 'loss') command(game.undos && game.history.length ? 'undo' : 'restart');
};
ui.sound.onclick = () => {
  audio.enabled = !audio.enabled;
  audio.unlock();
  audio.play('hint');
  refresh();
};

ui.table.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  focusTile = null;
  const rect = ui.table.getBoundingClientRect();
  command({
    type: 'tap',
    x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height,
  });
});
ui.table.addEventListener('blur', () => { focusTile = null; });
ui.table.addEventListener('keydown', (event) => {
  if (game.phase !== 'playing') return;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const direction = directions[event.key];
  if (!direction && event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  const free = game.tiles.filter((tile) => game.isFree(tile));
  const current = free.find((tile) => tile.id === focusTile);
  if (!current) focusTile = free[0]?.id;
  if (direction && current) {
    const origin = renderer.points[current.id];
    const [dx, dy] = direction;
    const candidates = free.map((tile) => {
      const point = renderer.points[tile.id];
      const x = point.x - origin.x;
      const y = point.y - origin.y;
      return { tile, forward: x * dx + y * dy, side: Math.abs(x * dy - y * dx) };
    }).filter((candidate) => candidate.forward > 6);
    candidates.sort((a, b) => a.forward + 2 * a.side - b.forward - 2 * b.side);
    if (candidates.length) focusTile = candidates[0].tile.id;
  }
  if (direction) {
    const tile = game.tiles[focusTile];
    if (tile) {
      tip = `${FACES[tile.face][0]} · Press Enter to pick`;
      refresh();
    }
  } else if (focusTile !== null) {
    command({ type: 'pick', id: focusTile });
    focusTile = null;
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && ['paused', 'playing'].includes(game.phase)) {
    event.preventDefault();
    command(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.key === 'Tab' && !ui.overlay.hidden) {
    const buttons = [...ui.overlay.querySelectorAll('button')].filter((button) => !button.hidden);
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});

function resize() {
  const scale = Math.min(document.documentElement.clientWidth / VIEW.width,
    document.documentElement.clientHeight / VIEW.height, 1.25);
  panel.style.setProperty('--scale', scale);
  renderer.resize(scale);
}
let previousTime = null;
function frame(time) {
  const dt = previousTime === null ? 0 : Math.min(0.05, Math.max(0, (time - previousTime) / 1000));
  previousTime = time;
  game.step(dt);
  renderer.frame(game, dt, focusTile);
  requestAnimationFrame(frame);
}
window.addEventListener('resize', resize);
resize();
refresh();
requestAnimationFrame(frame);
bootstrapGameSdk('mahjong-chill-sort');
