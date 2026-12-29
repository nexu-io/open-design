import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES, TEAMS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { FlightAudio } from './audio.js';

const el = id => document.getElementById(id);
const game = new Game();
const audio = new FlightAudio();
const deck = el('flight-deck');
const board = el('board');
const overlay = el('overlay');
const sheet = el('sheet');
const stagePicker = el('stage');
const rollButton = el('roll');
const die = el('die');
const statusTitle = el('status-title');
const continueButton = el('continue');
const secondary = el('secondary');
const stageMenu = el('stage-menu');
let selected = 0;
let showingRules = false;
let previousFocus = null;
let screen = '';
let hud = '';

function start(stage = selected) {
  selected = stage;
  showingRules = false;
  game.reset(stage);
  renderer.reset();
  hud = '';
  update();
  return true;
}

function pause(rules = false) {
  if (game.phase !== 'playing') return false;
  previousFocus = document.activeElement;
  game.phase = 'paused';
  showingRules = rules;
  update();
  return true;
}

function resume() {
  if (game.phase !== 'paused') return false;
  game.phase = 'playing';
  showingRules = false;
  update();
  if (previousFocus instanceof HTMLElement && !previousFocus.matches(':disabled')) previousFocus.focus();
  return true;
}

function title() {
  showingRules = false;
  game.reset(selected, 'ready');
  renderer.reset();
  hud = '';
  update();
}

function select(stage) {
  selected = stage;
  game.reset(stage, 'ready');
  update();
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  let accepted;
  switch (type) {
    case 'start': {
      const stage = action?.stage ?? selected + 1;
      if (!Number.isInteger(stage) || stage < 1 || stage > STAGES.length) return false;
      return start(stage - 1);
    }
    case 'restart': return start(game.stage);
    case 'pause': return pause();
    case 'resume': return resume();
    case 'next_level': return game.stage + 1 < STAGES.length && start(game.stage + 1);
    case 'roll':
    case 'roll_dice':
      accepted = game.team === 0 && game.roll();
      break;
    case 'move':
    case 'move_plane':
      accepted = game.team === 0 && game.move(action?.plane ?? action?.index);
      break;
    default: return false;
  }
  if (accepted) update();
  return accepted;
}

window.__omGame = {
  getState() {
    const [x, z] = game.planePosition(0, game.lastPlane).point;
    const result = game.phase === 'win' || game.phase === 'loss' ? game.phase : null;
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z } }, phase: game.phase, result };
  },
  getStats() {
    return {
      score: game.score, level: game.stage + 1, tick: game.tick, rolls: game.rolls,
      captures: game.captures, shortcuts: game.shortcuts, home: game.home(0), die: game.die,
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

const renderer = new Renderer(board, el('backdrop'));
const fleets = TEAMS.map((team, index) => {
  const item = document.createElement('li');
  item.className = 'fleet';
  item.style.setProperty('--fleet-pad', team.pad);
  item.style.setProperty('--fleet-ink', team.ink);
  item.style.setProperty('--fleet-color', team.color);
  const name = index === 0 ? 'Azure · You' : team.name;
  const text = document.createElement('span');
  text.className = 'fleet-name';
  text.textContent = name;
  const lights = document.createElement('span');
  lights.className = 'lights';
  lights.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < RULES.fleetSize; i++) lights.append(document.createElement('i'));
  item.append(text, lights);
  el('fleets').append(item);
  return { item, lights, name };
});

STAGES.forEach((stage, index) => stagePicker.add(new Option(
  `${String(index + 1).padStart(2, '0')}  ·  ${stage.name}`, String(index))));
const planes = Array.from({ length: RULES.fleetSize }, (_, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = index + 1;
  button.setAttribute('aria-label', `Move plane ${index + 1}`);
  button.addEventListener('click', () => playAction({ type: 'move', plane: index }));
  el('planes').append(button);
  return button;
});

const pips = Array.from({ length: 9 }, () => die.appendChild(document.createElement('i')));
const faces = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let lastFace = -1;
function showDie(face) {
  if (lastFace === face) return;
  lastFace = face;
  pips.forEach((pip, i) => pip.classList.toggle('on', faces[face].includes(i)));
}

function updateHUD() {
  const state = [game.phase, game.stage, game.team, game.step, game.die, game.score, game.notice, ...game.order.map(team => game.home(team))].join('|');
  if (hud === state) return;
  hud = state;
  el('stage-number').textContent = `STAGE ${String(game.stage + 1).padStart(2, '0')}`;
  el('stage-title').textContent = game.level.name;
  el('score').textContent = game.score.toLocaleString();
  fleets.forEach(({ item, lights, name }, team) => {
    const home = game.home(team);
    const live = game.order.includes(team);
    item.classList.toggle('active', live && team === game.team);
    item.setAttribute('aria-label', live ? `${name}, ${home} of ${RULES.fleetSize} planes home` : `${name}, standby`);
    [...lights.children].forEach((light, index) => light.classList.toggle('home', index < home));
  });
  const playing = game.phase === 'playing';
  const isPlayer = game.team === 0;
  const canRoll = playing && isPlayer && game.step === 'roll';
  const options = playing && isPlayer && game.step === 'choose' ? game.choices().map(move => move.plane) : [];
  planes.forEach((button, plane) => { button.disabled = !options.includes(plane); });
  board.dataset.choose = String(options.length > 0);
  rollButton.disabled = !canRoll;
  el('roll-label').textContent = game.step === 'rolling' ? 'ROLLING' : 'ROLL';
  el('turn').textContent = isPlayer ? 'YOUR TURN' : `${TEAMS[game.team].name.toUpperCase()} TURN`;
  let instruction = game.notice;
  if (!instruction) {
    if (options.length) instruction = `Rolled ${game.die}. Choose a plane.`;
    else if (game.step === 'rolling') instruction = 'Dice in motion…';
    else if (game.step === 'moving') instruction = isPlayer ? 'Plane in motion…' : `${TEAMS[game.team].name} is flying…`;
    else instruction = isPlayer ? 'Tap the dice to roll' : `${TEAMS[game.team].name} is lining up…`;
  }
  el('instruction').textContent = instruction;
}

function updateMenu() {
  const next = game.phase + (showingRules ? '-rules' : '');
  if (game.phase === 'ready') {
    stagePicker.value = String(selected);
    el('stage-brief').textContent = STAGES[selected].brief;
  }
  if (screen === next) return;
  screen = next;
  overlay.hidden = game.phase === 'playing';
  deck.inert = !overlay.hidden;
  if (overlay.hidden) {
    if (!rollButton.disabled) rollButton.focus({ preventScroll: true });
    return;
  }
  const ready = game.phase === 'ready';
  el('title-menu').hidden = !ready;
  el('status-menu').hidden = ready;
  sheet.setAttribute('aria-labelledby', ready ? 'menu-title' : 'status-title');
  if (ready) {
    if (document.activeElement !== document.body) el('play').focus({ preventScroll: true });
    return;
  }
  const win = game.phase === 'win';
  const paused = game.phase === 'paused';
  const hasNext = game.stage < STAGES.length - 1;
  el('status-kicker').textContent = paused ? 'FLIGHT CLUB' : game.level.name.toUpperCase();
  statusTitle.textContent = showingRules ? 'Flight rules' : paused ? 'Flight paused' : win ? 'Cleared to celebrate!' : 'Race complete';
  el('status-copy').textContent = paused ? (showingRules ? '' : 'Resume when you’re ready to fly.') :
    win ? `All four planes are home. You scored ${game.score.toLocaleString()} points.` :
      `${TEAMS[game.team].name} landed all four planes first. You landed ${game.home(0)} of ${RULES.fleetSize}.`;
  el('status-copy').hidden = showingRules;
  el('rules-copy').hidden = !showingRules;
  continueButton.textContent = paused ? 'RESUME' : win && hasNext ? 'NEXT STAGE' : 'PLAY AGAIN';
  secondary.textContent = 'Restart';
  secondary.hidden = showingRules || (!paused && !(win && hasNext));
  stageMenu.hidden = showingRules;
  continueButton.focus({ preventScroll: true });
}

function update() {
  updateHUD();
  updateMenu();
}

function playAction(action) {
  audio.unlock();
  return dispatch(action);
}

el('play').addEventListener('click', () => playAction('start'));
el('pause').addEventListener('click', () => pause());
el('rules').addEventListener('click', () => pause(true));
el('sound').addEventListener('click', event => {
  audio.muted = !audio.muted;
  audio.unlock();
  event.currentTarget.textContent = audio.muted ? 'Sound off' : 'Sound on';
  event.currentTarget.setAttribute('aria-pressed', String(!audio.muted));
});
rollButton.addEventListener('click', () => playAction('roll'));
stagePicker.addEventListener('change', () => select(Number(stagePicker.value)));
continueButton.addEventListener('click', () => playAction(game.phase === 'paused' ? 'resume' :
  game.phase === 'win' && game.stage + 1 < STAGES.length ? 'next_level' : 'restart'));
secondary.addEventListener('click', () => playAction('restart'));
stageMenu.addEventListener('click', title);
board.addEventListener('pointerup', event => {
  const plane = renderer.hit(event.clientX, event.clientY);
  if (plane !== undefined) playAction({ type: 'move', plane });
});

document.addEventListener('keydown', event => {
  if (event.repeat) return;
  if (event.key === 'Escape' && (game.phase === 'paused' || game.phase === 'playing')) {
    event.preventDefault();
    dispatch(game.phase === 'paused' ? 'resume' : 'pause');
  } else if (game.phase === 'playing' && /^[1-4]$/.test(event.key)) {
    playAction({ type: 'move', plane: Number(event.key) - 1 });
  } else if (game.phase === 'playing' && event.code === 'Space' && event.target === document.body) {
    event.preventDefault();
    playAction('roll');
  } else if (!overlay.hidden && event.key === 'Tab') {
    const controls = [...sheet.querySelectorAll('button, select')].filter(control => control.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && (document.activeElement === first || !sheet.contains(document.activeElement))) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }
});

new ResizeObserver(() => renderer.resize()).observe(board);
window.addEventListener('resize', () => renderer.resize());
let previous = performance.now();
let time = 0;
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  const elapsed = game.phase === 'paused' ? 0 : dt;
  time += elapsed;
  game.advance(dt);
  for (const event of game.events.splice(0)) {
    renderer.react(event);
    audio.play(event);
  }
  const rolling = game.step === 'rolling' && !reduced.matches;
  const display = rolling ? 1 + Math.floor((RULES.rollTime - game.timer) * 24) % 6 : game.die || RULES.launch;
  showDie(display);
  renderer.paint(game, time, elapsed);
  update();
  requestAnimationFrame(frame);
}
update();
requestAnimationFrame(frame);
bootstrapGameSdk('ludo-aero-chess');
