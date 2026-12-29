import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES, clamp } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = new Game();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

function getState() {
  const phase = phases[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.player.x, z: phase === 'ready' ? 0 : game.player.z } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    tick: game.tick, level: game.level + 1, score: game.score, rescued: game.rescued,
    kills: game.kills, squad: game.squad, armor: game.armor, combo: game.combo,
    seconds: game.clock, distance: Math.min(1, game.clock / game.stage.end),
    boost: Math.max(0, game.boostUntil - game.clock),
  };
}

function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test(new Game())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }

  check('routes', 'Ten authored routes use valid lanes and keep the final approach clear.', test => {
    return STAGES.length === 10 && STAGES.every((stage, index) =>
      (!index || stage.speed > STAGES[index - 1].speed)
      && stage.waves.every(({ time, spawns }, i) =>
        (!i || time > stage.waves[i - 1].time) && time + RULES.contact / stage.speed < stage.end
        && spawns.every(({ kind, x }) => kind && Math.abs(x) <= RULES.edge))
      && test.select(9) && test.stage === STAGES[9]);
  });
  check('timer', 'Only playing simulation advances its tick and elapsed time.', test => {
    test.update(RULES.step);
    test.action('start');
    test.update(RULES.step);
    test.action('pause');
    test.update(RULES.step);
    test.action('resume');
    test.update(RULES.step);
    return test.tick === 2 && test.clock === 2 * RULES.step;
  });
  check('steering', 'Steering clamps the target and moves within the speed limit.', test => {
    test.action('start');
    test.action('steer', { x: 999 });
    test.update(RULES.step);
    return test.player.target === RULES.edge
      && test.player.x === RULES.steerSpeed * RULES.step
      && !test.action('steer', { x: NaN });
  });
  check('combat', 'Auto-fire clears a blocking walker and scores the takedown.', test => {
    test.action('start');
    test.spawn('walker', 0, 0.63);
    for (let frame = 0; frame < 20; frame++) test.update(RULES.step);
    return test.score === 100 && test.kills === 1 && test.combo === 1 && test.entities.length === 0;
  });
  check('supplies', 'Rescue adds a squad member and ammo produces a boosted volley.', test => {
    test.action('start');
    test.spawn('ammo', 0, RULES.contact);
    test.spawn('survivor', 0, RULES.contact);
    test.update(RULES.step);
    for (let frame = 0; frame < 20; frame++) test.update(RULES.step);
    return test.rescued === 1 && test.squad === 2 && test.score === 400
      && test.boostUntil > test.clock && test.shots.some(shot => shot.damage === 2);
  });
  check('extraction', 'Reaching the beacon wins, missing it loses, and next route resets the run.', test => {
    test.action('start');
    test.wave = test.stage.waves.length;
    test.clock = test.stage.end;
    test.update(RULES.step);
    if (test.phase !== 'victory' || !test.action('next_level') || test.level !== 1 || test.score !== 0) return false;
    test.wave = test.stage.waves.length;
    test.clock = test.stage.end + RULES.extractionWindow;
    test.update(RULES.step);
    return test.phase === 'gameover';
  });
  check('armor', 'A collision consumes the final armor and restart restores the squad.', test => {
    test.action('start');
    test.armor = 1;
    test.spawn('barrier', 0, RULES.contact);
    test.update(RULES.step);
    return test.phase === 'gameover' && test.action('restart')
      && test.armor === RULES.armor && test.entities.length === 0;
  });
  return results;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const data = typeof action === 'object' && action ? action : {};
  const accepted = game.action(type, data);
  if (accepted && type !== 'steer' && type !== 'move' && type !== 'shoot' && type !== 'fire') {
    held.clear();
    drag = null;
    syncInterface();
  }
  return accepted;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

const find = id => document.getElementById(id);
const frame = find('frame');
const field = find('field');
const stageSelect = find('stage-select');
const resultPrimary = find('result-primary');
const armor = find('armor');
const runCall = find('run-call');
const renderer = new Renderer(field);
const audio = createAudio();
const portrait = window.matchMedia('(max-aspect-ratio: 1/1)');
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const held = new Set();
let drag;
let lastFrame = 0;
let accumulator = 0;
let ambient = 0;
let nextRotor = 0;
let redraw = true;

for (const [index, stage] of STAGES.entries()) {
  const option = document.createElement('option');
  option.value = index + 1;
  option.textContent = String(index + 1).padStart(2, '0') + '  /  ' + stage.name;
  stageSelect.append(option);
}
armor.setAttribute('aria-valuemax', String(RULES.armor));
for (let i = 0; i < RULES.armor; i++) armor.append(document.createElement('i'));

function text(id, value) {
  const node = find(id);
  if (node.textContent !== value) node.textContent = value;
}

function syncInterface() {
  const phase = game.phase;
  const changed = frame.dataset.phase !== phase;
  frame.dataset.phase = phase;
  redraw = true;
  find('title-panel').hidden = phase !== 'title';
  find('hud').hidden = phase !== 'playing';
  find('pause').hidden = phase !== 'playing';
  find('result').hidden = phase === 'title' || phase === 'playing';
  find('hint').hidden = !find('result').hidden;
  if (phase === 'title' || phase === 'playing') {
    stageSelect.value = game.level + 1;
    text('brief', game.stage.brief);
    text('run-route', 'ROUTE ' + String(game.level + 1).padStart(2, '0'));
    text('run-name', game.stage.name);
    nextRotor = game.stage.end - 5;
    if (phase === 'playing') updateHud();
    if (changed && phase === 'title') find('play').focus({ preventScroll: true });
    return;
  }

  const paused = phase === 'paused';
  const won = phase === 'victory';
  text('result-kicker', game.stage.name.toUpperCase());
  text('result-title', paused ? 'Run paused' : won ? 'Extraction complete' : 'Evacuation failed');
  text('result-detail', paused ? 'Resume when you’re ready.' : game.reason);
  text('result-stats', game.score.toLocaleString('en') + ' points  ·  ' + game.rescued + ' rescued');
  resultPrimary.dataset.action = paused ? 'resume' : won && game.level < STAGES.length - 1 ? 'next_level' : 'restart';
  resultPrimary.textContent = paused ? 'Resume' : resultPrimary.dataset.action === 'next_level' ? 'Next route' : 'Play again';
  find('retry').hidden = !won || resultPrimary.dataset.action === 'restart';
  if (changed) resultPrimary.focus({ preventScroll: true });
}

function updateHud() {
  text('score', String(game.score).padStart(6, '0'));
  text('squad', String(game.squad).padStart(2, '0'));
  if (Number(armor.getAttribute('aria-valuenow')) !== game.armor) {
    armor.setAttribute('aria-valuenow', game.armor);
    [...armor.children].forEach((segment, index) => segment.toggleAttribute('data-empty', index >= game.armor));
  }
  const remaining = game.stage.end - game.clock;
  text('remaining', Math.max(0, Math.ceil(remaining)) + ' S');
  find('progress').style.transform = 'scaleX(' + clamp(game.clock / game.stage.end, 0, 1) + ')';
  const notice = remaining <= 5 ? 'MOVE INTO THE BEACON'
    : game.boostUntil > game.clock ? 'RAPID FIRE'
    : game.combo >= 4 ? game.combo + ' HIT COMBO' : '';
  runCall.hidden = !notice;
  text('run-call', notice);
}

function fromUi(action) {
  audio.unlock();
  sendAction(action);
}

find('play').addEventListener('click', () => fromUi('start'));
find('pause').addEventListener('click', () => fromUi('pause'));
find('retry').addEventListener('click', () => fromUi('restart'));
find('routes').addEventListener('click', () => fromUi('menu'));
resultPrimary.addEventListener('click', () => fromUi(resultPrimary.dataset.action));
stageSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageSelect.value) }));
find('sound').addEventListener('click', event => {
  audio.unlock();
  const muted = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.textContent = muted ? 'Sound Off' : 'Sound On';
});

const hasDragSurface = event => event.target === field || (portrait.matches && !event.target.closest('button, select'));
frame.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || drag || event.button !== 0 || !hasDragSurface(event)) return;
  audio.unlock();
  frame.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, start: event.clientX, origin: game.player.x, width: field.getBoundingClientRect().width };
});
frame.addEventListener('pointermove', event => {
  if (event.pointerId !== drag?.id) return;
  sendAction({ type: 'steer', x: drag.origin + (event.clientX - drag.start) / (drag.width * 0.38) });
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  frame.addEventListener(type, event => { if (event.pointerId === drag?.id) drag = null; });
}

const directions = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };
window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (game.phase === 'playing') fromUi('pause');
    else if (game.phase === 'paused') fromUi('resume');
    return;
  }
  if (game.phase !== 'playing' || !(event.code in directions)) return;
  event.preventDefault();
  held.add(event.code);
});
window.addEventListener('keyup', event => held.delete(event.code));
window.addEventListener('blur', () => {
  held.clear();
  drag = null;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
  lastFrame = 0;
  accumulator = 0;
});

function resize() {
  frame.classList.toggle('portrait', portrait.matches);
  renderer.resize();
  redraw = true;
}

function loop(now) {
  const delta = lastFrame ? clamp((now - lastFrame) / 1000, 0, RULES.maxFrame) : 0;
  lastFrame = now;
  const active = game.phase === 'playing';
  const attract = game.phase === 'title' && !reduced.matches;
  if (attract) ambient += delta;
  if (active) {
    const direction = Math.sign([...held].reduce((sum, code) => sum + directions[code], 0));
    if (direction || held.size) game.action('steer', { x: game.player.x + direction * RULES.steerSpeed * delta });
    accumulator += delta;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      game.update(RULES.step);
      accumulator -= RULES.step;
    }
    if (game.clock >= nextRotor) {
      audio.play('rotor');
      nextRotor = game.clock + 0.24;
    }
    for (const event of game.sounds) audio.play(event);
    game.sounds.length = 0;
    if (game.phase === 'playing') updateHud();
    else syncInterface();
  } else {
    accumulator = 0;
  }
  if (redraw || active || attract) {
    renderer.draw(game, ambient, reduced.matches);
    redraw = false;
  }
  requestAnimationFrame(loop);
}

new ResizeObserver(resize).observe(field);
portrait.addEventListener('change', resize);
reduced.addEventListener('change', () => { redraw = true; });
renderer.backdrop.addEventListener('load', () => { redraw = true; });
resize();
syncInterface();
requestAnimationFrame(loop);
bootstrapGameSdk('doomsday-escape-run');
