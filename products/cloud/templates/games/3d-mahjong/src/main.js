import { bootstrapGameSdk } from './sdk.js';
import { BOARD, FACES, LEVELS } from './config.js';
import { MahjongGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const GLYPHS = {
  sound: '<path d="M11 5 6 9H3v6h3l5 4zM15 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
  muted: '<path d="M11 5 6 9H3v6h3l5 4zM16 10l5 5m0-5-5 5"/>',
  pause: '<path d="M9 5v14m6-14v14"/>',
  play: '<path d="m9 5 11 7-11 7z"/>',
  undo: '<path d="M9 5 4 10l5 5m-5-5h9a5 5 0 0 1 0 10h-2"/>',
  shuffle: '<path d="M3 6h3c5 0 7 12 12 12h3m-4-4 4 4-4 4M3 18h3c5 0 7-12 12-12h3m-4-4 4 4-4 4"/>',
  flip: '<path d="M10 7H5v12h13v-6M15 10l4-4-4-4m4 4h-6a4 4 0 0 0-4 4v3"/>',
  clear: '<path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3zm6 0v4m2-2h-4"/>',
  hint: '<path d="M8 15a6 6 0 1 1 8 0l-1 3H9zm2 6h4m-2-16v2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  victory: '<path d="M7 3h10v7a5 5 0 0 1-10 0zM7 5H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 4v5m-5 1h10"/>',
  gameover: '<path d="M3 6h18v12H3zm6 3v6m6-6v6"/>',
};

function glyph(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[name]}</svg>`;
}

const TIPS = {
  deal: 'Tap tiles to match three.',
  pick: 'Tap tiles to match three.',
  match: 'Three of a kind!',
  shuffle: 'The pile has been reshuffled.',
  flip: 'Turned face up.',
  clear: 'One triple cleared.',
  undo: 'Last move undone.',
  hint: 'Try the highlighted tiles.',
};

export function boot(THREE, backdropUrl) {
  const game = new MahjongGame();
  const audio = createAudio();
  const element = id => document.getElementById(id);
  const canvas = element('table');
  const titleScreen = element('title-screen');
  const overlay = element('overlay');
  const overlayPrimary = element('overlay-primary');
  const hud = element('hud');
  const deck = element('deck');
  const tip = element('tip');
  const stageSelect = element('stage-select');
  const tools = [...deck.querySelectorAll('[data-action]')];
  const modes = [...document.querySelectorAll('[data-mode]')];
  const muteButtons = [...document.querySelectorAll('[data-action="mute"]')];
  const format = new Intl.NumberFormat('en');
  let renderer;
  let focusIndex = 0;

  
let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
    getState: () => __omStateObj(game.phase),
    getStats: () => ({ ...(game.getStats()), tick: ++__omTick }),
    sendAction: dispatch,
    runSelfTests,
  };

  document.querySelectorAll('[data-icon]').forEach(icon => { icon.innerHTML = glyph(icon.dataset.icon); });
  LEVELS.forEach((level, index) => stageSelect.add(new Option(`${index + 1} · ${level.name}`, index + 1)));

  function refresh() {
    const state = game.phase;
    const stats = game.getStats();
    const onTitle = state === 'title';
    const inDialog = !onTitle && state !== 'playing';
    titleScreen.hidden = !onTitle;
    hud.hidden = deck.hidden = onTitle;
    overlay.hidden = !inDialog;
    hud.inert = deck.inert = inDialog;
    stageSelect.value = stats.level;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === game.mode));
    const level = LEVELS[game.level];
    element('stage-number').textContent = `Stage ${String(stats.level).padStart(2, '0')} / ${LEVELS.length}`;
    element('stage-name').textContent = level.name;
    element('score').textContent = format.format(stats.score);
    element('table-count').textContent = `${stats.remaining} on table`;
    element('tray-count').textContent = `Tray  ${stats.tray} / ${BOARD.traySize}`;
    const cleared = Math.round((stats.total - stats.remaining - stats.tray) / stats.total * 100);
    element('progress').firstElementChild.style.width = `${cleared}%`;
    element('progress').setAttribute('aria-valuenow', String(cleared));
    const nextTip = stats.tray === 6 && game.event.type !== 'hint' ? 'One slot left. Make a match or use Clear.' :
      (TIPS[game.event.type] ?? tip.textContent);
    if (tip.textContent !== nextTip) tip.textContent = nextTip;
    const hasHidden = game.tableTiles().some(tile => tile.hidden);
    for (const button of tools) {
      const tool = button.dataset.action;
      button.querySelector('b').textContent = stats[tool];
      button.setAttribute('aria-label', `${tool}, ${stats[tool]} remaining`);
      button.disabled = state !== 'playing' || stats[tool] === 0 ||
        (tool === 'undo' && !game.history.length) || (tool === 'flip' && !hasHidden);
    }
    for (const button of muteButtons) {
      const muted = audio.isMuted();
      button.setAttribute('aria-pressed', String(muted));
      button.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
      button.firstElementChild.innerHTML = glyph(muted ? 'muted' : 'sound');
      if (button.children.length > 1) button.lastElementChild.textContent = muted ? 'Sound off' : 'Sound on';
    }
    if (!inDialog) return;
    const lastStage = stats.level === LEVELS.length;
    const canUndo = stats.undo > 0 && game.history.length > 0;
    const details = {
      paused: ['Paused', 'Your tiles will be here when you return.', 'Resume', 'resume', 'pause'],
      victory: [lastStage ? 'Palace cleared' : 'Stage clear', `${format.format(stats.score)} points · ${stats.matches} triples`,
        lastStage ? 'Stage select' : 'Next stage', 'next_level', 'victory'],
      gameover: ['Tray full', canUndo ? 'Undo the last tile and look for a triple.' : 'Restart the stage for a fresh deal.',
        canUndo ? 'Undo last move' : 'Play again', canUndo ? 'undo' : 'restart', 'gameover'],
    }[state];
    const [heading, copy, label, action, icon] = details;
    element('overlay-icon').innerHTML = glyph(icon);
    element('overlay-title').textContent = heading;
    element('overlay-text').textContent = copy;
    overlayPrimary.textContent = label;
    overlayPrimary.dataset.action = action;
    element('overlay-restart').hidden = action === 'restart';
    element('overlay-restart').nextElementSibling.hidden = lastStage && state === 'victory';
  }

  function dispatch(action) {
    const type = typeof action === 'string' ? action : (action?.type ?? action?.action);
    if (type === 'mute') {
      audio.toggle();
      audio.unlock();
      refresh();
      return true;
    }
    const previous = game.phase;
    if (!game.action(action)) return false;
    if (game.event.type === 'deal') focusIndex = 0;
    renderer?.sync(game, game.event);
    audio.play(game.event.type, game.phase);
    refresh();
    if (previous !== game.phase) {
      if (game.phase === 'title') element('start').focus({ preventScroll: true });
      else if (!overlay.hidden) overlayPrimary.focus({ preventScroll: true });
      else if (previous !== 'title' && previous !== 'playing') canvas.focus({ preventScroll: true });
    }
    return true;
  }

  document.querySelector('.game').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.action !== 'mute') audio.unlock();
    if (button.dataset.action) dispatch(button.dataset.action);
    if (button.dataset.mode) dispatch({ type: 'select_mode', mode: button.dataset.mode });
  });
  stageSelect.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stageSelect.value) }));
  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
    audio.unlock();
    const id = renderer?.pick(event.clientX, event.clientY);
    if (id != null) dispatch({ type: 'pick', id });
  });

  canvas.tabIndex = 0;
  function focusTile(step) {
    const tiles = game.exposed();
    if (!tiles.length || game.phase !== 'playing') return;
    focusIndex = (focusIndex + step + tiles.length) % tiles.length;
    const tile = tiles[focusIndex];
    renderer?.focus(tile.id);
    tip.textContent = `${tile.hidden ? 'Face down' : FACES[tile.kind].label} · Enter to pick`;
  }
  canvas.addEventListener('blur', () => renderer?.focus(null));
  canvas.addEventListener('keydown', event => {
    if (game.phase !== 'playing') return;
    if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      focusTile(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
    }
    if (event.key === 'Enter' || event.code === 'Space') {
      event.preventDefault();
      audio.unlock();
      const tile = game.exposed()[focusIndex] ?? game.exposed()[0];
      if (tile) dispatch({ type: 'pick', id: tile.id });
      focusIndex = Math.min(focusIndex, Math.max(0, game.exposed().length - 1));
      focusTile(0);
    }
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (game.phase === 'playing') dispatch('pause');
      else if (game.phase === 'paused') dispatch('resume');
    }
    if (event.key === 'Tab' && !overlay.hidden) {
      const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
      const boundary = event.shiftKey ? buttons[0] : buttons.at(-1);
      if (document.activeElement === boundary || !overlay.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
      }
    }
  });

  // Keep a return to the tab intentional after a phone interruption.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.phase === 'playing') dispatch('pause');
  });

  refresh();
  try {
    renderer = createRenderer(THREE, canvas, backdropUrl, element('effects'));
    renderer.resize(game);
    renderer.sync(game, game.event);
    new ResizeObserver(() => renderer.resize(game)).observe(canvas);
  } catch (error) {
    console.error(error);
    element('render-error').hidden = false;
    element('start').disabled = true;
    return;
  }
  let lastTime = performance.now();
  function frame(time) {
    const dt = Math.max(0, Math.min(0.034, (time - lastTime) / 1000));
    lastTime = time;
    renderer.update(dt, game);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
bootstrapGameSdk('3d-mahjong');
