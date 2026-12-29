import { bootstrapGameSdk } from './sdk.js';
import { FRONT, HEIGHT, LANES, MODES, RULES, STAGES, UNITS, WIDTH, laneX } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer, drawGlyph } from './renderer.js';
import { LegionAudio } from './audio.js';

const game = new Game();
const audio = new LegionAudio();
const player = 'player-1';
const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const canvas = ui.field;
const recruits = [...document.querySelectorAll('[data-unit]')];
const skills = [...document.querySelectorAll('[data-skill]')];
const renderer = new Renderer(canvas, matchMedia('(prefers-reduced-motion: reduce)'));

function getState() {
  const live = game.phase !== 'title';
  return {
    selfId: player,
    players: { [player]: { connected: true, x: live ? laneX(game.lane, FRONT.ally) : 0, z: live ? FRONT.ally : 0 } },
    phase: phases[game.phase] ?? game.phase,
    result: game.result,
  };
}

function getStats() {
  return {
    tick: game.tick, score: game.score, level: game.level, wave: game.wave, kills: game.kills,
    supply: Math.floor(game.supply), command: Math.floor(game.command), ward: game.ward, enemy: game.enemy,
    elapsed: Math.floor(game.time), lane: game.lane,
  };
}

function sendAction(action, details) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action ?? action?.name;
  const data = (typeof action === 'string' ? details : action) ?? {};
  const before = game.phase;
  if (!game.action(type, data)) return false;
  if (['start','restart','title','next_level'].includes(type)) renderer.clear();
  if (game.phase !== before || type === 'restart') showPhase(true);
  syncUI();
  return true;
}

// The host can interact as soon as this module has initialized, before the first frame.
window.__omGame = { getState, getStats, sendAction, runSelfTests };

const pad = value => String(value).padStart(2, '0');
for (const [i, stage] of STAGES.entries()) ui.stage.add(new Option(`${pad(i+1)} · ${stage.name}`, i+1));
for (const [id, mode] of Object.entries(MODES)) ui.mode.add(new Option(mode.name, id));

function icon(element, name = element.dataset.icon) {
  element.width = 96;
  element.height = 96;
  const ctx = element.getContext('2d');
  ctx.setTransform(1.8,0,0,1.8,48,51);
  drawGlyph(ctx,name);
}
for (const artwork of document.querySelectorAll('[data-icon]')) icon(artwork);
for (const button of recruits) {
  const unit = UNITS[button.dataset.unit];
  button.querySelector('span > b').textContent = unit.name;
  button.querySelector('small').textContent = unit.role;
  button.querySelector('.price').textContent = unit.cost;
  button.style.setProperty('--unit-accent', unit.accent);
  button.setAttribute('aria-label', `Summon ${unit.name} squad, ${unit.cost} supply`);
}
for (const button of skills) button.querySelector('.price').textContent = RULES[`${button.dataset.skill}Cost`];

const write = (id, value) => {
  const next = String(value);
  if (ui[id].textContent !== next) ui[id].textContent = next;
};

function showPhase(focus) {
  const { phase } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  ui.game.dataset.phase = phase;
  ui.title.hidden = !title;
  ui.battle.hidden = title;
  ui.battle.inert = !playing;
  ui.overlay.hidden = title || playing;
  ui.sound.hidden = !title && !playing;
  canvas.tabIndex = playing ? 0 : -1;

  if (!title && !playing) {
    const paused = phase === 'paused';
    const won = phase === 'victory';
    const final = game.level === STAGES.length;
    write('outcome', paused ? 'Battle paused' : won ? (final ? 'Campaign secured' : 'Stronghold captured') : 'The ward has fallen');
    write('summary', paused ? 'Your legion is holding position.' : `${game.score.toLocaleString()} score · ${game.kills} squads defeated`);
    write('continue', paused ? 'Resume' : won ? (final ? 'Battlefields' : 'Next battlefield') : 'Try again');
    ui.restart.hidden = !paused && !won;
    ui.menu.hidden = won && final;
  }
  if (focus) (title ? ui.play : playing ? canvas : ui.continue).focus({ preventScroll: true });
}

function syncUI() {
  if (game.phase === 'title') {
    ui.stage.value = game.level;
    ui.mode.value = game.mode;
    write('region', game.stage.region);
    write('chapter', `Chapter ${pad(game.level)} / ${STAGES.length}`);
    write('brief', game.stage.brief);
    return;
  }
  write('location', game.stage.name);
  write('wave', game.wave ? `Wave ${game.wave} · ${MODES[game.mode].name}` : 'Advance when ready');
  write('enemy-hp', `Gate  ${game.enemy} / ${game.enemyMax}`);
  ui['enemy-fill'].style.transform = `scaleX(${game.enemy/game.enemyMax})`;
  write('supply', Math.floor(game.supply));
  write('ward', game.ward);
  write('command', Math.floor(game.command));
  const guidance = game.time < 4 && game.lane === 1 && !game.units.some(unit => unit.side === 'ally') ?
    'Tap a lane, then deploy' : `${LANES[game.lane]} lane selected`;
  write('orders', game.time < game.rallyUntil ? 'Rally active' : guidance);
  ui['command-fill'].style.transform = `scaleX(${game.command/100})`;
  for (const button of recruits) button.disabled = !game.canDeploy(button.dataset.unit);
  for (const button of skills) button.disabled = !game.canSkill(button.dataset.skill);
}

function playAction(action, details) {
  audio.unlock();
  return sendAction(action, details);
}

ui.play.addEventListener('click', () => playAction('start'));
ui.stage.addEventListener('change', () => playAction('select_stage', { level: Number(ui.stage.value) }));
ui.mode.addEventListener('change', () => playAction('select_mode', { mode: ui.mode.value }));
ui.pause.addEventListener('click', () => playAction('pause'));
ui.restart.addEventListener('click', () => playAction('restart'));
ui.menu.addEventListener('click', () => playAction('title'));
ui.continue.addEventListener('click', () => {
  if (game.phase === 'paused') playAction('resume');
  else if (game.phase === 'gameover') playAction('restart');
  else playAction(game.level === STAGES.length ? 'title' : 'next_level');
});
ui.sound.addEventListener('click', () => {
  audio.unlock();
  audio.mute(!audio.muted);
  ui.sound.setAttribute('aria-pressed', String(audio.muted));
  ui.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  icon(ui.sound.querySelector('canvas'), audio.muted ? 'muted' : 'sound');
});
for (const button of recruits) button.addEventListener('click', () => {
  if (playAction('deploy', { unit: button.dataset.unit })) canvas.focus({ preventScroll: true });
});
for (const button of skills) button.addEventListener('click', () => {
  if (playAction('skill', { skill: button.dataset.skill })) canvas.focus({ preventScroll: true });
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * WIDTH / rect.width;
  const y = (event.clientY - rect.top) * HEIGHT / rect.height;
  if (y < FRONT.enemy || y > 690) return;
  const spacing = laneX(2,y) - laneX(1,y);
  const lane = Math.max(0, Math.min(2, Math.round((x-WIDTH/2)/spacing+1)));
  playAction('select_lane', { lane });
});

window.addEventListener('keydown', event => {
  if (event.key === 'Tab' && !ui.overlay.hidden) {
    const buttons = [...ui.overlay.querySelectorAll('button:not([hidden])')];
    if ((event.shiftKey && document.activeElement === buttons[0]) ||
        (!event.shiftKey && document.activeElement === buttons.at(-1))) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length-1 : 0].focus();
    }
  }
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target.tagName === 'SELECT') return;
  const name = event.key.toLowerCase();
  if (name === 'escape' && ['playing','paused'].includes(game.phase)) {
    event.preventDefault();
    playAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing') return;
  if (name === 'arrowleft' || name === 'arrowright') {
    event.preventDefault();
    playAction('select_lane', { lane: Math.max(0,Math.min(2,game.lane+(name === 'arrowleft' ? -1 : 1))) });
  }
  const unit = { 1: 'knight', 2: 'archer', 3: 'siege' }[name];
  if (unit) playAction('deploy', { unit });
  if (name === 'q') playAction('volley');
  if (name === 'e') playAction('rally');
});

new ResizeObserver(() => renderer.resize()).observe(canvas);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
showPhase(false);
syncUI();
renderer.resize();

let last = performance.now();
let lastUi = last;
function frame(now) {
  const dt = Math.min(Math.max((now-last)/1000, 0), 0.044);
  last = now;
  const phase = game.phase;
  if (phase === 'playing') game.step(dt);
  const events = game.drainEvents();
  renderer.add(events);
  for (const event of events) audio.play(event);
  renderer.render(game,dt);
  if (phase !== game.phase) {
    showPhase(true);
    syncUI();
  } else if (phase === 'playing' && now-lastUi >= 70) {
    syncUI();
    lastUi = now;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('legion-chronicles-td');
