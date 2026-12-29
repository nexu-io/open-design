import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES, WARDS } from './config.js';
import { begin, createGame, dispatch, price, snapshot, stats, step } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const [
  clinic, playfield, showcase, hud, cash, progress, clock, shift, walkouts, pause,
  titleSheet, stage, play, controls, wardTabs, wardName, wardInfo, wardStatus,
  collect, build, upgrade, hire, tip, overlay, resultTitle, resultCopy, advance, retry, menu, mute
] = [
  'clinic', 'playfield', 'showcase', 'hud', 'cash', 'progress', 'clock', 'shift', 'walkouts', 'pause',
  'title-sheet', 'stage', 'play', 'controls', 'ward-tabs', 'ward-name', 'ward-info', 'ward-status',
  'collect', 'build', 'upgrade', 'hire', 'tip', 'overlay', 'result-title', 'result-copy',
  'continue', 'retry', 'menu', 'mute'
].map(byId);

const game = createGame();
const renderer = createRenderer(playfield);
const audio = createAudio();
let hudSignature = '', shownPhase = '', previousTime = 0;

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function runSelfTests() {
  const checks = [
    ['Bridge state shape', () => {
      const sample = createGame();
      const ready = snapshot(sample);
      begin(sample);
      return ready.selfId === 'player-1' && ready.phase === 'ready' && ready.result === null
        && ready.players['player-1'].connected && snapshot(sample).phase === 'playing';
    }],
    ['Clock reads are pure', () => {
      const sample = createGame();
      begin(sample);
      step(sample, 0.04);
      const tick = stats(sample).tick;
      sample.phase = 'paused';
      step(sample, 0.04);
      return tick === 1 && stats(sample).tick === tick && stats(sample).tick === tick
        && snapshot(sample).phase === 'paused';
    }],
    ['Build and budget guards', () => {
      const sample = createGame();
      begin(sample);
      return !dispatch(sample, 'build', 2) && dispatch(sample, 'build', 1)
        && sample.cash === 35 && !dispatch(sample, 'build', 1) && !dispatch(sample, 'upgrade', 1)
        && sample.rooms[1].beds === 1 && sample.rooms[1].staff === 1;
    }],
    ['Beds and doctors increase capacity', () => {
      const sample = createGame();
      begin(sample);
      if (!dispatch(sample, 'upgrade', 0) || !dispatch(sample, 'hire', 0)) return false;
      sample.queue.push({ id: 4, index: 0, deadline: 10 }, { id: 5, index: 0, deadline: 10 });
      step(sample, 0.05);
      return sample.rooms[0].treating.length === 2 && sample.cash === 4;
    }],
    ['Treat, bill, and collect', () => {
      const sample = createGame();
      begin(sample);
      for (let i = 0; i < 82; i++) step(sample, 0.05);
      const billed = sample.rooms[0].fees;
      const before = sample.cash;
      return billed === WARDS[0].fee && sample.cured === 1 && dispatch(sample, 'collect', 0)
        && stats(sample).score === billed && sample.cash === before + billed
        && !dispatch(sample, 'collect', 0);
    }],
    ['Accreditation and walkout outcomes', () => {
      const win = createGame(), loss = createGame();
      begin(win);
      win.cured = LEVELS[0].target;
      win.rooms[0].fees = 23;
      dispatch(win, 'collect', 0);
      begin(loss);
      loss.missed = LEVELS[0].misses - 1;
      loss.queue.push({ id: 1, index: 1, deadline: 0 });
      step(loss, 0.05);
      return snapshot(win).result === 'win' && snapshot(loss).result === 'loss';
    }],
    ['Ten authored, progressively harder shifts', () => LEVELS.length === 10 &&
      LEVELS.every((level, index) => level.wave.every(ward => ward < level.wards) &&
        (!index || level.target > LEVELS[index - 1].target))]
  ];
  return Object.fromEntries(checks.map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Verified in isolated simulation.' : 'Unexpected simulation result.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}

function updateHUD() {
  const phase = snapshot(game).phase;
  const ready = phase === 'ready';
  const modal = ['paused', 'win', 'loss'].includes(phase);
  if (phase !== shownPhase) {
    const wasModal = !overlay.hidden;
    shownPhase = phase;
    clinic.dataset.phase = phase;
    titleSheet.hidden = showcase.hidden = !ready;
    hud.hidden = controls.hidden = ready;
    overlay.hidden = !modal;
    hud.inert = controls.inert = modal;
    if (modal) {
      const paused = phase === 'paused';
      setText(resultTitle, paused ? 'Shift paused' : phase === 'win' ? 'Shift complete!' : 'Shift closed');
      const summary = `${game.cured} cured · $${game.earned} collected`;
      const reason = game.missed >= LEVELS[game.level].misses ? 'Too many patients walked out.' : 'Time ran out.';
      setText(resultCopy, paused ? LEVELS[game.level].line : phase === 'win' ? summary : `${reason} ${summary}.`);
      setText(advance, paused ? 'Resume shift' : phase === 'loss' ? 'Try again'
        : game.level < LEVELS.length - 1 ? 'Next shift' : 'Choose a shift');
      retry.hidden = phase === 'loss';
      menu.hidden = phase === 'win' && game.level === LEVELS.length - 1;
      advance.focus();
    } else if (wasModal) {
      (ready ? play : pause).focus();
    }
  }
  stage.value = String(game.level);
  if (ready) return;

  const level = LEVELS[game.level], index = game.selected;
  const room = game.rooms[index], ward = WARDS[index], current = stats(game);
  const waiting = game.queue.find(patient => patient.index === index);
  const active = room.treating[0];
  const signature = [phase, index, current.cash, current.cured, current.remaining, current.missed,
    waiting?.id, active?.id, room.treating.length, room.beds, room.staff, ...game.rooms.map(item => item.fees)].join('/');
  if (hudSignature === signature) return;
  hudSignature = signature;

  setText(cash, `$${game.cash}`);
  setText(progress, `${game.cured} / ${level.target}`);
  setText(clock, `${Math.floor(current.remaining / 60)}:${String(current.remaining % 60).padStart(2, '0')}`);
  setText(shift, `Shift ${game.level + 1} · ${level.name}`);
  setText(walkouts, `${game.missed} / ${level.misses} walkouts`);
  for (const [i, tab] of [...wardTabs.children].entries()) {
    tab.setAttribute('aria-pressed', String(i === index));
    tab.dataset.due = Boolean(game.rooms[i].fees);
  }
  setText(wardName, ward.name);
  setText(wardInfo, room.beds ? `${ward.doctor} · ${room.beds} ${room.beds === 1 ? 'bed' : 'beds'} · ${room.staff} staff`
    : index < level.wards ? `Open with ${ward.doctor} and one bed` : 'Opens in a later shift');
  setText(wardStatus, active ? `${room.treating.length} in treatment` : waiting ? 'Patient waiting' : room.beds ? 'Available' : '');
  const hasRoom = room.beds > 0;
  collect.hidden = upgrade.hidden = hire.hidden = !hasRoom;
  build.hidden = hasRoom;
  build.disabled = index >= level.wards;
  collect.disabled = !room.fees;
  upgrade.disabled = room.beds >= RULES.maxBeds;
  hire.disabled = room.staff >= RULES.maxStaff;
  setText(collect, room.fees ? `Collect $${room.fees}` : 'Collect');
  setText(build, build.disabled ? 'Locked this shift' : `Open ${ward.name} · $${ward.cost}`);
  setText(upgrade, upgrade.disabled ? 'Beds full' : `Add bed $${price(game, 'upgrade', index)}`);
  setText(hire, hire.disabled ? 'Staff full' : `Hire $${price(game, 'hire', index)}`);
  const nextCase = waiting || active;
  setText(tip, game.cured >= level.target ? 'Quota met. Collect the remaining fees to finish the shift.'
    : nextCase ? `${waiting ? 'Waiting' : 'Treating'} · ${nextCase.name}`
      : room.fees ? 'Collect fees quickly to earn a streak bonus.' : level.line);
}

function showTitle() {
  Object.assign(game, createGame(game.level), { tick: game.tick });
  renderer.receive({ type: 'start' });
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const index = typeof action === 'object' ? action?.ward ?? action?.room : undefined;
  const requestedLevel = typeof action === 'object' ? action?.level : undefined;
  if (type === 'start' || type === 'restart') {
    const level = Number.isInteger(requestedLevel) && LEVELS[requestedLevel] ? requestedLevel : game.level;
    begin(game, level);
  } else if (type === 'pause' && game.phase === 'playing') {
    game.phase = 'paused';
  } else if (type === 'resume' && game.phase === 'paused') {
    game.phase = 'playing';
  } else if (type === 'next_level' && game.level < LEVELS.length - 1) {
    begin(game, game.level + 1);
  } else if (type === 'select_level' && game.phase === 'title' && Number.isInteger(requestedLevel) && LEVELS[requestedLevel]) {
    game.level = requestedLevel;
  } else if (type === 'menu') {
    showTitle();
  } else {
    const aliases = { build_department: 'build', upgrade_bed: 'upgrade', hire_staff: 'hire', collect_earnings: 'collect', select_ward: 'select' };
    const changed = dispatch(game, Object.hasOwn(aliases, type) ? aliases[type] : type, index);
    updateHUD();
    return changed;
  }
  updateHUD();
  return true;
}

window.__omGame = Object.freeze({
  getState: () => snapshot(game), getStats: () => stats(game), sendAction, runSelfTests
});

LEVELS.forEach((level, index) => stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, index)));
WARDS.forEach((ward, index) => {
  const tab = document.createElement('button');
  tab.type = 'button';
  tab.textContent = ward.name;
  tab.addEventListener('click', () => sendAction({ type: 'select', ward: index }));
  wardTabs.append(tab);
});

const bind = (element, action) => element.addEventListener('click', () => {
  audio.unlock();
  sendAction(action);
});
bind(play, 'start');
bind(pause, 'pause');
bind(retry, 'restart');
bind(menu, 'menu');
bind(collect, 'collect');
bind(build, 'build');
bind(upgrade, 'upgrade');
bind(hire, 'hire');
stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) }));
advance.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') sendAction('restart');
  else if (game.level < LEVELS.length - 1) sendAction('next_level');
  else sendAction('menu');
});
mute.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggle();
  mute.setAttribute('aria-pressed', String(muted));
  setText(mute, muted ? 'Sound off' : 'Sound on');
});
playfield.addEventListener('pointerup', event => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  const index = renderer.hit(event.clientX, event.clientY);
  if (index < 0) return;
  audio.unlock();
  const room = game.rooms[index];
  sendAction({ type: 'select', ward: index });
  if (room.fees) sendAction({ type: 'collect', ward: index });
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key !== 'Tab' || overlay.hidden) return;
  const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
  const first = buttons[0], last = buttons.at(-1);
  if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
  previousTime = 0;
});

new ResizeObserver(renderer.resize).observe(playfield);
renderer.resize();
updateHUD();

function frame(time) {
  const dt = previousTime ? Math.min(RULES.maxTick, Math.max(0, (time - previousTime) / 1000)) : 0;
  previousTime = time;
  step(game, dt);
  for (const event of game.events.splice(0)) {
    renderer.receive(event);
    audio.play(event.type);
  }
  renderer.draw(game, game.phase === 'paused' ? 0 : dt);
  updateHUD();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('five-star-clinic');
