import { bootstrapGameSdk } from './sdk.js';
import { MAX_FRAME, MAX_LETTERS, STAGES } from './config.js';
import { createGame, parseWish, randomWish } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('sky');
const stageSelect = byId('stage');
const wishDialog = byId('wish-dialog');
const statusDialog = byId('status-dialog');
const input = byId('wish-input');
const controls = byId('letter-controls');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sim = createGame(Math.random, reduced);
const game = sim.game;
const renderer = createRenderer(canvas, reduced);
const audio = createAudio();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const formatNumber = number => `${number}`.padStart(2, '0');
let lastFrame;
let ambientTime = 0;
let victoryAt = null;
let draftStage = 0;
let draftReturn = 'title';
let buttons = [];
let offset = { offsetX: 0, offsetY: 0 };
let statusPrimary;
let statusSecondary;

function getState() {
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.cursorX, z: game.cursorY } },
    phase: phaseNames[game.phase],
    result: game.phase === 'victory' ? 'win' : game.phase === 'gameover' ? 'loss' : null,
  };
}

function getStats() {
  return { score: game.score, level: game.level + 1, tick: game.tick, popped: game.popped, total: game.total, combo: game.combo, bestCombo: game.bestCombo };
}

function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try { checks[name] = { pass: Boolean(test()), detail }; }
    catch (error) { checks[name] = { pass: false, detail: `${detail} (${String(error)})` }; }
  };
  const fixture = () => createGame(() => 0.4);
  check('stage_catalog', 'Ten named stages increase in drift.', () => STAGES.length === 10 && STAGES.every((stage, i) => stage.name && (!i || stage.motion > STAGES[i - 1].motion)));
  check('wish_validation', 'Unicode text works and blank or oversized wishes are rejected.', () => {
    const test = fixture();
    return !test.release('　') && !test.release('A'.repeat(MAX_LETTERS + 1)) && test.release(' 星 光 é ') && test.game.total === 3;
  });
  check('touch_hit', 'A hit at a live letter bursts it once and emits sparks.', () => {
    const test = fixture();
    test.release('AB');
    const [letter] = test.game.letters;
    return test.hit(letter.x, letter.y) && !test.pop(letter.id) && test.game.particles.length > 0;
  });
  check('combo_scoring', 'Quick bursts add points, and the combo resets after a delay.', () => {
    const test = fixture();
    test.release('ABC');
    test.pop(0);
    test.step(0.2);
    test.pop(1);
    test.step(0.9);
    test.pop(2);
    return test.game.score === 40 && test.game.bestCombo === 2 && test.game.combo === 1;
  });
  check('completion', 'Popping the final letter completes the stage.', () => {
    const test = fixture();
    test.release('A', STAGES.length - 1);
    return test.pop(0) && test.game.phase === 'victory' && test.game.popped === test.game.total;
  });
  check('simulation_tick', 'The tick advances while playing and remains steady during pause.', () => {
    const test = fixture();
    test.step(0.016);
    test.release('A');
    test.step(0.016);
    test.game.phase = 'paused';
    test.step(0.016);
    return test.game.tick === 1;
  });
  check('clean_reset', 'Clearing the sky removes letters, effects and points while preserving the stage.', () => {
    const test = fixture();
    test.release('AB', 3);
    test.pop(0);
    test.clear();
    return test.game.level === 3 && !test.game.letters.length && !test.game.particles.length && !test.game.score;
  });
  return checks;
}

function updateHud() {
  document.body.dataset.phase = game.phase;
  const title = game.phase === 'title';
  byId('landing').hidden = !title;
  byId('flight').hidden = title;
  byId('actions').hidden = title;
  byId('pause').disabled = game.phase !== 'playing';
  byId('stage-number').textContent = `STAGE ${formatNumber(game.level + 1)} / ${STAGES.length}`;
  byId('stage-name').textContent = STAGES[game.level].name;
  byId('progress').textContent = `${game.popped} / ${game.total}`;
  byId('meter').max = Math.max(1, game.total);
  byId('meter').value = game.popped;
  byId('guide').textContent = game.phase === 'victory' ? 'Wish sent.' : game.total ? STAGES[game.level].hint : 'The sky is clear. Make another wish when you’re ready.';
}

function resetControls() {
  buttons = game.letters.map(letter => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'letter-hit';
    button.setAttribute('aria-label', `Burst ${letter.glyph}, letter ${letter.id + 1}`);
    button.addEventListener('click', event => {
      if (event.detail === 0) popLetter(letter.id, true);
    });
    return button;
  });
  controls.replaceChildren(...buttons);
  positionControls();
}

function positionControls() {
  for (const letter of game.letters) {
    if (letter.popped) continue;
    const button = buttons[letter.id];
    if (!button) continue;
    button.style.setProperty('--hit', `${letter.hit}px`);
    button.style.transform = `translate(${letter.x + offset.offsetX - letter.hit / 2}px, ${letter.y + offset.offsetY - letter.hit / 2}px)`;
  }
}

function launch(text, level) {
  if (!sim.release(text, level)) return false;
  if (wishDialog.open) wishDialog.close();
  if (statusDialog.open) statusDialog.close();
  stageSelect.value = String(game.level);
  victoryAt = null;
  offset = { offsetX: 0, offsetY: 0 };
  resetControls();
  updateHud();
  return true;
}

function showStatus(kicker, title, message, primary, secondary) {
  byId('status-kicker').textContent = kicker;
  byId('status-title').textContent = title;
  byId('status-message').textContent = message;
  byId('status-primary').textContent = primary.label;
  byId('status-secondary').textContent = secondary.label;
  statusPrimary = primary.action;
  statusSecondary = secondary.action;
  if (!statusDialog.open) statusDialog.showModal();
}

function pause() {
  if (game.phase !== 'playing' || wishDialog.open) return false;
  game.phase = 'paused';
  updateHud();
  showStatus(STAGES[game.level].name, 'Sky on hold', 'Your wish will be here when you return.',
    { label: 'RESUME', action: resume },
    { label: 'Restart wish', action: () => launch(game.wish || randomWish(), game.level) });
  return true;
}

function resume() {
  if (game.phase !== 'paused' || wishDialog.open) return false;
  game.phase = 'playing';
  if (statusDialog.open) statusDialog.close();
  updateHud();
  return true;
}

function updateDraft() {
  const { count } = parseWish(input.value);
  byId('wish-count').textContent = `${count} / ${MAX_LETTERS} letters`;
  byId('wish-error').hidden = true;
}

function compose(level, previous = '') {
  if (wishDialog.open) return;
  draftStage = level;
  draftReturn = game.phase;
  if (statusDialog.open) statusDialog.close();
  if (game.phase === 'playing') game.phase = 'paused';
  byId('wish-stage').textContent = `STAGE ${formatNumber(level + 1)} · ${STAGES[level].name}`;
  input.value = previous;
  updateDraft();
  updateHud();
  wishDialog.showModal();
}

function cancelDraft() {
  wishDialog.close();
  game.phase = draftReturn;
  updateHud();
  if (game.phase === 'victory') showVictory();
}

function showVictory() {
  const next = game.level + 1;
  const finale = next === STAGES.length;
  showStatus(`${STAGES[game.level].name} · ${game.total} sparks`, finale ? 'Night complete' : 'Wish sent',
    `${game.score} sparkle points · best combo ×${game.bestCombo}`,
    finale ? { label: 'MAKE ANOTHER WISH', action: () => compose(game.level) }
      : { label: 'NEXT STAGE', action: () => compose(next) },
    { label: 'Replay this wish', action: () => launch(game.wish, game.level) });
}

function popLetter(id, keyboard = false) {
  if (wishDialog.open || statusDialog.open || !sim.pop(id)) return false;
  afterPop(keyboard, id);
  return true;
}

function afterPop(keyboard, id) {
  audio.burst(game.combo, game.phase === 'victory');
  for (const letter of game.letters) buttons[letter.id].hidden = letter.popped;
  if (keyboard) {
    const next = game.letters.find(letter => !letter.popped && letter.id > id) || game.letters.find(letter => !letter.popped);
    if (next) buttons[next.id].focus();
  }
  if (game.phase === 'victory') victoryAt = ambientTime;
  updateHud();
}

function clearSky(phase = 'playing') {
  if (wishDialog.open) wishDialog.close();
  if (statusDialog.open) statusDialog.close();
  sim.clear(phase);
  victoryAt = null;
  resetControls();
  updateHud();
  return true;
}

function popAt(x, y) {
  if (game.phase !== 'playing' || wishDialog.open || statusDialog.open) return false;
  if (!sim.hit(x - offset.offsetX, y - offset.offsetY)) return false;
  afterPop(false);
  return true;
}

function sendAction(action) {
  const payload = typeof action === 'string' ? { type: action } : action;
  if (!payload || typeof payload !== 'object') return false;
  switch (payload.type ?? payload.action) {
    case 'start': return launch(payload.wish ?? randomWish(), Number.isInteger(payload.level) ? payload.level - 1 : Number(stageSelect.value));
    case 'restart': return launch(payload.wish ?? (game.wish || randomWish()), game.level);
    case 'pause': return pause();
    case 'resume': return resume();
    case 'next_level': return game.level < STAGES.length - 1 && launch(payload.wish ?? (game.wish || randomWish()), game.level + 1);
    case 'wish':
    case 'release': return launch(payload.wish ?? randomWish(game.wish), game.level);
    case 'clear': return clearSky();
    case 'pop':
    case 'tap':
      if (Number.isFinite(payload.x) && Number.isFinite(payload.y ?? payload.z)) return popAt(payload.x, payload.y ?? payload.z);
      return popLetter(payload.id ?? game.letters.find(letter => !letter.popped)?.id);
    default: return false;
  }
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

for (const [index, stage] of STAGES.entries()) {
  stageSelect.add(new Option(`${formatNumber(index + 1)} · ${stage.name}`, index));
}
byId('play').addEventListener('click', () => compose(Number(stageSelect.value)));
byId('another').addEventListener('click', () => compose(game.level));
byId('clear').addEventListener('click', () => clearSky());
byId('pause').addEventListener('click', pause);
byId('home').addEventListener('click', () => clearSky('title'));
byId('status-primary').addEventListener('click', () => statusPrimary?.());
byId('status-secondary').addEventListener('click', () => statusSecondary?.());
byId('cancel-wish').addEventListener('click', cancelDraft);
wishDialog.addEventListener('cancel', event => { event.preventDefault(); cancelDraft(); });
statusDialog.addEventListener('cancel', event => {
  event.preventDefault();
  if (game.phase === 'paused') resume();
  else clearSky('title');
});
input.addEventListener('input', updateDraft);
byId('randomize').addEventListener('click', () => { input.value = randomWish(input.value); updateDraft(); });
byId('wish-form').addEventListener('submit', event => {
  event.preventDefault();
  if (launch(input.value, draftStage)) {
    buttons[0]?.focus({ preventScroll: true });
    return;
  }
  const error = byId('wish-error');
  error.textContent = `Enter a wish with 1–${MAX_LETTERS} visible characters.`;
  error.hidden = false;
  input.focus();
});
byId('sound').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  const enabled = await audio.toggle();
  button.setAttribute('aria-pressed', String(enabled));
  byId('sound-label').textContent = enabled ? 'Sound on' : 'Sound off';
  button.disabled = false;
});
for (const surface of [canvas, controls]) {
  surface.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    if (popAt(event.clientX, event.clientY)) event.preventDefault();
  });
}
document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  audio.silence(document.hidden);
});

function resize() {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  sim.resize(width, height);
  renderer.resize(width, height, window.devicePixelRatio || 1);
  positionControls();
}

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(MAX_FRAME, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  ambientTime += dt;
  sim.step(dt);
  audio.update();
  offset = renderer.render(game, ambientTime);
  if (game.phase === 'playing') positionControls();
  if (victoryAt !== null && ambientTime - victoryAt >= (reduced ? 0.45 : 0.9)) {
    victoryAt = null;
    if (game.phase === 'victory' && !wishDialog.open) showVictory();
  }
  requestAnimationFrame(frame);
}

window.addEventListener('resize', resize);
updateHud();
resize();
requestAnimationFrame(frame);
bootstrapGameSdk('d8ej6hn8t37c738e34og-sv');
