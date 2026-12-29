import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES, STORAGE_SLOT, VIEW, YARN } from './config.js';
import { YarnGame, runSelfTests } from './game.js';
import { YarnRenderer, geometry, stitchPoint } from './renderer.js';
import { YarnAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('canvas');
const layout = byId('layout');
const title = byId('title-screen');
const hud = byId('hud');
const scrim = byId('scrim');
const stageSelect = byId('stage-select');
const targets = byId('targets');
const announcer = byId('announcer');
const primary = byId('result-primary');
const sound = byId('sound');
const game = new YarnGame();
const audio = new YarnAudio();
const renderer = new YarnRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)'));

try {
  audio.setMuted(sdkStorage.getItem(STORAGE_SLOT) === 'muted');
} catch {
  // Audio preferences are optional in sandboxed embeds.
}

const number = value => String(value).padStart(2, '0');
LEVELS.forEach((level, i) => stageSelect.add(new Option(`${number(i + 1)}  ·  ${level.name}`, i)));

function createTarget(type, index) {
  const button = document.createElement('button');
  button.className = 'target';
  button.dataset.action = type;
  button.dataset.index = index;
  targets.append(button);
  return button;
}

const bayButtons = Array.from({ length: RULES.bays }, (_, bay) => createTarget('spool', bay));
const laneButtons = Array.from({ length: Math.max(...LEVELS.map(level => level.lanes.length)) }, (_, lane) => createTarget('pull', lane));

function updateTarget(button, point, width, height, text) {
  button.hidden = !text;
  if (!text) return;
  button.style.left = `${point.x - width / 2}px`;
  button.style.top = `${point.y - height / 2}px`;
  button.style.width = `${width}px`;
  button.style.height = `${height}px`;
  button.setAttribute('aria-label', text);
}

function updateUI(previousPhase = game.phase) {
  const atTitle = game.phase === 'title';
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const lost = game.phase === 'gameover';
  const finished = won || lost;
  const dialog = paused || finished;
  const last = game.level + 1 === LEVELS.length;
  title.hidden = !atTitle;
  hud.hidden = atTitle;
  hud.inert = dialog;
  scrim.hidden = !dialog;
  targets.hidden = !playing;
  stageSelect.value = game.level;
  byId('stage-number').textContent = `STAGE ${number(game.level + 1)} / ${number(LEVELS.length)}`;
  byId('stage-name').textContent = game.pattern.name;
  byId('progress').textContent = `${game.wound} / ${game.total} strands wound`;
  byId('score').textContent = `${game.score.toLocaleString()} pts`;
  const hint = byId('hint');
  hint.toggleAttribute('data-warning', game.tray.length >= RULES.tray - 1);
  hint.textContent = game.tray.length >= RULES.tray - 1 ? 'Tray almost full. Pull a color on the rack.' :
    game.tray.length ? 'Held yarn winds itself when its color reaches the rack.' :
    'Tap a marked pin or a spool with a matching loose end.';

  bayButtons.forEach((button, bay) => {
    const spool = game.spools[bay];
    updateTarget(button, geometry.bayPoint(bay), 78, 63, spool &&
      `Pull ${YARN[spool.color].name.toLowerCase()} for spool ${bay + 1}, ${spool.turns} of ${RULES.turns} wound`);
  });
  laneButtons.forEach((button, lane) => {
    const color = game.exposed(lane);
    updateTarget(button, color && stitchPoint(game, lane, game.depths[lane]), 292 / game.pattern.lanes.length, 42, color &&
      `Pull ${YARN[color].name.toLowerCase()} pin, lane ${lane + 1}`);
  });

  sound.setAttribute('aria-pressed', String(!audio.muted));
  sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  if (!dialog) return;
  byId('result-tag').textContent = paused ? 'TAKE A BREATHER' : won ? (last ? 'FINAL STAGE COMPLETE' : 'STAGE COMPLETE') : 'HOLDING TRAY FULL';
  byId('result-title').textContent = paused ? 'Paused' : won ? (last ? 'All wound up!' : 'Clean unwind!') : 'Thread jam';
  byId('result-detail').textContent = paused ? game.pattern.name : won ?
    `${game.total} strands wound · ${game.score.toLocaleString()} pts` :
    'The tray filled with unmatched yarn. Try winding the colors on the rack first.';
  primary.dataset.action = paused ? 'resume' : won && !last ? 'next_level' : won ? 'title' : 'restart';
  primary.textContent = paused ? 'Resume' : won && !last ? 'Next stage' : won ? 'Stage select' : 'Try again';
  byId('retry').hidden = lost;
  if (previousPhase !== game.phase) primary.focus({ preventScroll: true });
}

function sendAction(action, payload = {}) {
  const input = typeof action === 'string' ? { ...payload, type: action } : action;
  if (!input || typeof input.type !== 'string') return false;
  if (input.type === 'tap') {
    if (!Number.isFinite(input.x) || !Number.isFinite(input.y)) return false;
    const hit = renderer.hit(game, input.x, input.y);
    return hit ? sendAction(hit) : false;
  }
  if (input.type === 'sound') {
    audio.setMuted(!audio.muted);
    if (!audio.muted) audio.unlock();
    try {
      sdkStorage.setItem(STORAGE_SLOT, audio.muted ? 'muted' : 'on');
    } catch {
      // Playback still works when storage is unavailable.
    }
    updateUI();
    return true;
  }

  const previousPhase = game.phase;
  const value = input.type === 'select_stage' ? input.level - 1 : input.lane ?? input.bay;
  if (!game.action(input.type, value)) {
    if (input.type === 'spool' && game.phase === 'playing' && game.spools[input.bay]) {
      renderer.popup(geometry.bayPoint(input.bay), 'NO LOOSE END');
      announcer.textContent = 'No matching loose end is exposed.';
    }
    return false;
  }

  if (['start', 'restart', 'title', 'select_stage', 'next_level'].includes(input.type)) renderer.clearEffects();
  const events = game.events.splice(0);
  if (events.length) {
    renderer.emit(events, game);
    audio.play(events);
    const park = events.find(event => event.type === 'park');
    const completes = events.filter(event => event.type === 'complete').length;
    announcer.textContent = park ? `${YARN[park.color].name} held. ${game.tray.length} of ${RULES.tray} slots used.` :
      completes ? `${game.completed} spools filled.` : `${game.wound} of ${game.total} strands wound.`;
  }
  updateUI(previousPhase);
  return true;
}

// Coordinates for the tap bridge use the editable 390 × 744 board space.
window.__omGame = {
  getState() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[game.phase] || game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, time: game.seconds,
      pulled: game.pulled, total: game.total, wound: game.wound, spools: game.completed,
      held: game.tray.length, combo: game.combo,
    };
  },
  sendAction,
  runSelfTests,
};

let scale = 1;
function resize() {
  const { width, height } = canvas.getBoundingClientRect();
  scale = Math.min(width / VIEW.width, height / VIEW.height);
  layout.style.setProperty('--scale', scale);
  renderer.resize(width, height, Math.min(devicePixelRatio || 1, 2), scale);
  renderer.draw(game, 0);
}

stageSelect.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stageSelect.value) + 1 }));
layout.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const type = button.dataset.action;
  if (type !== 'sound') audio.unlock();
  const index = Number(button.dataset.index);
  if (!sendAction({ type, lane: type === 'pull' ? index : undefined, bay: type === 'spool' ? index : undefined })) return;
  if (game.phase === 'title') title.querySelector('.primary').focus({ preventScroll: true });
  if (game.phase === 'playing' && event.detail === 0) {
    const next = type === 'resume' ? byId('pause') : laneButtons.find(lane => !lane.hidden);
    if (button.hidden || !button.offsetParent || ['start', 'next_level', 'restart', 'resume'].includes(type)) next?.focus({ preventScroll: true });
  }
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || !event.isPrimary) return;
  const rect = layout.getBoundingClientRect();
  audio.unlock();
  sendAction({ type: 'tap', x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale });
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') {
      sendAction('resume');
      byId('pause').focus({ preventScroll: true });
    }
  }
  if (game.phase === 'playing' && /^[1-6]$/.test(event.key) && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {
    audio.unlock();
    sendAction({ type: 'pull', lane: Number(event.key) - 1 });
  }
  if (event.key !== 'Tab' || scrim.hidden) return;
  const buttons = [...scrim.querySelectorAll('button:not([hidden])')];
  const first = buttons[0];
  const last = buttons.at(-1);
  const within = buttons.includes(document.activeElement);
  if (!within || (event.shiftKey && document.activeElement === first) ||
    (!event.shiftKey && document.activeElement === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

updateUI();
resize();
new ResizeObserver(resize).observe(canvas);
let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(RULES.maxStep, (now - previous) / 1000));
  previous = now;
  game.step(dt);
  renderer.draw(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('knit-yarn-unravel');
