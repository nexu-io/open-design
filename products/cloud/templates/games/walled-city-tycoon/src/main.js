import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, SHOPS } from './config.js';
import { Courtyard } from './game.js';
import { CourtyardRenderer } from './renderer.js';
import { CourtyardAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const game = new Courtyard();
let renderer;
let audio;
let drawHUD = () => {};
let resetEffects = () => {};

function runSelfTests() {
  const test = (check, detail) => {
    try {
      return { pass: Boolean(check()), detail };
    } catch (error) {
      return { pass: false, detail: error.message };
    }
  };
  return {
    chapters: test(() => LEVELS.length === 10 && new Set(LEVELS.map((level) => level.name)).size === 10, 'Ten distinct chapters are available.'),
    liveTick: test(() => {
      const sim = new Courtyard();
      sim.update(.04);
      sim.start();
      sim.stats();
      sim.update(.04);
      sim.action('pause');
      sim.update(.04);
      const paused = sim.stats().tick === 1;
      sim.action('resume');
      sim.update(.04);
      return paused && sim.stats().tick === 2;
    }, 'Only live updates advance the tick, including after resume.'),
    rentCombo: test(() => {
      const sim = new Courtyard();
      sim.start();
      sim.update(2.5);
      return sim.action({ type: 'collect', room: 0 }) && sim.action({ type: 'collect', room: 1 }) &&
        sim.score === 39 && sim.cash === 109 && sim.combo === 2 && !sim.action('collect');
    }, 'Rent transfers once per shop and different shops chain a bonus.'),
    staffAndRank: test(() => {
      const sim = new Courtyard();
      sim.start();
      return sim.action('upgrade') && sim.action('hire') && sim.cash === 0 &&
        sim.income(0) === 16 && !sim.action('hire') && !sim.action('upgrade');
    }, 'Rank and staff increase income while invalid purchases preserve funds.'),
    expansion: test(() => {
      const sim = new Courtyard();
      sim.start();
      sim.action('collect');
      return !sim.select(2) && sim.action('expand') && sim.floors === 2 && sim.select(3) &&
        sim.action('restart') && sim.floors === 1 && sim.tick === 0;
    }, 'Expansion opens two tenants and restart restores the chapter.'),
    winAndNext: test(() => {
      const sim = new Courtyard();
      sim.start();
      sim.action('upgrade');
      while (sim.score < sim.chapter.target && sim.phase === 'playing') {
        sim.update(2.45);
        sim.action({ type: 'collect', room: 0 });
        sim.action({ type: 'collect', room: 1 });
      }
      return sim.phase === 'playing' && sim.action('expand') &&
        sim.phase === 'win' && sim.action('next_level') && sim.level === 1 && sim.score === 0;
    }, 'Winning requires rent and construction. The next chapter starts fresh.'),
    deadline: test(() => {
      const sim = new Courtyard();
      sim.start();
      sim.update(sim.time);
      return sim.phase === 'loss' && !sim.action('collect') && sim.action('restart') && sim.phase === 'playing';
    }, 'An expired deadline ends the run and retry starts with a full clock.'),
  };
}

window.__omGame = {
  getState() {
    const { phase } = game;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => game.stats(),
  sendAction: (input) => dispatch(input),
  runSelfTests,
};

function dispatch(input) {
  const previousPhase = game.phase;
  const type = typeof input === 'string' ? input : input?.type;
  const changed = game.action(input);
  if (!changed) return false;
  if (type === 'start' || type === 'restart' || type === 'next_level') {
    resetEffects();
    audio?.cue('start');
  }
  if (game.phase === 'win' && previousPhase !== 'win') audio?.cue('win');
  drawHUD();
  return true;
}

const canvas = byId('courtyard');
const chapter = byId('chapter');
const property = byId('property');
const primary = byId('primary');
const secondary = byId('secondary');
const modal = byId('modal');
const controls = Object.fromEntries(['collect', 'upgrade', 'hire', 'expand'].map((id) => [id, byId(id)]));
renderer = new CourtyardRenderer(canvas);
audio = new CourtyardAudio();
resetEffects = () => {
  renderer.popups = [];
  renderer.particles = [];
  renderer.shake = 0;
};

function setText(id, value) {
  const node = byId(id);
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function money(value) {
  return `$${value}`;
}

function setOptions(select, items) {
  select.replaceChildren(...items.map((label, i) => new Option(label, i)));
}

setOptions(chapter, LEVELS.map((level, i) => `${String(i + 1).padStart(2, '0')}  ·  ${level.name}`));
function preview() {
  game.setup(Number(chapter.value));
  setText('synopsis', game.chapter.intro);
}
preview();
chapter.addEventListener('change', preview);

let previousPhase = '';
let previousFloors = 0;
drawHUD = () => {
  const phase = game.phase;
  const onTitle = phase === 'ready';
  const inModal = !onTitle && phase !== 'playing';
  byId('title').hidden = !onTitle;
  byId('hud').hidden = onTitle;
  byId('hud').inert = inModal;
  modal.hidden = !inModal;
  if (onTitle) return;

  const level = game.chapter;
  const room = game.rooms[game.selected];
  const shop = SHOPS[game.selected];
  const costs = game.costs();
  setText('chapter-mark', `Chapter ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`);
  setText('stage-name', level.name);
  setText('cash', money(game.cash));
  const seconds = Math.ceil(game.time);
  setText('timer', `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
  setText('rent', `${money(game.score)} / ${money(level.target)}`);
  byId('progress').max = level.target;
  byId('progress').value = Math.min(game.score, level.target);
  const goals = [`Floors ${game.floors}/${level.floors}`];
  if (level.upgrades) goals.push(`Upgrades ${Math.min(game.upgrades, level.upgrades)}/${level.upgrades}`);
  if (level.hires) goals.push(`Hires ${Math.min(game.hires, level.hires)}/${level.hires}`);
  setText('objective', goals.join('  ·  '));
  setText('notice', game.notice);
  if (previousFloors !== game.floors) {
    setOptions(property, SHOPS.slice(0, game.floors * 2).map((item) => item.name));
    previousFloors = game.floors;
  }
  if (Number(property.value) !== game.selected) property.value = game.selected;
  setText('room-detail', `Lv ${room.rank} · ${room.staff ? shop.keeper : `${money(game.income(game.selected))} per rent cycle`}`);
  setText('collect-cost', room.rent ? money(room.rent) : 'Building up');
  setText('upgrade-cost', costs.upgrade === undefined ? 'Max level' : money(costs.upgrade));
  setText('hire-cost', costs.hire === undefined ? 'Staffed' : money(costs.hire));
  controls.hire.title = room.staff ? shop.keeper : `Hire ${shop.keeper}`;
  setText('expand-cost', costs.expand === undefined ? 'Fully built' : money(costs.expand));
  controls.collect.disabled = !room.rent;
  for (const type of ['upgrade', 'hire', 'expand']) {
    controls[type].disabled = costs[type] === undefined || costs[type] > game.cash;
  }

  if (phase !== previousPhase) {
    if (inModal) {
      const won = phase === 'win';
      const paused = phase === 'paused';
      setText('modal-label', paused ? 'Courtyard on hold' : won ? 'Chapter complete' : 'Doors closed');
      setText('modal-title', paused ? 'Taking a break' : won ? level.name : 'Time is up');
      setText('modal-copy', paused ? level.intro : won ? level.ending : `You collected ${money(game.score)} in rent. Give the tenants another shift to hit their goals.`);
      primary.textContent = paused ? 'Resume' : won && LEVELS[game.level + 1] ? 'Next chapter' : won ? 'Choose a chapter' : 'Try again';
      secondary.textContent = 'Return to title';
      secondary.hidden = won && !LEVELS[game.level + 1];
      primary.focus();
    }
    previousPhase = phase;
  }
};

function playerAction(input) {
  audio.unlock();
  dispatch(input);
}

function titleScreen() {
  game.phase = 'ready';
  previousPhase = 'ready';
  resetEffects();
  game.setup(Number(chapter.value));
  drawHUD();
  byId('play').focus();
}

byId('play').addEventListener('click', () => playerAction({ type: 'start', level: Number(chapter.value) }));
byId('pause').addEventListener('click', () => playerAction('pause'));
byId('mute').addEventListener('click', (event) => {
  audio.muted = !audio.muted;
  event.currentTarget.setAttribute('aria-pressed', String(audio.muted));
  event.currentTarget.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  if (!audio.muted) audio.unlock();
});
property.addEventListener('change', () => playerAction({ type: 'select', room: Number(property.value) }));
for (const [type, button] of Object.entries(controls)) button.addEventListener('click', () => playerAction(type));
canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  const room = renderer.hit(event.clientX, event.clientY, game.floors);
  if (room < 0) return;
  playerAction({ type: room === game.selected && game.rooms[room].rent ? 'collect' : 'select', room });
});
primary.addEventListener('click', () => {
  if (game.phase === 'paused') playerAction('resume');
  else if (game.phase === 'win' && LEVELS[game.level + 1]) playerAction('next_level');
  else if (game.phase === 'win') titleScreen();
  else playerAction('restart');
});
secondary.addEventListener('click', titleScreen);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && game.phase === 'paused') playerAction('resume');
  else if (event.key === 'Escape' && game.phase === 'playing') playerAction('pause');
  if (!modal.hidden && event.key === 'Tab') {
    event.preventDefault();
    (secondary.hidden || document.activeElement === secondary ? primary : secondary).focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') dispatch('pause');
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

let previousTime;
let refresh = 0;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(.05, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  const phase = game.phase;
  game.update(dt);
  const events = game.events.splice(0);
  events.forEach(({ kind, combo }) => audio.cue(kind, combo));
  if (phase !== game.phase && game.phase === 'loss') audio.cue('loss');
  renderer.draw(game, game.phase === 'paused' ? 0 : dt, events);
  refresh += dt;
  if (refresh >= .1 || phase !== game.phase) {
    refresh = 0;
    if (game.phase !== 'ready') drawHUD();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('walled-city-tycoon');
