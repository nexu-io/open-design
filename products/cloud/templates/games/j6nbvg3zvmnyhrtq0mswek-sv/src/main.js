import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { DriftAudio } from './audio.js';

const game = new Game();
const audio = new DriftAudio();
const byId = id => document.getElementById(id);
const view = {
  cabinet: byId('cabinet'),
  canvas: byId('field'),
  title: byId('title-panel'),
  stage: byId('stage'),
  briefing: byId('briefing'),
  play: byId('play'),
  hud: byId('hud'),
  score: byId('score'),
  stageNumber: byId('stage-number'),
  stageName: byId('stage-name'),
  progress: byId('stage-progress'),
  tools: byId('flight-tools'),
  charge: byId('charge'),
  chargeMode: byId('charge-mode'),
  chargeTime: byId('charge-time'),
  result: byId('result-panel'),
  resultLabel: byId('result-label'),
  resultTitle: byId('result-title'),
  resultCopy: byId('result-copy'),
  primary: byId('primary'),
  primaryLabel: byId('primary-label'),
  stages: byId('stages'),
  footerCaption: byId('footer-caption'),
  pause: byId('pause'),
  sound: byId('sound'),
  soundLabel: byId('sound-label'),
};

const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const twoDigits = number => String(number).padStart(2, '0');
const movers = new Map([['ArrowUp', -1], ['KeyW', -1], ['ArrowDown', 1], ['KeyS', 1]]);
const keys = new Set();
const pointers = new Map();
let accumulator = 0;
let lastFrame;
let renderer;
let lastHud;

function clearInput() {
  keys.clear();
  for (const id of pointers.keys()) {
    if (view.canvas.hasPointerCapture(id)) view.canvas.releasePointerCapture(id);
  }
  pointers.clear();
  game.holdRewind(false);
}

function resetPresentation() {
  clearInput();
  accumulator = 0;
  renderer.reset();
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  switch (request?.type) {
    case 'start':
    case 'restart': {
      const stageIndex = Number.isInteger(request.level) ? request.level - 1 : game.stageIndex;
      if (stageIndex < 0 || stageIndex >= STAGES.length) return false;
      game.reset(stageIndex);
      resetPresentation();
      audio.begin();
      break;
    }
    case 'pause':
      if (!game.pause()) return false;
      clearInput();
      break;
    case 'resume':
      if (!game.resume()) return false;
      accumulator = 0;
      audio.unlock();
      break;
    case 'next_level':
      if (!game.next()) return false;
      resetPresentation();
      audio.begin();
      break;
    case 'stage_select':
      game.reset(game.stageIndex, 'title');
      resetPresentation();
      break;
    case 'select_level':
      if (game.phase !== 'title' || !Number.isInteger(request.level) || !STAGES[request.level - 1]) return false;
      game.reset(request.level - 1, 'title');
      break;
    case 'steer':
      return game.steer(request.y ?? (Number.isFinite(request.delta) ? game.targetY + request.delta : NaN));
    case 'up':
      return game.steer(game.targetY - 84);
    case 'down':
      return game.steer(game.targetY + 84);
    case 'rewind':
    case 'rewind_start':
      return game.holdRewind(request.held !== false);
    case 'rewind_end':
      return game.holdRewind(false);
    default:
      return false;
  }
  refresh();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: phase === 'ready' ? 0 : FIELD.shipX, z: phase === 'ready' ? 0 : game.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score,
      level: game.stageIndex + 1,
      tick: game.tick,
      elapsed: game.time,
      rewind: game.fuel,
      rewinding: Number(game.rewinding),
      passed: game.score / FIELD.points,
      goal: game.stage.patterns.length * FIELD.points,
    };
  },
  sendAction,
  runSelfTests,
};

renderer = new Renderer(view.canvas);
STAGES.forEach((stage, i) => view.stage.add(new Option(`${twoDigits(i + 1)} / ${stage.name}`, i)));
view.charge.max = FIELD.rewindSeconds;

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function refresh() {
  const phase = game.phase;
  const fuel = Math.floor((game.fuel + 1e-8) * 10) / 10;
  const hud = `${phase}:${game.stageIndex}:${game.score}:${fuel}:${game.rewinding}`;
  if (hud === lastHud) return;
  lastHud = hud;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const loss = phase === 'gameover';
  const finished = phase === 'victory' && game.stageIndex === STAGES.length - 1;
  const sceneChanged = view.cabinet.dataset.phase !== phase;
  view.cabinet.dataset.phase = phase;
  const danger = String(game.rewinding || loss);
  if (view.cabinet.dataset.danger !== danger) view.cabinet.dataset.danger = danger;
  view.title.hidden = !title;
  view.hud.hidden = title;
  view.tools.hidden = !playing;
  view.footerCaption.hidden = !title;
  view.pause.hidden = !playing;
  view.result.hidden = title || playing;
  view.stage.value = String(game.stageIndex);
  setText(view.briefing, game.stage.briefing);
  setText(view.score, String(game.score).padStart(4, '0'));
  setText(view.stageNumber, `STAGE ${twoDigits(game.stageIndex + 1)} / ${STAGES.length}`);
  setText(view.stageName, game.stage.name);
  if (view.progress.childElementCount !== game.stage.patterns.length) {
    view.progress.replaceChildren(...game.stage.patterns.map(() => document.createElement('i')));
  }
  const passed = game.score / FIELD.points;
  Array.from(view.progress.children).forEach((node, i) => {
    if (node.hasAttribute('data-passed') !== (i < passed)) node.toggleAttribute('data-passed');
  });
  if (view.charge.value !== fuel) view.charge.value = fuel;
  setText(view.chargeTime, `${fuel.toFixed(1)} S`);
  setText(view.chargeMode, game.rewinding ? 'REVERSING' : fuel === 0 ? 'BUFFER EMPTY' : 'REWIND BUFFER');
  if (!view.result.hidden) {
    setText(view.resultLabel, paused ? 'SIMULATION ON HOLD' : loss ? 'HULL FAILURE' : 'TRANSMISSION RECEIVED');
    setText(view.resultTitle, paused ? 'PAUSED' : loss ? 'BREACHED' : finished ? 'RELAY CLEAR' : 'STAGE CLEAR');
    setText(view.resultCopy, paused ? 'Resume when you’re ready.' : `${game.stage.name} · ${game.score} points`);
    setText(view.primaryLabel, paused ? 'RESUME' : loss ? 'RESTART' : finished ? 'REPLAY' : 'NEXT STAGE');
    if (sceneChanged) view.primary.focus({ preventScroll: true });
  } else if (title && sceneChanged) {
    view.play.focus({ preventScroll: true });
  } else if (playing && sceneChanged) {
    view.canvas.focus({ preventScroll: true });
  }
}

view.canvas.tabIndex = -1;
view.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(view.stage.value) + 1 }));
view.play.addEventListener('click', () => sendAction('start'));
view.pause.addEventListener('click', () => sendAction('pause'));
view.primary.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction('restart');
});
view.stages.addEventListener('click', () => sendAction('stage_select'));
view.sound.addEventListener('click', () => {
  audio.mute(!audio.muted);
  if (!audio.muted) audio.unlock();
  view.sound.setAttribute('aria-pressed', String(audio.muted));
  setText(view.soundLabel, audio.muted ? 'Sound off' : 'Sound on');
});

function rewindInput() {
  game.holdRewind(keys.has('Space') || Array.from(pointers.values()).some(pointer => pointer.side === 'rewind'));
}

view.canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  const rect = view.canvas.getBoundingClientRect();
  const side = event.clientX < rect.left + rect.width / 2 ? 'rewind' : 'steer';
  if (Array.from(pointers.values()).some(pointer => pointer.side === side)) return;
  event.preventDefault();
  pointers.set(event.pointerId, { side, y: event.clientY });
  view.canvas.setPointerCapture(event.pointerId);
  if (side === 'rewind') rewindInput();
});

view.canvas.addEventListener('pointermove', event => {
  const pointer = pointers.get(event.pointerId);
  if (pointer?.side !== 'steer') return;
  const delta = (event.clientY - pointer.y) * FIELD.height / view.canvas.clientHeight;
  pointer.y = event.clientY;
  if (!game.rewinding) game.steer(game.targetY + delta);
});

function releasePointer(event) {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  pointers.delete(event.pointerId);
  if (pointer.side === 'rewind') rewindInput();
}

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  view.canvas.addEventListener(type, releasePointer);
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (event.repeat || event.target === view.stage) return;
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (game.phase !== 'playing' || event.target.closest?.('button, select')) return;
  if (!movers.has(event.code) && event.code !== 'Space') return;
  event.preventDefault();
  if (event.repeat) return;
  keys.add(event.code);
  if (event.code === 'Space') rewindInput();
});

window.addEventListener('keyup', event => {
  if (keys.delete(event.code) && event.code === 'Space') rewindInput();
});

function suspendFlight() {
  if (game.phase === 'playing') sendAction('pause');
  else clearInput();
  lastFrame = undefined;
  accumulator = 0;
  audio.update(game.phase, false, game.stageIndex + 1);
}

window.addEventListener('blur', suspendFlight);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspendFlight();
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(FIELD.maxFrame, (now - lastFrame) / 1000);
  lastFrame = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= FIELD.step && game.phase === 'playing') {
      let direction = 0;
      for (const code of keys) direction += movers.get(code) ?? 0;
      if (direction && !game.rewindHeld) game.steer(game.y + Math.sign(direction) * FIELD.steering * FIELD.step);
      game.step(FIELD.step);
      accumulator -= FIELD.step;
      for (const event of game.events) {
        renderer.react(event);
        audio.cue(event.type, event.streak);
      }
      game.events.length = 0;
    }
    if (game.phase !== 'playing') clearInput();
    refresh();
  }
  audio.update(game.phase, game.rewinding, game.stageIndex + 1);
  renderer.draw(game, dt, now / 1000);
  requestAnimationFrame(frame);
}

refresh();
requestAnimationFrame(frame);
bootstrapGameSdk('j6nbvg3zvmnyhrtq0mswek-sv');
