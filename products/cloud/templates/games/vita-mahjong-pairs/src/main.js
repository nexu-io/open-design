import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { Game, buildBoard, deal, findPair, isFree } from './game.js';
import { Renderer } from './renderer.js';
import { MahjongAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const root = byId('game');
const canvas = byId('board');
const stage = byId('stage');
const overlay = byId('overlay');
const title = byId('title-screen');
const hud = byId('hud');
const controls = byId('controls');
const sound = byId('sound');
const game = new Game();
const audio = new MahjongAudio();
const renderer = new Renderer(canvas);
const format = new Intl.NumberFormat('en');

for (const [index, level] of LEVELS.entries()) {
  stage.add(new Option(`${String(index + 1).padStart(2, '0')}  ·  ${level.name}`, index));
}

function sync(previous) {
  const { phase, level } = game;
  const playing = phase === 'playing';
  const ready = phase === 'ready';
  const modal = !playing && !ready;
  const name = LEVELS[level].name;
  root.dataset.phase = phase;
  title.hidden = !ready;
  hud.hidden = controls.hidden = ready;
  overlay.hidden = !modal;
  controls.inert = sound.inert = canvas.inert = modal;
  canvas.tabIndex = playing ? 0 : -1;
  stage.value = level;
  byId('stage-preview').textContent = `${game.tiles.length / 2} pairs  ·  ${LEVELS[level].layers.length} ${LEVELS[level].layers.length === 1 ? 'layer' : 'layers'}`;
  byId('stage-number').textContent = `STAGE ${String(level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  byId('stage-name').textContent = name;
  byId('remaining').textContent = game.remaining / 2;
  byId('score').textContent = format.format(game.score);
  byId('shuffles').textContent = game.shuffles;
  byId('hint').disabled = !playing;
  byId('undo').disabled = !playing || !game.history.length;
  byId('shuffle').disabled = !playing || !game.shuffles;
  byId('pause').disabled = !playing;

  const primary = byId('dialog-primary');
  if (modal) {
    const final = level === LEVELS.length - 1;
    const lossAction = game.history.length ? ['undo', 'Undo last pair'] : ['shuffle', 'Shuffle tiles'];
    const [heading, copy, action, button] = {
      paused: ['Take a breath', 'Your garden will be here when you return.', 'resume', 'Resume'],
      win: [final ? 'Garden complete' : 'Stage cleared', `All pairs matched · ${format.format(game.score)} points`, final ? 'title' : 'next_level', final ? 'Choose stage' : 'Next stage'],
      loss: ['No open pairs', 'Undo your last pair or shuffle the remaining tiles to keep playing.', ...lossAction],
    }[phase];
    byId('dialog-stage').textContent = name.toUpperCase();
    byId('dialog-title').textContent = heading;
    byId('dialog-copy').textContent = copy;
    primary.textContent = button;
    primary.dataset.action = action;
    primary.hidden = phase === 'loss' && !game.history.length && !game.shuffles;
    overlay.querySelector('[data-action="title"]:last-child').hidden = action === 'title';
  }
  if (previous === phase) return;
  if (modal) (primary.hidden ? byId('dialog-retry') : primary).focus();
  else if (playing) canvas.focus({ preventScroll: true });
  else if (previous) byId('play').focus();
}

function notify(message) {
  byId('announcement').textContent = message;
}

function flushEvents(previous) {
  for (const event of game.events.splice(0)) {
    renderer.event(event);
    if (game.phase !== 'ready') audio.play(event);
    if (event.type === 'blocked') notify('This tile is covered or blocked on both sides.');
    if (event.type === 'match') notify(`Pair matched. ${game.remaining / 2} pairs left.`);
    if (event.type === 'hint') notify('A matching pair is highlighted.');
    if (event.type === 'mismatch') notify('Different tiles. The latest tile is selected.');
  }
  if (game.phase === 'win' && previous !== 'win') audio.play({ type: 'win' });
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const value = typeof action === 'object' && action
    ? action.tileId ?? action.id ?? action.level ?? action.value
    : undefined;
  if (type === 'tap' || type === 'click') {
    if (Number.isFinite(action?.x) && Number.isFinite(action?.y)) {
      return sendAction({ type: 'select_tile', tileId: renderer.hit(action.x, action.y) });
    }
    return sendAction({ type: 'select_tile', tileId: value });
  }
  const previous = game.phase;
  const handled = game.action(type, value);
  flushEvents(previous);
  if (handled) {
    sync(previous);
    renderer.draw(game, 0);
  } else if (type === 'shuffle' && ['playing', 'loss'].includes(game.phase) && game.shuffles) {
    notify('This position cannot be shuffled. Undo a pair or restart the stage.');
  }
  return handled;
}

function runSelfTests() {
  const run = (detail, check) => {
    try {
      return { pass: Boolean(check()), detail };
    } catch (error) {
      return { pass: false, detail: `${detail} · ${error.message}` };
    }
  };
  const seeded = () => {
    let state = 231;
    return () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  };
  const testGame = () => new Game(seeded());
  return {
    stage_deals: run('All ten layouts have a complete legal removal order.', () => LEVELS.every((level) => {
      const tiles = buildBoard(level);
      const order = deal(tiles, seeded());
      return order?.length * 2 === tiles.length && order.every(([a, b]) => {
        const legal = a.face === b.face && isFree(a) && isFree(b);
        a.active = b.active = false;
        return legal;
      });
    })),
    open_tile_rule: run('Covered tiles and tiles with both sides blocked are unavailable.', () => {
      const [a, b, c, d] = buildBoard({ layers: [[0, 0, 'XXX'], [0.5, 0, 'X']] });
      if (isFree(a) || isFree(b) || !isFree(c) || !isFree(d)) return false;
      d.active = false;
      return isFree(a) && !isFree(b);
    }),
    actions_and_tick: run('Only live simulation advances the tick and pausing stops it.', () => {
      const test = testGame();
      test.update(0.02);
      if (test.tick !== 0 || !test.action('start')) return false;
      test.update(0.02);
      test.action('pause');
      test.update(0.02);
      return test.tick === 1 && test.action('resume') && test.action('restart') && test.tick === 1;
    }),
    pair_and_undo: run('A legal pair scores, clears two tiles and can be restored.', () => {
      const test = testGame();
      test.start();
      const [a, b] = findPair(test.tiles);
      const count = test.remaining;
      test.pick(a.id);
      test.pick(b.id);
      return test.remaining === count - 2 && test.score === RULES.pairPoints &&
        test.undo() && test.remaining === count && test.score === 0 && a.active && b.active;
    }),
    hint_and_shuffle: run('Hint identifies a free pair and shuffle consumes one use.', () => {
      const test = testGame();
      test.start();
      if (!test.hint()) return false;
      const [a, b] = test.hintTiles.map((id) => test.tiles[id]);
      return a.face === b.face && isFree(a) && isFree(b) && test.shuffle() &&
        test.shuffles === RULES.shuffleLimit - 1 && Boolean(findPair(test.tiles));
    }),
    clear_and_advance: run('Clearing the final pair wins and advances to the next stage.', () => {
      const test = testGame();
      test.start();
      const [a, b] = findPair(test.tiles);
      test.tiles.forEach((tile) => { tile.active = tile === a || tile === b; });
      test.remaining = 2;
      test.pick(a.id);
      test.pick(b.id);
      return test.phase === 'win' && test.action('next_level') && test.level === 1;
    }),
    dead_board: run('A board with tiles left and no legal pairs enters the loss phase.', () => {
      const test = testGame();
      test.start();
      const [a, b] = findPair(test.tiles);
      const others = test.tiles.filter((tile) => tile !== a && tile !== b).slice(0, 2);
      test.tiles.forEach((tile) => { tile.active = tile === a || tile === b || others.includes(tile); });
      others[0].face = (a.face + 1) % 34;
      others[1].face = (a.face + 2) % 34;
      test.remaining = 4;
      return test.pick(a.id) && test.pick(b.id) && test.phase === 'loss' && test.undo() && test.phase === 'playing';
    }),
  };
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: ['win', 'loss'].includes(game.phase) ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score,
    level: game.level + 1,
    remaining: game.remaining,
    pairsLeft: game.remaining / 2,
    combo: game.combo,
    elapsed: game.elapsed,
    shuffles: game.shuffles,
    assists: game.assists,
    tick: game.tick,
  }),
  sendAction,
  runSelfTests,
};

stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) }));
root.addEventListener('click', (event) => {
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (event.target === sound) {
    audio.muted = !audio.muted;
    sound.setAttribute('aria-pressed', String(audio.muted));
    sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
    audio.unlock();
  }
  if (action) {
    audio.unlock();
    sendAction(action);
  }
});

function pointerTile(event) {
  const { left, top } = canvas.getBoundingClientRect();
  return renderer.hit(event.clientX - left, event.clientY - top);
}
canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  audio.unlock();
  renderer.focus = null;
  sendAction({ type: 'select_tile', tileId: pointerTile(event) });
});
canvas.addEventListener('pointermove', (event) => {
  renderer.hover = game.phase === 'playing' ? pointerTile(event) : null;
  canvas.style.cursor = isFree(game.tiles[renderer.hover] ?? { active: false }) ? 'pointer' : 'default';
});
canvas.addEventListener('pointerleave', () => { renderer.hover = null; });
canvas.addEventListener('blur', () => { renderer.focus = null; });

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
canvas.addEventListener('keydown', (event) => {
  if (game.phase !== 'playing') return;
  const direction = directions[event.key];
  const available = renderer.hitTiles.filter(({ tile }) => isFree(tile));
  const current = available.find(({ tile }) => tile.id === renderer.focus);
  if (direction) {
    event.preventDefault();
    if (!current) renderer.focus = available[0]?.tile.id ?? null;
    else {
      const [dx, dy] = direction;
      const candidates = available.map((p) => ({
        id: p.tile.id,
        forward: (p.x - current.x) * dx + (p.y - current.y) * dy,
        across: Math.abs((p.x - current.x) * dy + (p.y - current.y) * dx),
      })).filter((p) => p.forward > current.size * 0.16);
      candidates.sort((a, b) => a.forward + a.across * 2 - b.forward - b.across * 2);
      if (candidates.length) renderer.focus = candidates[0].id;
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    audio.unlock();
    if (current) sendAction({ type: 'select_tile', tileId: current.tile.id });
    else renderer.focus = available[0]?.tile.id ?? null;
  }
});

root.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const end = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === end) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
  }
});

let lastTime;
function frame(now) {
  const dt = lastTime === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  game.update(dt);
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => {
  renderer.resize();
  renderer.draw(game, 0);
}).observe(canvas);
sync();
renderer.resize();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('vita-mahjong-pairs');
