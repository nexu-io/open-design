import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PROPS, RULES, TOOLS } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const room = byId('room');
const canvas = byId('scene');
const stage = byId('stage');
const audio = createAudio();
const { game, action, update, drain } = createGame();
const resultByPhase = { victory: 'win', gameover: 'loss' };
const phaseByName = { title: 'ready', victory: 'win', gameover: 'loss' };
let renderer;
let renderedPhase;
let renderedHud = '';
let gesture = null;

window.__omGame = {
  getState() {
    const { x, z } = game.targets[game.selected];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z } },
      phase: phaseByName[game.phase] ?? game.phase,
      result: resultByPhase[game.phase] ?? null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, remaining: game.targets.length - game.broken,
      broken: game.broken, hits: game.hits, time: game.mode === 'arcade' ? game.time : 0, combo: game.combo,
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

const panels = Object.fromEntries([
  'title', 'hud', 'belt', 'pause', 'overlay', 'overlay-label', 'overlay-title', 'summary',
  'continue', 'retry', 'rooms', 'room-name', 'score', 'broken', 'time', 'target', 'chain',
].map(id => [id, byId(id)]));
const progress = byId('progress').firstElementChild;
const tools = byId('tools');
for (const [i, level] of LEVELS.entries()) stage.add(new Option(`${String(i + 1).padStart(2, '0')} / ${level.name}`, i));
const toolButtons = TOOLS.map((tool, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tool';
  button.style.setProperty('--tool', tool.color);
  const digit = document.createElement('kbd');
  digit.textContent = index + 1;
  digit.setAttribute('aria-hidden', 'true');
  const name = document.createElement('b');
  name.textContent = tool.name;
  const description = document.createElement('small');
  description.textContent = tool.short;
  button.append(digit, name, description);
  button.addEventListener('click', () => dispatch({ type: 'tool', tool: index }));
  tools.append(button);
  return button;
});

function dispatch(input) {
  audio.unlock();
  if (!action(input)) return false;
  sync();
  return true;
}

function sync() {
  for (const event of drain()) {
    if (event.type === 'load') {
      gesture = null;
      renderer?.load(game);
      if (game.phase === 'playing') audio.cue('load');
    } else if (event.type === 'impact') {
      renderer?.impact(event);
      audio.impact(event);
    } else {
      audio.cue(event.type);
    }
  }
  renderUI();
}

function renderUI() {
  const { phase, mode, level, tool, selected, score, broken, time, combo, targets } = game;
  if (phase !== renderedPhase) {
    const previousPhase = renderedPhase;
    renderedPhase = phase;
    room.dataset.phase = phase;
    const isTitle = phase === 'title';
    const playing = phase === 'playing';
    const over = phase === 'victory' || phase === 'gameover';
    panels.title.hidden = !isTitle;
    panels.hud.hidden = !playing;
    panels.belt.hidden = !playing;
    panels.pause.hidden = !playing;
    panels.overlay.hidden = playing || isTitle;
    if (isTitle && previousPhase) byId('play').focus({ preventScroll: true });
    if (!playing && !isTitle) {
      const finalRoom = level === LEVELS.length - 1;
      panels['overlay-label'].textContent = LEVELS[level].name;
      panels['overlay-title'].textContent = {
        paused: 'Paused',
        victory: finalRoom ? 'Final room cleared' : 'Room cleared',
        gameover: 'Time’s up',
      }[phase];
      panels.summary.textContent = over
        ? `${broken}/${targets.length} smashed · ${score.toLocaleString('en-US')} points`
        : 'Your room is right where you left it.';
      panels.continue.textContent = {
        paused: 'Resume',
        victory: finalRoom ? 'Choose room' : 'Next room',
        gameover: 'Try again',
      }[phase];
      panels.rooms.hidden = phase === 'victory' && finalRoom;
      panels.retry.hidden = phase === 'gameover';
      panels.continue.focus({ preventScroll: true });
    }
  }

  if (phase === 'title') {
    stage.value = level;
    byId('arcade').setAttribute('aria-pressed', mode === 'arcade');
    byId('zen').setAttribute('aria-pressed', mode === 'zen');
  }
  const seconds = Math.ceil(time);
  const prop = targets[selected];
  const signature = [phase, mode, level, tool, selected, score, broken, seconds, combo, prop.hp].join();
  if (signature === renderedHud) return;
  renderedHud = signature;
  panels['room-name'].textContent = LEVELS[level].name;
  panels.score.textContent = score.toLocaleString('en-US');
  panels.broken.textContent = `${broken}/${targets.length}`;
  panels.time.textContent = mode === 'zen' ? '∞' : `0:${String(seconds).padStart(2, '0')}`;
  panels.time.parentElement.classList.toggle('urgent', mode === 'arcade' && seconds < 7);
  progress.style.width = `${100 * broken / targets.length}%`;
  panels.target.textContent = `${PROPS[prop.kind].name} · ${prop.hp}/${prop.maxHp} HP`;
  panels.chain.textContent = combo > 1 ? `${combo} CHAIN` : '';
  toolButtons.forEach((button, index) => button.setAttribute('aria-pressed', tool === index));
}

stage.addEventListener('change', () => dispatch({ type: 'title', level: Number(stage.value) }));
for (const mode of ['arcade', 'zen']) byId(mode).addEventListener('click', () => dispatch({ type: 'title', mode }));
byId('play').addEventListener('click', () => dispatch('start'));
panels.pause.addEventListener('click', () => dispatch('pause'));
panels.retry.addEventListener('click', () => dispatch('restart'));
panels.rooms.addEventListener('click', () => dispatch('title'));
panels.continue.addEventListener('click', () => {
  const type = game.phase === 'paused' ? 'resume'
    : game.phase === 'gameover' ? 'restart'
      : game.level === LEVELS.length - 1 ? 'title' : 'next_level';
  dispatch(type);
});
byId('sound').addEventListener('click', event => {
  const muted = audio.toggle();
  event.currentTarget.textContent = muted ? 'Sound off' : 'Sound on';
  event.currentTarget.setAttribute('aria-pressed', muted);
});

function handleKeys(event) {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const { code, repeat } = event;
  if (code === 'Escape' || code === 'KeyP') {
    if (!repeat && dispatch(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (game.phase !== 'playing') return;
  if (code.startsWith('Arrow')) {
    event.preventDefault();
    dispatch({ type: 'move', direction: code.slice(5).toLowerCase() });
  } else if (code === 'Space' || (code === 'Enter' && !(event.target instanceof HTMLButtonElement))) {
    event.preventDefault();
    dispatch('smash');
  } else if (/^Digit[123]$/.test(code)) {
    dispatch({ type: 'tool', tool: Number(code.at(-1)) - 1 });
  }
}
window.addEventListener('keydown', handleKeys);

function tryHit(id) {
  if (id === null || gesture.hit.has(id)) return;
  if (dispatch({ type: 'smash', id })) gesture.hit.add(id);
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || gesture || !renderer) return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  const { clientX: x, clientY: y } = event;
  gesture = { pointer: event.pointerId, x, y, lastX: x, lastY: y, hit: new Set(), swiping: false };
});
canvas.addEventListener('pointermove', event => {
  if (gesture?.pointer !== event.pointerId || game.phase !== 'playing') return;
  const { clientX: x, clientY: y } = event;
  const { x: startX, y: startY, lastX, lastY, swiping } = gesture;
  if (!swiping && Math.hypot(x - startX, y - startY) < RULES.swipeDistance) return;
  gesture.swiping = true;
  const samples = Math.min(12, Math.max(1, Math.ceil(Math.hypot(x - lastX, y - lastY) / 15)));
  for (let i = swiping ? 1 : 0; i <= samples; i++) {
    tryHit(renderer.pick(lastX + (x - lastX) * i / samples, lastY + (y - lastY) * i / samples));
    if (game.phase !== 'playing') break;
  }
  gesture.lastX = x;
  gesture.lastY = y;
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.pointer !== event.pointerId) return;
  if (game.phase === 'playing') tryHit(renderer.pick(event.clientX, event.clientY));
  gesture = null;
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, ({ pointerId }) => { if (gesture?.pointer === pointerId) gesture = null; });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && action('pause')) sync();
});

try {
  renderer = createRenderer(canvas, byId('popups'));
  new ResizeObserver(renderer.resize).observe(canvas);
} catch {
  canvas.setAttribute('aria-label', '3D graphics unavailable');
  document.querySelector('.lede').textContent = '3D graphics are unavailable. Use arrows and Space to play.';
}
sync();

let previousTime;
function frame(timestamp) {
  const dt = previousTime === undefined ? 0 : Math.min(RULES.maxDelta, Math.max(0, (timestamp - previousTime) / 1000));
  previousTime = timestamp;
  update(dt);
  sync();
  renderer?.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('smash-room');
