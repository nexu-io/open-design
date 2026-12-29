import { bootstrapGameSdk } from './sdk.js';
import { heroes, levels, rules } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
window.__omGame = {
  getState: game.getState,
  getStats: game.getStats,
  sendAction: (action) => send(action, false),
  runSelfTests,
};

const byId = (id) => document.getElementById(id);
const ids = ['game', 'field', 'title', 'stage', 'mode', 'play', 'battle', 'chapter', 'place', 'story', 'enemy',
  'enemy-intent', 'enemy-meter', 'battle-hint', 'party-meter', 'vitality', 'strike', 'mute', 'pause', 'heroes',
  'overlay', 'sheet-label', 'sheet-title', 'sheet-copy', 'loot', 'upgrades', 'forge', 'ward', 'continue', 'back'];
const ui = Object.fromEntries(ids.map((id) => [id, byId(id)]));
const renderer = createRenderer(ui.field, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = createAudio();
const number = new Intl.NumberFormat('en');
let muted = false;
let lastPhase;
let chapterIndex = -1;

levels.forEach((level, index) => ui.stage.add(new Option((index + 1) + ' · ' + level.name, index)));

const cards = heroes.map((hero, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hero';
  button.style.setProperty('--hero', hero.color);
  button.title = 'Invoke ' + hero.skill;
  button.setAttribute('aria-label', hero.name + ', ' + hero.role + ' — ' + hero.skill);
  const icon = document.createElement('span');
  icon.className = 'hero-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = hero.icon;
  const name = document.createElement('span');
  name.className = 'hero-name';
  name.textContent = hero.name + ' · ' + hero.role;
  const charge = document.createElement('span');
  charge.className = 'hero-charge';
  const meter = document.createElement('i');
  button.append(icon, name, charge, meter);
  button.addEventListener('click', () => send({ type: 'skill', hero: index }));
  ui.heroes.append(button);
  return { button, charge };
});

function label(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function meter(element, fill) {
  const percent = String(Math.round(fill * 100));
  if (element.getAttribute('aria-valuenow') === percent) return;
  element.setAttribute('aria-valuenow', percent);
  element.style.setProperty('--fill', Number(percent) / 100);
}

const panels = {
  paused: ['JOURNEY PAUSED', 'Rest a moment', 'Your party is waiting by the lantern.', 'Resume'],
  camp: ['ENCOUNTER CLEARED', 'Lantern Camp', 'The party is restored for the road ahead. Spend crowns on gear or save them for later.', 'Next stage'],
  victory: ['QUEST COMPLETE', 'Dawn returns', 'The Hollow Sun falls, and the lanterns of Lumen burn again.', 'Play again'],
  gameover: ['PARTY DEFEATED', 'The light fades', 'Rally the party and try the same route again.', 'Try again'],
};

function reflect() {
  const { state } = game;
  const level = game.level();
  const panel = panels[state.phase];
  if (state.phase !== lastPhase) {
    ui.game.dataset.screen = state.phase;
    ui.title.hidden = state.phase !== 'title';
    ui.battle.hidden = state.phase === 'title';
    ui.overlay.hidden = !panel;
    ui.battle.inert = Boolean(panel);
    if (panel) {
      label(ui['sheet-label'], panel[0]);
      label(ui['sheet-title'], panel[1]);
      label(ui['sheet-copy'], panel[2]);
      label(ui.continue, panel[3]);
      ui.continue.focus({ preventScroll: true });
    } else if (lastPhase) {
      (state.phase === 'title' ? ui.play : ui.strike).focus({ preventScroll: true });
    }
    lastPhase = state.phase;
  }

  if (state.phase === 'title') return;
  if (state.index !== chapterIndex || ui.chapter.dataset.mode !== state.mode) {
    chapterIndex = state.index;
    ui.chapter.dataset.mode = state.mode;
    label(ui.chapter, ('CHAPTER ' + (state.index + 1) + ' / ' + levels.length + '  ·  ' + state.mode).toUpperCase());
    label(ui.place, level.name);
    label(ui.story, level.story);
    label(ui.enemy, level.foe);
  }

  const camp = state.phase === 'camp';
  ui.upgrades.hidden = !camp;
  ui.loot.hidden = state.phase === 'paused';
  if (camp) {
    label(ui.loot, '+' + state.earned + ' crowns earned · ' + state.gold + ' available');
    for (const [slot, name] of [['forge', 'Weapon'], ['ward', 'Armor']]) {
      const full = state[slot] >= rules.upgradeLimit;
      const cost = game.upgradeCost(slot);
      label(ui[slot], name + ' ' + (full ? '· Max rank' : '· ' + cost + ' crowns'));
      ui[slot].disabled = full || state.gold < cost;
    }
  } else if (panel) {
    label(ui.loot, number.format(state.score) + ' score · ' + state.cleared + (state.cleared === 1 ? ' stage cleared' : ' stages cleared'));
  }

  const { enemy, player } = game.vitals();
  meter(ui['enemy-meter'], enemy);
  meter(ui['party-meter'], player);
  label(ui.vitality, state.hp + ' / ' + state.maxHp);
  label(ui['enemy-intent'], state.enemy <= 0 ? 'Defeated' : state.attack < .85 ? 'Incoming attack' : 'Attack in ' + Math.ceil(state.attack) + 's');
  label(ui['battle-hint'], state.guard > 0 ? 'Party shielded' : 'Tap battlefield to strike');
  cards.forEach(({ button, charge }, i) => {
    const fill = Math.floor(state.charge[i]);
    const ready = fill >= 100;
    button.disabled = !ready;
    if (button.dataset.ready !== String(ready)) button.dataset.ready = ready;
    if (button.dataset.fill !== String(fill)) {
      button.dataset.fill = fill;
      button.style.setProperty('--fill', fill / 100);
    }
    label(charge, ready ? heroes[i].skill : fill + '% charge');
  });
}

function flushEffects() {
  const effects = game.drainEvents();
  effects.forEach((effect) => {
    renderer.emit(effect);
    audio.play(effect);
  });
}

function send(action, userGesture = true) {
  if (userGesture) audio.wake();
  if (!game.action(action)) return false;
  flushEffects();
  reflect();
  return true;
}

ui.play.addEventListener('click', () => send({ type: 'start', index: Number(ui.stage.value), mode: ui.mode.value }));
ui.strike.addEventListener('click', () => send('strike'));
ui.pause.addEventListener('click', () => send('pause'));
ui.mute.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  audio.wake();
  ui.mute.setAttribute('aria-pressed', String(muted));
  label(ui.mute, muted ? 'Muted' : 'Sound');
});
ui.continue.addEventListener('click', () => send(({ camp: 'next_level', paused: 'resume' })[game.state.phase] ?? 'restart'));
ui.back.addEventListener('click', () => send('title'));
ui.forge.addEventListener('click', () => send('upgrade_forge'));
ui.ward.addEventListener('click', () => send('upgrade_ward'));
window.addEventListener('keydown', (event) => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLSelectElement) return;
  if (event.key === 'Escape') {
    if (game.state.phase === 'playing' || game.state.phase === 'paused') send(game.state.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.state.phase === 'playing' && /^[123]$/.test(event.key)) send('skill_' + event.key);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state.phase === 'playing') send('pause', false);
});
window.addEventListener('resize', renderer.resize);

let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.max(0, Math.min(.05, (now - lastFrame) / 1000));
  lastFrame = now;
  if (game.state.phase === 'playing') {
    game.step(dt);
    flushEffects();
    reflect();
  }
  renderer.draw(game, dt);
  if (game.state.phase === 'title' || game.state.phase === 'playing') audio.music(game.state.phase === 'playing');
  requestAnimationFrame(frame);
}

reflect();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('fantasy-hero-dream');
