import { bootstrapGameSdk } from './sdk.js';
import { BLOCKS, FIELD, LEVELS, TRAY } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PastureAudio } from './audio.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const game = new Game();
const sound = new PastureAudio();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let renderer;

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  if (!request || typeof request !== 'object') return false;
  switch (request.type ?? request.action) {
    case 'start':
      if (request.level !== undefined && !Number.isInteger(request.level)) return false;
      return enterRound(game.start(request.level === undefined ? game.level : request.level - 1));
    case 'restart':
      return enterRound(game.start());
    case 'next_level':
      return enterRound(game.next());
    case 'select_stage':
      if (game.phase === 'playing' || !Number.isInteger(request.level) || !game.select(request.level - 1)) return false;
      renderer.reset();
      showScene();
      return true;
    case 'stage_select':
      game.select(game.level);
      renderer.reset();
      showScene();
      return true;
    case 'pause':
      if (!game.pause()) return false;
      renderer.hover = null;
      showScene();
      return true;
    case 'resume':
      if (!game.resume()) return false;
      showScene();
      return true;
    case 'tap':
    case 'pick':
    case 'select_tile': {
      const tile = Number.isFinite(request.x) && Number.isFinite(request.y) ? game.at(request.x, request.y) : null;
      return pick(request.tileId ?? request.id ?? tile?.id);
    }
    default:
      return false;
  }
}

window.__omGame = Object.freeze({
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
});

renderer = new Renderer(ui.board, reducedMotion);

const countFormat = new Intl.NumberFormat();
const stageNumber = level => String(level + 1).padStart(2, '0');
const announce = message => { ui.announcement.textContent = message; };

for (const [index, level] of LEVELS.entries()) {
  ui['stage-select'].add(new Option(`${stageNumber(index)} · ${level.name}`, String(index + 1)));
}

function updateHud() {
  const stage = LEVELS[game.level];
  const { score, moves, total, tray } = game.stats();
  ui['stage-number'].textContent = `Stage ${stageNumber(game.level)} / ${LEVELS.length}`;
  ui['stage-name'].textContent = stage.name;
  ui.score.textContent = countFormat.format(score);
  ui['progress-track'].setAttribute('aria-valuemax', String(total));
  ui['progress-track'].setAttribute('aria-valuenow', String(moves));
  ui['progress-fill'].style.transform = `scaleX(${moves / total})`;
  ui['progress-count'].textContent = `${moves} / ${total}`;
  ui['board-tip'].textContent = tray === TRAY.capacity - 1 ? 'One slot left!' : 'Tap bright tiles to make triples';
}

function showScene({ focus = true } = {}) {
  const phase = game.state().phase;
  const ready = phase === 'ready';
  const modal = phase === 'paused' || phase === 'win' || phase === 'loss';
  const final = game.level === LEVELS.length - 1;
  ui['title-panel'].hidden = !ready;
  ui.hud.hidden = ready;
  ui.controls.hidden = ready;
  ui.controls.inert = modal;
  ui.board.inert = ready || modal;
  ui['dialog-screen'].hidden = !modal;

  if (ready) {
    const stage = LEVELS[game.level];
    ui['stage-select'].value = String(game.level + 1);
    ui['stage-detail'].textContent = `${stage.difficulty} · ${game.tiles.length} blocks · ${stage.layers.length} layers`;
    if (focus) ui.play.focus({ preventScroll: true });
    return;
  }

  updateHud();
  if (!modal) {
    if (focus) ui.board.focus({ preventScroll: true });
    return;
  }

  const scenes = {
    paused: ['Ⅱ', 'Taking a breather?', 'Your stack will be right here.', 'Resume', 'resume'],
    win: ['✦', final ? 'Pasture champion!' : 'Stage cleared!',
      final ? 'You cleared the Grand Parade.' : game.level === 1 ? 'You conquered the Woolly Gauntlet.' : 'Every block found its match.',
      final ? 'Choose a stage' : 'Next stage', final ? 'stage_select' : 'next_level'],
    loss: ['!', 'Tray full', 'Clear triples sooner to make room for the next block.', 'Try again', 'restart'],
  };
  const [badge, title, copy, button, action] = scenes[phase];
  ui.dialog.dataset.phase = phase;
  ui['dialog-badge'].textContent = badge;
  ui['dialog-stage'].textContent = `Stage ${stageNumber(game.level)} · ${LEVELS[game.level].name}`;
  ui['dialog-title'].textContent = title;
  ui['dialog-copy'].textContent = copy;
  ui['result-stats'].hidden = phase === 'paused';
  ui['result-score'].textContent = countFormat.format(game.score);
  ui['result-combo'].textContent = `${game.bestCombo}×`;
  ui['dialog-action'].textContent = button;
  ui['dialog-action'].dataset.action = action;
  ui['dialog-menu'].hidden = action === 'stage_select';
  ui['dialog-retry'].hidden = phase === 'loss';
  if (focus) ui['dialog-action'].focus({ preventScroll: true });
}

function enterRound(started) {
  if (!started) return false;
  renderer.reset();
  sound.play('start');
  showScene();
  announce(`Stage ${game.level + 1}, ${LEVELS[game.level].name}. ${game.remaining} tiles.`);
  return true;
}

function pick(id) {
  const event = game.pick(id);
  if (!event) return false;
  const name = BLOCKS[event.tile.kind].name;
  renderer.feedback(event, game);

  if (event.rejected) {
    sound.play('blocked');
    announce(`${name} is covered.`);
    return false;
  }

  if (renderer.cursor === id) renderer.cursor = null;
  sound.play('pick', event.tile.kind);
  if (event.points) sound.play('triple', event.tile.kind, event.combo);
  updateHud();
  announce(`${event.points ? `${name} triple cleared.` : `${name} added.`} ${game.tray.length} of ${TRAY.capacity} tray slots used.`);

  if (event.phase === 'victory' || event.phase === 'gameover') {
    sound.play(event.phase === 'victory' ? 'win' : 'loss');
    showScene();
  }
  return true;
}

function startWithSound(action) {
  sound.unlock();
  sendAction(action);
}

ui.play.addEventListener('click', () => startWithSound('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.sound.addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  ui.sound.setAttribute('aria-pressed', String(!sound.muted));
  if (!sound.muted) {
    sound.unlock();
    sound.play('pick');
  }
});
ui['stage-select'].addEventListener('change', () => {
  game.select(Number(ui['stage-select'].value) - 1);
  showScene({ focus: false });
});
ui['dialog-action'].addEventListener('click', () => startWithSound(ui['dialog-action'].dataset.action));
ui['dialog-menu'].addEventListener('click', () => sendAction('stage_select'));
ui['dialog-retry'].addEventListener('click', () => startWithSound('restart'));

function pointerPosition(event) {
  const rect = ui.board.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height,
  };
}

ui.board.addEventListener('pointerup', event => {
  if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
  sound.unlock();
  renderer.cursor = null;
  const { x, y } = pointerPosition(event);
  sendAction({ type: 'tap', x, y });
  if (game.phase === 'playing') ui.board.focus({ preventScroll: true });
});

ui.board.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || event.pointerType === 'touch') return;
  const { x, y } = pointerPosition(event);
  const tile = game.at(x, y);
  renderer.hover = tile?.id ?? null;
  ui.board.style.cursor = tile && !tile.blockers ? 'pointer' : 'default';
});
ui.board.addEventListener('pointerleave', () => { renderer.hover = null; });

const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function chooseTile(direction) {
  const free = game.tiles.filter(tile => !tile.removed && !tile.blockers);
  const current = game.tiles[renderer.cursor];
  let choice = free[0];
  if (current && direction) {
    const [dx, dy] = direction;
    let best = Infinity;
    choice = current;
    for (const target of free) {
      const x = target.x - current.x;
      const y = target.y - current.y;
      const forward = x * dx + y * dy;
      const side = Math.abs(x * dy - y * dx);
      const distance = forward + side * 2.3;
      if (forward > 1 && distance < best) {
        best = distance;
        choice = target;
      }
    }
  }
  renderer.cursor = choice?.id ?? null;
  if (choice) announce(`${BLOCKS[choice.kind].name}, available.`);
}

ui.board.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  const direction = arrows[event.key];
  if (direction) {
    event.preventDefault();
    chooseTile(direction);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (event.repeat) return;
    if (renderer.cursor === null) chooseTile();
    else {
      sound.unlock();
      pick(renderer.cursor);
    }
  }
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key !== 'Tab' || ui['dialog-screen'].hidden) return;
  const buttons = [...ui.dialog.querySelectorAll('button:not([hidden])')];
  const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
  if (document.activeElement !== edge) return;
  event.preventDefault();
  (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
});

new ResizeObserver(() => renderer.resize()).observe(ui.field);
renderer.resize();
showScene({ focus: false });
renderer.draw(game, 0);

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(0.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.step(dt);
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('cubic-sheep-match');
