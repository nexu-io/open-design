import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, POWERS, SKINS, STAGES, VARIANTS } from './config.js';
import { Flight, goalId, runFlightTests, saveGoal } from './game.js';
import { FlightArt } from './renderer.js';
import { SkyAudio } from './audio.js';

const STORAGE_SLOT = 'opengame.flappy-bingle.v2';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const goalCount = STAGES.reduce((sum, stage) => sum + stage.goals.length, 0);
const $ = id => document.getElementById(id);
const machine = $('machine');
const home = $('home');
const overlay = $('overlay');
const modeInput = $('mode');
const courseInput = $('course');
const flight = new Flight();
const audio = new SkyAudio();
let art;
let panel = '';
let focusBeforePanel;
let selection = { mode: 'circuit', index: 0, goal: 0 };
let accumulator = 0;
let lastFrame;
let resultDelay = 0;
let dirty = false;

function loadProgress() {
  let data;
  try { data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); } catch { /* A clean profile also works. */ }
  const stored = data && typeof data === 'object' ? data : {};
  const owned = SKINS.filter(item => item.cost === 0 || (Array.isArray(stored.owned) && stored.owned.includes(item.id))).map(item => item.id);
  const goals = Array.isArray(stored.goals)
    ? [...new Set(stored.goals.filter(id => Number.isInteger(id) && id >= 0 && id < goalCount))]
    : [];
  const scores = {};
  for (const [mode, list] of [['circuit', STAGES], ['endless', VARIANTS]]) {
    list.forEach((_, index) => {
      const id = `${mode}:${index}`;
      const number = stored.scores?.[id];
      if (Number.isSafeInteger(number) && number > 0) scores[id] = number;
    });
  }
  return {
    stars: Number.isSafeInteger(stored.stars) && stored.stars >= 0 ? stored.stars : 0,
    owned, goals, scores,
    skin: owned.includes(stored.skin) ? stored.skin : SKINS[0].id,
    sound: stored.sound !== false,
  };
}

const progress = loadProgress();

function persist() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress)); } catch { /* Progress stays available in memory. */ }
  dirty = false;
}

function best() {
  return progress.scores[`${selection.mode}:${selection.index}`] ?? 0;
}

function firstGoal(index) {
  const next = STAGES[index].goals.findIndex((_, goal) => !progress.goals.includes(goalId(index, goal)));
  return next < 0 ? STAGES[index].goals.length - 1 : next;
}

function selectCourse(index) {
  selection.index = index;
  selection.goal = selection.mode === 'circuit' ? firstGoal(index) : 0;
}

function publishText(id, value) {
  const el = $(id);
  if (el.textContent !== String(value)) el.textContent = value;
}

function syncSelection() {
  const circuit = selection.mode === 'circuit';
  modeInput.value = selection.mode;
  courseInput.replaceChildren(...(circuit ? STAGES : VARIANTS).map((item, index) => {
    const label = circuit ? `${String(index + 1).padStart(2, '0')} / ${item.name}` : item.name;
    return new Option(label, index);
  }));
  courseInput.value = selection.index;
  publishText('course-label', circuit ? 'STAGE' : 'VARIANT');
  publishText('goal-preview', circuit
    ? `GOAL ${selection.goal + 1}/${STAGES[selection.index].goals.length} · CLEAR ${STAGES[selection.index].goals[selection.goal]} GATES · ${progress.goals.length}/${goalCount} COMPLETE`
    : VARIANTS[selection.index].hint);
  publishText('best-score', String(best()).padStart(2, '0'));
  publishText('sound-button', progress.sound ? 'SOUND ON' : 'SOUND OFF');
  $('sound-button').setAttribute('aria-pressed', progress.sound);
}

function updateHud() {
  publishText('star-count', progress.stars);
  if (flight.phase === 'title') return;
  publishText('hud-stage', flight.course.name.toUpperCase());
  publishText('hud-score', flight.score);
  publishText('hud-goal', flight.mode === 'circuit' ? `${flight.passed} / ${flight.target} GATES` : `${flight.passed} GATES · BEST ${best()}`);
  const active = Object.keys(flight.effects).map(id => `${POWERS[id].label} ${Math.ceil(flight.effects[id])}S`);
  if (flight.shield) active.unshift('SHIELD');
  $('power-status').hidden = !active.length;
  publishText('power-status', active.join(' · '));
}

function syncVisibility() {
  const title = flight.phase === 'title';
  home.hidden = !title || Boolean(panel);
  $('hud').hidden = title;
  $('flight-controls').hidden = flight.phase !== 'playing';
  overlay.hidden = !panel;
  updateHud();
}

function button(action, label, primary = false) {
  return `<button class="${primary ? 'primary' : 'secondary'}" data-action="${action}">${label}</button>`;
}

function skinList() {
  return `<div class="skin-list">${SKINS.map(skin => {
    const owned = progress.owned.includes(skin.id);
    const selected = progress.skin === skin.id;
    return `<button class="skin" data-skin="${skin.id}" aria-pressed="${selected}" ${!owned && progress.stars < skin.cost ? 'disabled' : ''}>
      <span class="skin-color" style="background:${skin.mid}"></span>
      <span>${skin.name}</span><span>${selected ? 'EQUIPPED' : owned ? 'EQUIP' : `${skin.cost} STARS`}</span>
    </button>`;
  }).join('')}</div>`;
}

function showPanel(next, focus = true) {
  if (!panel) focusBeforePanel = document.activeElement;
  panel = next;
  const content = $('sheet-content');
  const actions = $('sheet-actions');
  const stats = `<div class="sheet-summary"><div><span>SCORE</span><strong>${flight.score}</strong></div>
    <div><span>GATES</span><strong>${flight.passed}</strong></div><div><span>STARS</span><strong>+${flight.stars}</strong></div></div>`;
  const endOfCircuit = selection.index === STAGES.length - 1 && selection.goal === STAGES.at(-1).goals.length - 1;
  const views = {
    shop: ['FLIGHT HANGAR', 'Pick your wings', `<p>Spend the stars you earn in flight.</p>${skinList()}`, button('home', 'BACK TO TITLE', true)],
    help: ['PILOT BRIEFING', 'How to fly', `<ol class="instructions">
      <li>Tap, swipe, click or press Space to flap. Let go to descend.</li>
      <li>Fly through each opening. Fly through its center to grab a star or a boost.</li>
      <li>Clear the gate goal in Circuit, or chase your best score in Endless.</li>
      <li>Shield takes a hit. Shrink makes you smaller. Ghost and Invincible let you pass through pipes.</li>
      <li>Slow and Freeze control the gates. Float lowers gravity. Double and 5× multiply your points.</li>
    </ol>`, button('home', 'BACK TO TITLE', true)],
    pause: ['FLIGHT ON HOLD', 'Paused', '<p>Tap Resume to get back in the air.</p>', button('resume', 'RESUME', true) + button('restart', 'RESTART') + button('home', 'TITLE SCREEN')],
    win: ['CIRCUIT GOAL CLEARED', 'Clean flight!', stats,
      endOfCircuit ? button('restart', 'FLY AGAIN', true) + button('home', 'TITLE SCREEN')
        : button('next_level', selection.goal === STAGES[selection.index].goals.length - 1 ? 'NEXT STAGE' : 'NEXT GOAL', true) + button('restart', 'REPLAY') + button('home', 'TITLE SCREEN')],
    loss: ['FLIGHT REPORT', 'Flight over', stats, button('restart', 'TRY AGAIN', true) + button('home', 'TITLE SCREEN')],
  };
  const [label, title, body, controls] = views[next];
  publishText('sheet-label', label);
  publishText('sheet-title', title);
  content.innerHTML = body;
  actions.innerHTML = controls;
  syncVisibility();
  if (focus) (actions.querySelector('button') ?? overlay).focus({ preventScroll: true });
}

function handleEvents() {
  for (const event of flight.events.splice(0)) {
    art?.react(event);
    audio.play(event);
    if (event.type === 'stars') {
      progress.stars += event.count;
      dirty = true;
    }
    if (event.type === 'score' && flight.score > best()) {
      progress.scores[`${selection.mode}:${selection.index}`] = flight.score;
      dirty = true;
    }
    if (event.type === 'win') {
      saveGoal(progress.goals, selection.index, selection.goal);
      dirty = true;
    }
    if (event.type === 'win' || event.type === 'loss') {
      resultDelay = .43;
      publishText('announcement', `${event.type === 'win' ? 'Goal cleared' : 'Flight over'}. Score ${flight.score}.`);
      syncVisibility();
    }
  }
  if (dirty) persist();
}

function startRun() {
  panel = '';
  accumulator = 0;
  resultDelay = 0;
  audio.unlock();
  art?.clear();
  flight.reset(selection.mode, selection.index, selection.goal);
  flight.start();
  publishText('announcement', '');
  syncVisibility();
  handleEvents();
  machine.focus({ preventScroll: true });
  return true;
}

function goHome() {
  const wasTitle = flight.phase === 'title';
  panel = '';
  resultDelay = 0;
  if (!wasTitle && selection.mode === 'circuit') selection.goal = firstGoal(selection.index);
  flight.reset(selection.mode, selection.index, selection.goal);
  art?.clear();
  syncSelection();
  syncVisibility();
  if (wasTitle && focusBeforePanel instanceof HTMLElement && home.contains(focusBeforePanel)) {
    focusBeforePanel.focus({ preventScroll: true });
  } else home.querySelector('.play').focus({ preventScroll: true });
  return true;
}

function sendAction(input) {
  const action = typeof input === 'string' ? input : input?.type ?? input?.action;
  switch (action) {
    case 'start':
      if (flight.phase === 'title') return startRun();
      return false;
    case 'restart':
      return startRun();
    case 'next_level':
      if (selection.mode === 'endless') selection.index = (selection.index + 1) % VARIANTS.length;
      else if (selection.goal < STAGES[selection.index].goals.length - 1) selection.goal++;
      else if (selection.index < STAGES.length - 1) {
        selection.index++;
        selection.goal = 0;
      } else return false;
      return startRun();
    case 'pause':
      if (flight.phase !== 'playing') return false;
      flight.phase = 'paused';
      showPanel('pause');
      return true;
    case 'resume':
      if (flight.phase !== 'paused') return false;
      panel = '';
      accumulator = 0;
      audio.unlock();
      flight.phase = 'playing';
      syncVisibility();
      machine.focus({ preventScroll: true });
      return true;
    case 'flap':
    case 'tap':
    case 'swipe':
    case 'jump':
    case 'primary':
      if (flight.phase === 'title' && !panel) return startRun();
      if (flight.phase !== 'playing') return false;
      audio.unlock();
      flight.flap();
      handleEvents();
      return true;
    case 'home':
      return goHome();
    case 'shop':
    case 'help':
      if (flight.phase !== 'title') return false;
      showPanel(action);
      return true;
    case 'sound':
      progress.sound = !progress.sound;
      audio.setEnabled(progress.sound);
      audio.unlock();
      syncSelection();
      persist();
      return true;
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const phase = phases[flight.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: flight.player.x, z: flight.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: flight.score,
      level: selection.index + 1,
      goal: selection.goal + 1,
      target: Number.isFinite(flight.target) ? flight.target : 0,
      gates: flight.passed,
      stars: progress.stars,
      best: best(),
      completed: progress.goals.length,
      tick: flight.tick,
    };
  },
  sendAction,
  runSelfTests: runFlightTests,
};

art = new FlightArt($('field'));
audio.setEnabled(progress.sound);
machine.tabIndex = -1;
modeInput.replaceChildren(new Option('Circuit', 'circuit'), new Option('Endless', 'endless'));
modeInput.addEventListener('change', () => {
  selection.mode = modeInput.value;
  selectCourse(0);
  flight.reset(selection.mode, selection.index, selection.goal);
  syncSelection();
});
courseInput.addEventListener('change', () => {
  selectCourse(Number(courseInput.value));
  flight.reset(selection.mode, selection.index, selection.goal);
  syncSelection();
});
machine.addEventListener('click', event => {
  const buttonElement = event.target.closest('button');
  if (!buttonElement) return;
  const { action, skin } = buttonElement.dataset;
  if (action) sendAction(action);
  if (!skin || panel !== 'shop') return;
  const item = SKINS.find(candidate => candidate.id === skin);
  if (!item) return;
  if (!progress.owned.includes(item.id)) {
    if (progress.stars < item.cost) return;
    progress.stars -= item.cost;
    progress.owned.push(item.id);
  }
  progress.skin = skin;
  persist();
  showPanel('shop', false);
  overlay.querySelector(`[data-skin="${skin}"]`).focus({ preventScroll: true });
  publishText('announcement', `${item.name} equipped.`);
});
$('pause-button').addEventListener('click', () => sendAction('pause'));
$('field').addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  sendAction('tap');
});
document.addEventListener('keydown', event => {
  if (!event.repeat && (event.key === 'Escape' || (event.code === 'KeyP' && event.target.tagName !== 'SELECT'))) {
    if (flight.phase === 'playing') sendAction('pause');
    else if (flight.phase === 'paused') sendAction('resume');
    else if (panel) sendAction('home');
    return;
  }
  if (!['Space', 'ArrowUp', 'KeyW'].includes(event.code) || event.repeat || panel
    || event.target.closest?.('button, select')) return;
  event.preventDefault();
  sendAction('flap');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  lastFrame = undefined;
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (flight.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= FIELD.step && flight.phase === 'playing') {
      accumulator -= FIELD.step;
      flight.update(FIELD.step);
    }
    handleEvents();
    updateHud();
  }
  if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0) showPanel(flight.phase === 'victory' ? 'win' : 'loss');
  }
  art.draw(flight, dt, progress.skin);
  requestAnimationFrame(frame);
}

selection.goal = firstGoal(0);
flight.reset(selection.mode, selection.index, selection.goal);
syncSelection();
syncVisibility();
requestAnimationFrame(frame);
bootstrapGameSdk('hzyqilwh8wppdftkjd4ejs-sv');
