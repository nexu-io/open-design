import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'save-girl-draw.v2';
const PLAYER = 'player-1';
const publicPhase = { title: 'ready', victory: 'win', gameover: 'loss' };
const $ = id => document.getElementById(id);
const canvas = $('field');
const sim = createGame();
const { game } = sim;

function readProgress() {
  try {
    const save = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    const scores = {};
    for (let i = 0; i < STAGES.length; i++) {
      const score = save?.scores?.[i];
      if (Number.isFinite(score) && score > 0) scores[i] = score;
    }
    return { scores, muted: save?.muted === true };
  } catch {
    return { scores: {}, muted: false };
  }
}

const progress = readProgress();
const audio = createAudio(progress.muted);
const renderer = createRenderer(canvas);
let pointer = null;
let selected = 0;
let shownPhase;
let previousFrame;
let lastInk = -1;
let lastMeter = '';
let lastTip = '';
let lastHint;
let selectedMenu = false;

function saveProgress() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress));
  } catch {
    // Play remains available in embedded contexts with storage disabled.
  }
}

function drawSoundButtons() {
  for (const id of ['title-sound', 'modal-sound']) {
    const element = $(id);
    element.setAttribute('aria-label', progress.muted ? 'Unmute sound' : 'Mute sound');
    element.setAttribute('aria-pressed', String(progress.muted));
    const mark = progress.muted ? '<path d="m15 9 6 6m0-6-6 6"/>' :
      '<path d="M15 9a4 4 0 0 1 0 6m2.5-8a7 7 0 0 1 0 10"/>';
    element.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3z"/>' + mark + '</svg>';
  }
}

function toggleMute() {
  progress.muted = !progress.muted;
  audio.setMuted(progress.muted);
  saveProgress();
  drawSoundButtons();
}

const number = index => String(index + 1).padStart(2, '0');

function updateStageMenu() {
  const stage = STAGES[selected];
  $('stages').innerHTML = `<span class="stage-number" aria-hidden="true">${number(selected)}</span><span><strong>${stage.name}</strong><small>Stage ${selected + 1} of ${STAGES.length}</small></span><span class="chevron" aria-hidden="true">⌄</span>`;
  $('stages').setAttribute('aria-expanded', String(selectedMenu));
  $('stage-menu').hidden = !selectedMenu;
  [...$('stage-grid').children].forEach((button, index) => {
    button.setAttribute('aria-current', String(index === selected));
    button.dataset.cleared = String(Boolean(progress.scores[index]));
    button.setAttribute('aria-label', `Stage ${index + 1}, ${STAGES[index].name}${progress.scores[index] ? ', cleared' : ''}`);
  });
}

function releasePointer() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
}

function load(index, phase = 'playing') {
  if (!sim.load(index, phase)) return false;
  selected = index;
  releasePointer();
  selectedMenu = false;
  renderer.reset();
  lastInk = -1;
  lastMeter = '';
  lastTip = '';
  lastHint = undefined;
  updateStageMenu();
  $('stage-tag').textContent = `Stage ${number(index)} · ${game.stage.mode === 'bridge' ? 'Bridge' : 'Shield'}`;
  $('stage-name').textContent = game.stage.name;
  $('timer-label').textContent = game.stage.mode === 'bridge' ? 'Crossing' : 'Survive';
  syncHUD();
  return true;
}

function syncHUD() {
  const phaseChanged = shownPhase !== game.phase;
  if (phaseChanged) {
    $('title').hidden = game.phase !== 'title';
    $('hud').hidden = game.phase !== 'playing';
    $('dialog').hidden = !['paused', 'gameover', 'victory'].includes(game.phase);
  }
  if (phaseChanged && !$('dialog').hidden) {
    const final = game.level === STAGES.length - 1;
    const content = {
      paused: [`Stage ${number(game.level)}`, 'Paused', 'Mira can wait here until you’re ready.', 'Resume'],
      gameover: [`Stage ${number(game.level)}`, 'Try another line', game.failReason, 'Retry stage'],
      victory: [`${game.score.toLocaleString('en-US')} points`, final ? 'Into the grove' : 'Mira is safe',
        final ? 'Mira reached the last lantern.' : game.hits ?
          `${game.hits} ${game.hits === 1 ? 'hazard' : 'hazards'} stopped. The next lantern is waiting.` :
          'Mira made it across. The next lantern is waiting.', final ? 'Choose a stage' : 'Next stage'],
    }[game.phase];
    [$('dialog-label'), $('dialog-title'), $('dialog-text'), $('primary')]
      .forEach((node, index) => { node.textContent = content[index]; });
    $('primary').focus({ preventScroll: true });
  }
  shownPhase = game.phase;
  if (game.phase !== 'playing') return;
  const bridge = game.stage.mode === 'bridge';
  const ink = Math.round(game.ink / game.stage.ink * 100);
  if (ink !== lastInk) {
    $('ink-value').textContent = `${ink}%`;
    $('ink-bar').style.transform = `scaleX(${ink / 100})`;
    lastInk = ink;
  }
  const meter = bridge ? Math.max(0, (game.hero.x - game.stage.x) / (game.stage.goal - game.stage.x)) :
    Math.max(0, 1 - game.elapsed / game.stage.duration);
  const meterText = bridge ? `${Math.floor(meter * 100)}%` :
    `${Math.max(0, game.stage.duration - game.elapsed).toFixed(1)}s`;
  if (lastMeter !== meterText) {
    $('timer-value').textContent = meterText;
    $('timer-bar').style.transform = `scaleX(${meter})`;
    lastMeter = meterText;
  }
  const tip = game.armed ? 'armed' : game.drawing ? 'drawing' : 'waiting';
  if (tip !== lastTip) {
    $('tip-title').textContent = game.armed ? (bridge ? 'Mira is crossing' : 'Shield active') :
      (game.drawing ? 'Release to set your line' : 'Draw one continuous line');
    $('tip-text').textContent = game.armed ? (bridge ? 'She’ll follow the path to the lantern.' : 'Keep Mira safe until time runs out.') :
      game.stage.tip;
    $('hint').hidden = game.armed;
    lastTip = tip;
  }
  if (game.hint !== lastHint) {
    $('hint').setAttribute('aria-pressed', String(game.hint));
    lastHint = game.hint;
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start': return load(action?.level === undefined ? selected : action.level - 1);
    case 'restart': return load(game.level);
    case 'pause': {
      if (!sim.pause()) return false;
      releasePointer();
      syncHUD();
      return true;
    }
    case 'resume': {
      if (!sim.resume()) return false;
      syncHUD();
      return true;
    }
    case 'next_level':
      return game.phase === 'victory' && (game.level + 1 === STAGES.length ?
        load(game.level, 'title') : load(game.level + 1));
    case 'title': return load(game.level, 'title');
    case 'hint':
      if (game.phase !== 'playing' || game.armed) return false;
      game.hint = !game.hint;
      syncHUD();
      return true;
    case 'draw_start': return sim.begin(action.x, action.y);
    case 'draw_move': return sim.strokePoint(action.x, action.y);
    case 'draw_end': return sim.release();
    case 'draw_cancel': return sim.cancel();
    case 'draw_path': {
      const points = action?.points;
      if (!Array.isArray(points) || points.length < 2 ||
          !points.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))) return false;
      if (!sim.begin(points[0].x, points[0].y)) return false;
      for (let i = 1; i < points.length; i++) sim.strokePoint(points[i].x, points[i].y);
      return sim.release();
    }
    default: return false;
  }
}

window.__omGame = {
  getState() {
    const phase = publicPhase[game.phase] ?? game.phase;
    return {
      selfId: PLAYER,
      players: { [PLAYER]: { connected: true, x: game.hero.x, z: game.hero.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, ink: Math.round(game.ink),
      blocks: game.hits, combo: game.combo, elapsed: game.elapsed,
      cleared: Object.keys(progress.scores).length,
    };
  },
  sendAction,
  runSelfTests,
};

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase === 'title' && selectedMenu) {
    selectedMenu = false;
    updateStageMenu();
    return;
  }
  if (pointer !== null || event.button !== 0 || !event.isPrimary) return;
  const { x, y } = pointerPosition(event);
  if (!sim.begin(x, y)) return;
  event.preventDefault();
  audio.unlock();
  audio.mark(0);
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
});

canvas.addEventListener('pointermove', event => {
  if (pointer !== event.pointerId) return;
  const samples = event.getCoalescedEvents?.() ?? [];
  let painted = false;
  for (const sample of samples.length ? samples : [event]) {
    const { x, y } = pointerPosition(sample);
    painted = sim.strokePoint(x, y) || painted;
  }
  if (painted) audio.mark(1 - game.ink / game.stage.ink);
});

canvas.addEventListener('pointerup', event => {
  if (pointer !== event.pointerId) return;
  const { x, y } = pointerPosition(event);
  sim.strokePoint(x, y);
  sim.release();
  releasePointer();
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (pointer !== event.pointerId) return;
    sim.cancel();
    releasePointer();
  });
}

STAGES.forEach((stage, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = number(index);
  button.title = stage.name;
  button.addEventListener('click', () => {
    audio.unlock();
    audio.cue('tap');
    load(index, 'title');
    $('stages').focus();
  });
  $('stage-grid').append(button);
});

$('stages').addEventListener('click', () => {
  selectedMenu = !selectedMenu;
  updateStageMenu();
  if (selectedMenu) $('stage-grid').children[selected].focus();
});
const actions = { play: 'start', pause: 'pause', retry: 'restart', home: 'title', hint: 'hint' };
for (const [id, action] of Object.entries(actions)) {
  $(id).addEventListener('click', () => {
    audio.unlock();
    audio.cue('tap');
    if (sendAction(action) && action === 'title') $('stages').focus();
  });
}
$('primary').addEventListener('click', () => {
  audio.unlock();
  audio.cue('tap');
  const action = game.phase === 'paused' ? 'resume' : game.phase === 'victory' ? 'next_level' : 'restart';
  if (sendAction(action)) $(game.phase === 'title' ? 'stages' : 'pause').focus();
});
$('title-sound').addEventListener('click', toggleMute);
$('modal-sound').addEventListener('click', toggleMute);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (selectedMenu) {
      selectedMenu = false;
      updateStageMenu();
      $('stages').focus();
    } else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') {
      sendAction('resume');
      $('pause').focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden) sendAction('pause');
});
window.addEventListener('blur', () => {
  if (pointer === null) return;
  sim.cancel();
  releasePointer();
});

function frame(now) {
  const dt = Math.min(.05, (now - (previousFrame ?? now)) / 1000);
  previousFrame = now;
  sim.update(dt);
  for (const event of game.events.splice(0)) {
    renderer.react(event);
    audio.cue(event.type, event);
    if (event.type === 'victory' && game.score > (progress.scores[game.level] ?? 0)) {
      progress.scores[game.level] = game.score;
      saveProgress();
    }
  }
  renderer.render(game, dt);
  syncHUD();
  requestAnimationFrame(frame);
}

load(0, 'title');
drawSoundButtons();
renderer.resize();
new ResizeObserver(renderer.resize).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('save-girl-draw');
