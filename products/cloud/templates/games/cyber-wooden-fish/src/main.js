import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { DEFAULTS, MAX_STEP, POPUP_LENGTH, SKINS, STAGES, TONES } from './config.js';
import { FishAudio } from './audio.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';

const STORAGE_SLOT = 'opengame.cyber-wooden-fish.v2';
const get = (id) => document.getElementById(id);
const game = new Game();
const prefs = readPreferences();
const audio = new FishAudio();
const overlay = get('overlay');
const renderer = new Renderer(get('scene'));
let panel = '';
let previousFrame;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: (action) => dispatch(typeof action === 'string' ? action : action?.type),
  runSelfTests,
};

function readPreferences() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {};
    return {
      skin: Object.hasOwn(SKINS, saved.skin) ? saved.skin : DEFAULTS.skin,
      tone: Object.hasOwn(TONES, saved.tone) ? saved.tone : DEFAULTS.tone,
      popup: typeof saved.popup === 'string' ? saved.popup.slice(0, POPUP_LENGTH) : DEFAULTS.popup,
      muted: typeof saved.muted === 'boolean' ? saved.muted : DEFAULTS.muted,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function savePreferences() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(prefs)); }
  catch { /* Preferences remain available for this session. */ }
}

function unlockAudio() {
  if (!prefs.muted) audio.unlock();
}

function toggleSound() {
  prefs.muted = !prefs.muted;
  unlockAudio();
  audio.mute(prefs.muted);
  savePreferences();
  syncPreferences();
}

function presentStrike(event) {
  renderer.strike(event, prefs);
  if (!prefs.muted) audio.strike(prefs.tone, event.source === 'auto');
}

function syncTitle() {
  const journey = game.mode === 'journey';
  get('journey-mode').setAttribute('aria-pressed', journey);
  get('free-mode').setAttribute('aria-pressed', !journey);
  get('stage-picker').hidden = !journey;
  get('free-description').hidden = journey;
  get('stage-index').textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} / ${STAGES.length} · ${game.stage.goal} MERIT`;
  get('stage-name').textContent = game.stage.name;
  get('previous').disabled = game.level === 0;
  get('following').disabled = game.level === STAGES.length - 1;
}

function syncHud() {
  const journey = game.mode === 'journey';
  get('round-name').textContent = journey ? `Stage ${game.level + 1} · ${game.stage.name}` : 'Free play';
  get('points').textContent = game.score.toLocaleString('en');
  get('progress-area').hidden = !journey;
  get('progress').max = game.goal || 1;
  get('progress').value = game.score;
  get('progress-text').textContent = `${game.score} / ${game.goal}`;
  get('auto').setAttribute('aria-pressed', game.auto);
  get('strike-hint').textContent = game.auto ? 'Auto-chanting' : 'Tap the fish to strike';
}

function syncPreferences() {
  for (const [id, value] of [['skins', prefs.skin], ['tones', prefs.tone]]) {
    for (const button of get(id).children) {
      button.setAttribute('aria-pressed', button.value === value);
    }
  }
  get('sound').setAttribute('aria-pressed', prefs.muted);
  get('sound').lastElementChild.textContent = prefs.muted ? 'SOUND OFF' : 'SOUND ON';
  get('mute').setAttribute('aria-pressed', prefs.muted);
  get('popup').value = prefs.popup;
}

function buildOptions(id, property, options) {
  for (const [value, option] of Object.entries(options)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'glass';
    button.value = value;
    if (property === 'skin') {
      const swatch = document.createElement('i');
      swatch.className = 'swatch';
      swatch.style.background = option.high;
      swatch.setAttribute('aria-hidden', 'true');
      button.append(swatch);
    }
    button.append(option.label);
    button.addEventListener('click', () => {
      prefs[property] = value;
      if (property === 'tone' && !prefs.muted) {
        audio.unlock();
        audio.strike(value, true);
      }
      savePreferences();
      syncPreferences();
    });
    get(id).append(button);
  }
}

function openPanel(kind) {
  panel = kind;
  const settings = kind === 'settings';
  const win = kind === 'win';
  const final = win && game.level === STAGES.length - 1;
  get('overlay-kicker').textContent = win ? (final ? 'Journey complete' : 'Stage complete') : game.mode === 'free' ? 'Free play' : game.stage.name;
  get('overlay-title').textContent = settings ? 'Make it yours' : win ? (final ? 'The quiet beyond' : 'A moment of calm') : 'Paused';
  get('overlay-detail').textContent = settings ? '' : win
    ? `${game.score} merit earned · Best combo ×${game.bestCombo}`
    : 'Take as long as you need.';
  get('overlay-detail').hidden = settings;
  get('preferences').hidden = !settings;
  get('overlay-primary').textContent = win ? (final ? 'Back to stages' : 'Next stage') : 'Resume';
  get('overlay-secondary').hidden = settings || final;
  if (settings) syncPreferences();
  if (!overlay.open) overlay.showModal();
  get('overlay-primary').focus({ preventScroll: true });
}

function syncPhase() {
  const title = game.phase === 'title';
  get('title').hidden = !title;
  get('playfield').hidden = title;
  if (title) {
    syncTitle();
  } else {
    syncHud();
  }
  if (game.phase === 'paused') {
    openPanel(panel === 'settings' ? 'settings' : 'pause');
  } else if (game.phase === 'victory') {
    openPanel('win');
  } else {
    panel = '';
    if (overlay.open) overlay.close();
  }
}

function dispatch(type) {
  const before = game.phase;
  const result = game.action(type);
  if (!result) return false;
  if (type === 'start' || type === 'restart' || type === 'next_level' || type === 'menu') renderer.clear();
  if (typeof result === 'object') presentStrike(result);
  if (before !== game.phase || type === 'restart') {
    syncPhase();
    if (game.phase === 'playing') get('strike').focus({ preventScroll: true });
    if (game.phase === 'title') get('play').focus({ preventScroll: true });
  } else {
    syncHud();
  }
  return true;
}

for (const [id, action] of [
  ['play', 'start'], ['pause', 'pause'], ['strike', 'strike'], ['auto', 'toggle_auto'], ['overlay-secondary', 'menu'],
]) {
  get(id).addEventListener('click', () => {
    if (action === 'start' || action === 'strike' || action === 'toggle_auto') unlockAudio();
    dispatch(action);
  });
}

get('sound').addEventListener('click', toggleSound);
get('mute').addEventListener('click', toggleSound);
get('customize').addEventListener('click', () => {
  panel = 'settings';
  dispatch('pause');
});
get('overlay-primary').addEventListener('click', () => {
  unlockAudio();
  if (panel === 'win') {
    dispatch(game.level === STAGES.length - 1 ? 'menu' : 'next_level');
  } else {
    dispatch('resume');
  }
});
overlay.addEventListener('cancel', (event) => {
  event.preventDefault();
  if (game.phase === 'paused') dispatch('resume');
});

for (const [id, mode] of [['journey-mode', 'journey'], ['free-mode', 'free']]) {
  get(id).addEventListener('click', () => {
    game.mode = mode;
    syncTitle();
  });
}
for (const [id, offset] of [['previous', -1], ['following', 1]]) {
  get(id).addEventListener('click', () => {
    if (game.selectLevel(game.level + offset)) syncTitle();
  });
}

document.addEventListener('keydown', (event) => {
  if (event.code === 'Escape' && game.phase === 'playing') {
    event.preventDefault();
    dispatch('pause');
  }
  if (event.code !== 'Space' || game.phase !== 'playing' || event.target.closest?.('button, input')) return;
  event.preventDefault();
  if (!event.repeat) {
    unlockAudio();
    dispatch('strike');
  }
});
document.addEventListener('visibilitychange', () => {
  previousFrame = undefined;
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});

buildOptions('skins', 'skin', SKINS);
buildOptions('tones', 'tone', TONES);
get('popup').maxLength = POPUP_LENGTH;
get('popup').addEventListener('input', (event) => {
  prefs.popup = event.target.value.trim();
  savePreferences();
});

function frame(timestamp) {
  const dt = previousFrame === undefined ? 0 : Math.min(MAX_STEP, Math.max(0, (timestamp - previousFrame) / 1000));
  previousFrame = timestamp;
  const event = game.update(dt);
  if (event) {
    presentStrike(event);
    if (game.phase === 'victory') syncPhase();
    else syncHud();
  }
  renderer.draw(timestamp / 1000, dt, prefs);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(get('scene'));
renderer.resize();
syncPreferences();
syncPhase();
requestAnimationFrame(frame);
bootstrapGameSdk('cyber-wooden-fish');
