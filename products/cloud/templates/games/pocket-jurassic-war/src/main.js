import { bootstrapGameSdk } from './sdk.js';
import { BREEDS, COLORS, RULES, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer, paintDino } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const title = byId('title');
const battle = byId('battle');
const overlay = byId('overlay');
const stageSelect = byId('stage');
const primary = byId('overlay-primary');
const audio = createAudio();
const renderer = createRenderer(byId('field'));
const game = createGame({ emit(kind, data) { renderer.event(kind, data); audio.play(kind, data); } });
const laneNames = ['Left', 'Center', 'Right'];
const laneButtons = [...document.querySelectorAll('[data-lane]')];
const orderButtons = Object.fromEntries([...document.querySelectorAll('.orders button')].map(button => [button.dataset.act, button]));
const roster = byId('roster');
const cards = {};
let lastPhase;
let lastContent = '';
let overlayReturnFocus;

window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction: dispatch,
  runSelfTests
};

for (const [index, stage] of STAGES.entries()) {
  stageSelect.add(new Option(stage.name, index + 1));
}
for (const [breed, stats] of Object.entries(BREEDS)) {
  const card = document.createElement('button');
  card.dataset.breed = breed;
  card.title = stats.role;
  const portrait = document.createElement('canvas');
  portrait.width = 112;
  portrait.height = 88;
  portrait.setAttribute('aria-hidden', 'true');
  paintDino(portrait.getContext('2d'), breed, COLORS.ally, 52, 73, 1.02, 1);
  const name = document.createElement('strong');
  name.textContent = stats.name;
  const info = document.createElement('small');
  card.append(portrait, name, info);
  roster.append(card);
  cards[breed] = { card, info };
}

function write(id, text) {
  const element = byId(id);
  const value = String(text);
  if (element.textContent !== value) element.textContent = value;
}

function focus(element) {
  element?.focus({ preventScroll: true });
}

function updateHud() {
  const state = game.state;
  const { phase, stage, level, wave, breed, lane } = state;
  const onTitle = phase === 'title';
  const covered = !onTitle && phase !== 'playing';
  if (lastPhase !== phase) {
    const focused = document.activeElement;
    title.hidden = !onTitle;
    battle.hidden = onTitle;
    battle.inert = covered;
    overlay.hidden = !covered;
    if (onTitle && lastPhase) focus(stageSelect);
    if (covered) {
      overlayReturnFocus = battle.contains(focused) ? focused : null;
      focus(primary);
    }
    if (phase === 'playing' && lastPhase && !battle.contains(document.activeElement)) {
      const destination = lastPhase === 'paused' && overlayReturnFocus && !overlayReturnFocus.disabled
        ? overlayReturnFocus : cards[breed]?.card;
      focus(destination);
    }
    lastPhase = phase;
  }
  if (onTitle) {
    stageSelect.value = level + 1;
    write('chapter-count', `${String(level + 1).padStart(2, '0')} / ${STAGES.length}`);
    write('stage-cue', stage.cue);
    return;
  }

  const stats = game.getStats();
  const available = game.availability();
  const evolveText = state.ranks[breed] === RULES.maxRank ? 'Max rank' : `${available.cost} amber`;
  const roarText = state.roar > 0 ? `${Math.ceil(state.roar)}s` : `${RULES.roarCost} amber`;
  write('raid-count', `Stage ${level + 1} · Raid ${wave}/${stage.raids.length}`);
  write('battle-name', stage.name);
  write('amber', stats.amber);
  write('rival-health', stats.rival);
  write('home-health', stats.fortress);
  write('score', `${stats.score.toLocaleString()} pts`);
  write('breed-info', BREEDS[breed].role);
  write('hatch-cost', `${BREEDS[breed].price} amber`);
  write('evolve-cost', evolveText);
  write('deploy-lane', laneNames[lane] + ' lane');
  write('roar-cost', roarText);
  for (const [id, card] of Object.entries(cards)) {
    const active = id === breed;
    const pending = state.eggs.filter(egg => egg.breed === id).length;
    const info = pending ? `${state.reserve[id]} ready · +${pending}` : `R${state.ranks[id]} · ${state.reserve[id]} ready`;
    if (card.info.textContent !== info) card.info.textContent = info;
    card.card.setAttribute('aria-pressed', active);
  }
  laneButtons.forEach((button, index) => button.setAttribute('aria-pressed', lane === index));
  orderButtons.hatch.disabled = !available.hatch;
  orderButtons.deploy.disabled = !available.deploy;
  orderButtons.upgrade.disabled = !available.evolve;
  orderButtons.skill.disabled = !available.roar;

  if (!covered) { lastContent = ''; return; }
  const content = `${phase}:${level}:${stats.score}`;
  if (lastContent === content) return;
  lastContent = content;
  const final = level === STAGES.length - 1;
  const paused = phase === 'paused';
  const win = phase === 'victory';
  write('overlay-label', paused ? 'Campaign' : stage.name);
  write('overlay-title', paused ? 'Battle paused' : win ? (final ? 'Throne secured' : 'Fort secured') : 'Fort overrun');
  write('overlay-detail', paused ? 'Hatch a dinosaur, tap a lane, then deploy. Break the rival fort or clear every raid.'
    : `${stats.score.toLocaleString()} points · ${stats.defeated} rivals defeated`);
  primary.dataset.act = paused ? 'resume' : win ? (final ? 'menu' : 'next_level') : 'restart';
  primary.textContent = paused ? 'Resume' : win ? (final ? 'Back to stages' : 'Next stage') : 'Try again';
}

function dispatch(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!action) return false;
  const changed = game.action(action);
  if (changed) {
    if (action.type === 'menu') renderer.event('menu');
    updateHud();
  }
  return changed;
}

stageSelect.addEventListener('change', () => dispatch({ type: 'select_stage', level: Number(stageSelect.value) }));
document.querySelector('.game').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  audio.unlock();
  const { act, lane, breed } = button.dataset;
  if (act === 'sound') {
    const enabled = audio.toggle();
    button.setAttribute('aria-pressed', !enabled);
    button.textContent = enabled ? 'Sound on' : 'Sound off';
  } else if (act) dispatch(act);
  else if (lane !== undefined) dispatch({ type: 'select_lane', lane: Number(lane) });
  else if (breed) dispatch({ type: 'select_breed', breed });
});

document.addEventListener('keydown', event => {
  if (event.repeat || event.target === stageSelect || event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  const phase = game.state.phase;
  const action = ({ h: 'hatch', e: 'upgrade', d: 'deploy', r: 'skill' })[key];
  let changed = false;
  audio.unlock();
  if (key === 'escape') changed = dispatch(phase === 'paused' ? 'resume' : 'pause');
  else if (action) changed = dispatch(action);
  else if (['1', '2', '3'].includes(key)) changed = dispatch({ type: 'select_lane', lane: Number(key) - 1 });
  if (changed) event.preventDefault();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
});

updateHud();
renderer.render(game.state, 0);
let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(Math.max((now - lastFrame) / 1000, 0), .045);
  lastFrame = now;
  game.step(dt);
  audio.ambience(game.state.phase === 'playing', game.state.level);
  renderer.render(game.state, dt);
  updateHud();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('pocket-jurassic-war');
