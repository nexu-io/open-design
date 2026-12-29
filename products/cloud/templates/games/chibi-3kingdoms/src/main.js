import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { HEIGHT, HEROES, STAGES, STORAGE_SLOT, WIDTH, WORLD } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, paintPortrait } from './renderer.js';
import { createAudio } from './audio.js';

const find = id => document.getElementById(id);
const field = find('field');
const stageSelect = find('stage');
const roster = find('roster');
const portraits = find('portraits');
const titleScreen = find('title-screen');
const hud = find('hud');
const intermission = find('intermission');
const pauseButton = find('pause');
const continueButton = find('continue');
const soundButton = find('sound');
const number = value => String(value + 1).padStart(2, '0');
const formats = new Intl.NumberFormat('en');
const player = 'player-1';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

function load() {
  let data;
  try { data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); }
  catch { data = null; }
  const cleared = Array.isArray(data?.cleared)
    ? [...new Set(data.cleared.filter(level => Number.isInteger(level) && STAGES[level]))] : [];
  const formation = [0, 1, 2].map((base, slot) => {
    const id = data?.formation?.[slot];
    const hero = HEROES[id];
    return hero && Number.isInteger(id) && hero.house === HEROES[base].house && hero.unlock <= cleared.length ? id : base;
  });
  return { cleared, formation, muted: data?.muted === true };
}

const progress = load();
const game = createGame(progress.formation);
const { state } = game;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const orientation = matchMedia('(orientation: portrait)');
const options = { reducedMotion: motion.matches, portrait: orientation.matches };
const renderer = createRenderer(field, options);
const audio = createAudio(progress.muted);
const waveMarkers = find('wave-markers');
const updateText = (element, value) => {
  if (element.textContent !== value) element.textContent = value;
};

let selected = STAGES.findIndex((_, level) => !progress.cleared.includes(level));
if (selected < 0) selected = 0;
let cards = [];
let lastWave = -1;
let lastPhase = '';
let audioStrike = 0;

function store() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(progress)); }
  catch { /* The session still works when persistent storage is unavailable. */ }
}

function createCard(hero, slot, battle) {
  const button = document.createElement('button');
  const picture = document.createElement('canvas');
  const label = document.createElement('span');
  const name = document.createElement('strong');
  const detail = document.createElement('small');
  button.type = 'button';
  button.className = 'hero-card ' + (battle ? 'ultimate' : 'roster-card');
  button.style.setProperty('--hero', hero.light);
  button.title = hero.skill + ' · ' + hero.role;
  button.setAttribute('aria-label', battle ? hero.name + ' · ' + hero.skill : hero.name + ' · ' + hero.house);
  picture.width = picture.height = 96;
  picture.setAttribute('aria-hidden', 'true');
  paintPortrait(picture, hero);
  label.className = 'label';
  name.textContent = hero.name;
  detail.textContent = battle ? hero.skill : hero.house;
  label.append(name, detail);
  button.append(picture, label);
  if (!battle) return { button };
  const hotkey = document.createElement('span');
  const meter = document.createElement('span');
  const fill = document.createElement('span');
  hotkey.className = 'shortcut';
  hotkey.textContent = String(slot + 1);
  hotkey.setAttribute('aria-hidden', 'true');
  meter.className = 'meter';
  meter.setAttribute('aria-hidden', 'true');
  meter.append(fill);
  button.append(hotkey, meter);
  button.addEventListener('click', () => dispatch('ultimate', slot));
  return { button, detail, fill };
}

function showRoster() {
  const count = progress.cleared.length;
  const available = HEROES.filter(hero => hero.unlock <= count);
  find('recruit-count').textContent = available.length + ' / ' + HEROES.length + ' recruited';
  find('recruit-hint').textContent = count < 2
    ? 'Clear 2 different stages to recruit Guan Yu.'
    : available.length < HEROES.length
      ? 'Tap a portrait to swap heroes from that kingdom.'
      : 'All heroes recruited. Tap a portrait to swap.';
  roster.replaceChildren(...state.heroes.map((hero, slot) => {
    const { button } = createCard(hero, slot, false);
    const choices = HEROES.map((item, id) => ({ item, id }))
      .filter(({ item }) => item.house === hero.house && item.unlock <= count);
    button.disabled = choices.length < 2;
    button.addEventListener('click', () => {
      const index = choices.findIndex(({ id }) => id === hero.id);
      progress.formation[slot] = choices[(index + 1) % choices.length].id;
      game.equip(progress.formation);
      store();
      showRoster();
      roster.children[slot].focus();
    });
    return button;
  }));
}

function showStageOptions() {
  stageSelect.replaceChildren(...STAGES.map((stage, level) => new Option(
    stage.name + ' · ' + stage.region + (progress.cleared.includes(level) ? ' (Cleared)' : ''), level,
  )));
  stageSelect.value = selected;
  find('chapter-number').textContent = number(selected);
}

function showBattle() {
  cards = state.heroes.map((hero, slot) => createCard(hero, slot, true));
  portraits.replaceChildren(...cards.map(card => card.button));
  lastWave = -1;
  find('battle-number').textContent = number(state.level);
  find('battle-name').textContent = STAGES[state.level].name;
}

function updateBattle() {
  updateText(find('score'), formats.format(state.score));
  updateText(find('loot'), formats.format(state.loot));
  if (lastWave !== state.wave) {
    const total = STAGES[state.level].waves.length;
    waveMarkers.replaceChildren(...Array.from({ length: total }, (_, i) => {
      const pip = document.createElement('span');
      pip.className = 'wave' + (i === state.wave ? ' active' : i < state.wave ? ' done' : '');
      return pip;
    }));
    waveMarkers.setAttribute('aria-label', 'Wave ' + (state.wave + 1) + ' of ' + total);
    lastWave = state.wave;
  }
  const hasTarget = state.foes.some(foe => foe.hp > 0);
  for (const [slot, { button, detail, fill }] of cards.entries()) {
    const hero = state.heroes[slot];
    const ready = hero.hp > 0 && hero.rage >= WORLD.rageMax;
    button.disabled = !ready || !hasTarget || state.phase !== 'playing';
    button.classList.toggle('ready', ready);
    button.classList.toggle('down', !hero.hp);
    fill.style.transform = 'scaleX(' + hero.rage / WORLD.rageMax + ')';
    updateText(detail, !hero.hp ? 'Down' : ready ? 'ULTIMATE READY' : hero.skill);
  }
  updateText(find('order-hint'), state.travel > 0 ? 'Marching to the next wave'
    : state.chainTime > 0 ? 'Chain active · link another ultimate'
    : 'Tap a full portrait to unleash an ultimate');
}

function transition() {
  if (state.phase === lastPhase) return;
  lastPhase = state.phase;
  const title = state.phase === 'title';
  const playing = state.phase === 'playing';
  const paused = state.phase === 'paused';
  const won = state.phase === 'victory';
  const complete = won && state.level === STAGES.length - 1;
  titleScreen.hidden = !title;
  hud.hidden = title;
  hud.inert = !playing;
  intermission.hidden = title || playing;
  if (title || playing) return;
  find('end-kicker').textContent = STAGES[state.level].name;
  find('end-title').textContent = paused ? 'Battle Paused' : complete ? 'Campaign Won' : won ? 'Victory' : 'Defeat';
  const recruit = won && !progress.cleared.includes(state.level)
    ? HEROES.find(hero => hero.unlock === progress.cleared.length + 1) : null;
  if (won && !progress.cleared.includes(state.level)) {
    progress.cleared.push(state.level);
    store();
  }
  find('end-copy').textContent = paused ? 'Your heroes are holding position.'
    : recruit ? recruit.name + ' has joined your roster. Swap heroes in Campaign.'
    : complete ? 'The Three Banners have fallen.'
    : won ? 'The road to ' + STAGES[state.level + 1].name + ' is open.'
    : 'Time Imperial Guard to protect your front line.';
  find('end-stats').hidden = paused;
  find('end-score').textContent = formats.format(state.score);
  find('end-loot').textContent = formats.format(state.loot);
  find('end-chain').textContent = String(state.bestChain);
  continueButton.textContent = paused ? 'Resume' : complete ? 'Campaign' : won ? 'Next stage' : 'Retry stage';
  find('retry').hidden = complete || state.phase === 'gameover';
  find('menu').hidden = complete;
  continueButton.focus({ preventScroll: true });
}

function dispatch(name, value) {
  const target = value ?? selected;
  const success = name === 'start' ? game.action(name, target, progress.formation) : game.action(name, value);
  if (!success) return false;
  if (name === 'start' || name === 'restart' || name === 'next_level') {
    selected = state.level;
    renderer.reset();
    showBattle();
    audio.play('start');
  } else if (name === 'menu') {
    game.equip(progress.formation);
    showStageOptions();
    showRoster();
    renderer.reset();
  }
  transition();
  if (!titleScreen.hidden) find('play').focus({ preventScroll: true });
  if (!hud.hidden) updateBattle();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[state.phase];
    return {
      selfId: player,
      players: { [player]: { connected: true, x: phase === 'ready' ? 0 : state.x, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return { score: state.score, level: state.level + 1, tick: state.tick, wave: state.wave + 1,
      loot: state.loot, kills: state.kills, combo: state.bestChain,
      heroesAlive: state.heroes.filter(hero => hero.hp > 0).length };
  },
  sendAction(action) {
    if (typeof action === 'string') {
      if (/^[123]$/.test(action)) return dispatch('ultimate', Number(action) - 1);
      return dispatch(action, action === 'ultimate' ? 0 : undefined);
    }
    const name = action?.type ?? action?.action;
    if (name === 'ultimate') return dispatch(name, action.slot ?? 0);
    if (name === 'start') return dispatch(name, action.level);
    return dispatch(name);
  },
  runSelfTests,
};

function updateSound() {
  soundButton.setAttribute('aria-pressed', String(progress.muted));
  soundButton.setAttribute('aria-label', progress.muted ? 'Unmute sound' : 'Mute sound');
  find('sound-text').textContent = progress.muted ? 'Sound off' : 'Sound on';
}

function userAction(name, value) {
  audio.wake();
  return dispatch(name, value);
}

stageSelect.addEventListener('change', () => {
  selected = Number(stageSelect.value);
  find('chapter-number').textContent = number(selected);
});
find('play').addEventListener('click', () => userAction('start', selected));
pauseButton.addEventListener('click', () => userAction('pause'));
find('retry').addEventListener('click', () => userAction('restart'));
find('menu').addEventListener('click', () => userAction('menu'));
continueButton.addEventListener('click', () => {
  const next = state.phase === 'paused' ? 'resume' : state.phase === 'gameover' ? 'restart'
    : state.level + 1 < STAGES.length ? 'next_level' : 'menu';
  userAction(next);
});
soundButton.addEventListener('click', () => {
  progress.muted = !progress.muted;
  audio.setMuted(progress.muted);
  updateSound();
  store();
});
window.addEventListener('keydown', event => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target === stageSelect) return;
  if (/^[123]$/.test(event.key)) userAction('ultimate', Number(event.key) - 1);
  if (event.key === 'Escape' || event.key.toLowerCase() === 'p') {
    if (state.phase === 'paused' || state.phase === 'playing') event.preventDefault();
    userAction(state.phase === 'paused' ? 'resume' : 'pause');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
});
motion.addEventListener('change', event => { options.reducedMotion = event.matches; });

function sizeCanvas() {
  options.portrait = orientation.matches;
  const width = Math.min(2304, Math.max(640, Math.round(field.clientWidth * devicePixelRatio)));
  const height = Math.round(width * HEIGHT / WIDTH);
  if (field.width !== width) field.width = width;
  if (field.height !== height) field.height = height;
}
new ResizeObserver(sizeCanvas).observe(field);
showStageOptions();
showRoster();
updateSound();
sizeCanvas();
transition();

let previous = performance.now();
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.step(dt);
  renderer.consume(game.events);
  for (const event of game.events) {
    if (event.type === 'ultimate') audio.play('ultimate', event.hero.shape);
    else if (event.type === 'loot') audio.play('loot');
    else if (event.type === 'end') audio.play(event.win ? 'win' : 'loss');
    else if (event.type === 'wave' && event.value > 1) audio.play('wave');
    else if (event.type === 'hit' && !event.special && now - audioStrike > 150) {
      audioStrike = now;
      audio.play('strike');
    }
  }
  game.events.length = 0;
  transition();
  if (state.phase === 'playing') updateBattle();
  audio.tick(state.phase === 'playing');
  renderer.paint(state, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('chibi-3kingdoms');
