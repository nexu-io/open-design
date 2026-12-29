import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, MAX_STEP, MODES, STAGES, WIDTH } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'board', 'menu', 'stage', 'play', 'hud', 'chapter', 'score', 'stage-title', 'hint', 'progress',
  'count', 'controls', 'pause', 'restart', 'sound', 'dialog', 'dialog-kicker', 'dialog-title',
  'dialog-summary', 'continue', 'stages', 'live',
].map(id => [id, byId(id)]));
const game = createGame();
const { state } = game;
const audio = createAudio();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const renderer = createRenderer(ui.board, reducedMotion);
const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
let activePointer = null;
let revealAt = 0;
let elapsed = 0;
let previousFrame;

window.__omGame = Object.freeze({
  getState() {
    const phase = phases[state.phase] ?? state.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => ({
    score: state.score, level: state.level + 1, tick: state.tick,
    progress: state.progress, total: state.items.length, combo: state.combo,
    elapsed: state.elapsed,
  }),
  sendAction,
  runSelfTests,
});

function sync() {
  const { phase, level, stage, score, progress, items } = state;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const complete = phase === 'victory';
  const dialog = paused || (complete && elapsed >= revealAt);
  ui.menu.hidden = !title;
  ui.hud.hidden = title;
  ui.controls.hidden = !playing;
  ui.dialog.hidden = !dialog;
  ui.board.tabIndex = playing ? 0 : -1;
  ui.stage.value = level + 1;
  ui.chapter.textContent = `${MODES[stage.mode].label}  /  Stage ${String(level + 1).padStart(2, '0')}`;
  ui.score.textContent = `${score.toLocaleString()} pts`;
  ui['stage-title'].textContent = stage.name;
  ui.hint.textContent = MODES[stage.mode].hint;
  ui.progress.max = items.length;
  ui.progress.value = progress;
  ui.count.textContent = `${progress} / ${items.length}`;
  if (!dialog) return;
  const final = level === STAGES.length - 1;
  ui['dialog-kicker'].textContent = paused ? 'TAKE YOUR TIME' : final ? 'COLLECTION COMPLETE' : 'STAGE CLEARED';
  ui['dialog-title'].textContent = paused ? 'Paused' : final ? 'Perfectly tidy' : 'Nicely done';
  ui['dialog-summary'].textContent = paused ? stage.name : `${stage.name} cleared · ${score.toLocaleString()} pts`;
  ui.continue.textContent = paused ? 'Resume' : final ? 'Play again' : 'Next stage';
}

function releasePointer() {
  if (activePointer === null) return;
  const pointer = activePointer;
  activePointer = null;
  if (ui.board.hasPointerCapture(pointer)) ui.board.releasePointerCapture(pointer);
}

function update(before) {
  for (const event of state.events.splice(0)) {
    renderer.emit(event);
    audio.play(event);
    if (event.points) ui.live.textContent = `${state.progress} of ${state.items.length} cleared. ${state.score} points.`;
    if (event.kind === 'reject') ui.live.textContent = state.stage.mode === 'pop'
      ? 'Finish the current wave first.' : 'Try another piece or tray.';
  }
  const justWon = before === 'playing' && state.phase === 'victory';
  if (justWon) {
    revealAt = elapsed + (reducedMotion ? 0 : .4);
  }
  sync();
  if (justWon && !ui.dialog.hidden) ui.continue.focus();
}

function sendAction(command) {
  const before = state.phase;
  const type = typeof command === 'string' ? command : command?.type;
  const accepted = game.action(command);
  if (accepted && ['start', 'restart', 'select_level', 'menu', 'next_level'].includes(type)) {
    releasePointer();
    renderer.clear();
    ui.live.textContent = '';
  }
  if (accepted && type === 'pause') releasePointer();
  update(before);
  if (accepted && before !== state.phase) {
    if (state.phase === 'playing') ui.board.focus({ preventScroll: true });
    if (state.phase === 'paused') ui.continue.focus();
    if (state.phase === 'title' && before !== 'title') ui.stage.focus();
  }
  return accepted;
}

function position(event) {
  const box = ui.board.getBoundingClientRect();
  return [(event.clientX - box.left) * WIDTH / box.width, (event.clientY - box.top) * HEIGHT / box.height];
}

ui.board.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || activePointer !== null || event.button !== 0) return;
  audio.unlock();
  state.focus = null;
  activePointer = event.pointerId;
  ui.board.setPointerCapture(activePointer);
  game.pointerDown(...position(event));
});
ui.board.addEventListener('pointermove', event => {
  if (event.pointerId === activePointer) game.pointerMove(...position(event));
});
ui.board.addEventListener('pointerup', event => {
  if (event.pointerId !== activePointer) return;
  const before = state.phase;
  game.pointerUp(...position(event));
  releasePointer();
  update(before);
});
function cancelPointer(event) {
  if (event.pointerId !== activePointer) return;
  state.drag = null;
  releasePointer();
}
ui.board.addEventListener('pointercancel', cancelPointer);
ui.board.addEventListener('lostpointercapture', cancelPointer);

ui.board.addEventListener('keydown', event => {
  if (state.phase !== 'playing') return;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const direction = directions[event.key];
  if (direction) {
    event.preventDefault();
    const nodes = [
      ...state.items.filter(game.available).map(({ x, y, id }) => ({ x, y, id })),
      ...state.targets.map(({ x, y, color }) => ({ x, y, target: color })),
    ];
    const current = nodes.find(node => node.id === state.focus?.id && node.target === state.focus?.target);
    if (!current) {
      state.focus = nodes[0];
      return;
    }
    const [dx, dy] = direction;
    let distance = Infinity;
    for (const node of nodes) {
      const x = node.x - current.x, y = node.y - current.y;
      if (x * dx + y * dy <= 0) continue;
      const cost = Math.hypot(x, y) + Math.abs(x * dy + y * dx) * 2;
      if (cost >= distance) continue;
      distance = cost;
      state.focus = node;
    }
  } else if (event.key === 'Enter' || event.key === ' ') {
    if (!state.focus) return;
    event.preventDefault();
    audio.unlock();
    const { x, y } = state.focus;
    sendAction({ type: 'tap', x, y });
  }
});
ui.board.addEventListener('blur', () => { state.focus = null; });
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (state.phase === 'playing') sendAction('pause');
  else if (state.phase === 'paused') sendAction('resume');
});

for (const [index, stage] of STAGES.entries()) {
  const number = String(index + 1).padStart(2, '0');
  ui.stage.add(new Option(`${number} · ${stage.name} / ${MODES[stage.mode].label}`, index + 1));
}
ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stage.value) }));
ui.play.addEventListener('click', () => { audio.unlock(); sendAction('start'); });
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.restart.addEventListener('click', () => sendAction('restart'));
ui.sound.addEventListener('click', () => {
  const enabled = audio.toggle();
  ui.sound.textContent = enabled ? 'Sound on' : 'Sound off';
  ui.sound.setAttribute('aria-pressed', enabled);
});
ui.continue.addEventListener('click', () => {
  audio.unlock();
  if (state.phase === 'paused') sendAction('resume');
  else if (state.level < STAGES.length - 1) sendAction('next_level');
  else {
    sendAction({ type: 'select_level', level: 1 });
    sendAction('start');
  }
});
ui.stages.addEventListener('click', () => sendAction('menu'));

function resize() {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  ui.board.width = Math.max(1, Math.round(ui.board.clientWidth * ratio));
  ui.board.height = Math.max(1, Math.round(ui.board.clientHeight * ratio));
  renderer.render(game, elapsed, 0);
}
new ResizeObserver(resize).observe(ui.board);

function frame(now) {
  const dt = Math.min(MAX_STEP, Math.max(0, (now - (previousFrame ?? now)) / 1000));
  previousFrame = now;
  elapsed += dt;
  game.advance(dt);
  renderer.render(game, elapsed, dt);
  if (state.phase === 'victory' && ui.dialog.hidden && elapsed >= revealAt) {
    sync();
    ui.continue.focus();
  }
  requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});
sync();
resize();
requestAnimationFrame(frame);
bootstrapGameSdk('ultimate-stress-box');
