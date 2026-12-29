import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, PALETTE, RULES } from './config.js';
import { BalloonGame } from './game.js';
import { Renderer } from './renderer.js';
import { BalloonAudio } from './audio.js';

const game = new BalloonGame();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

function getState() {
  const phase = phases[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    tick: game.tick,
    score: game.score,
    level: game.level + 1,
    combo: game.combo,
    bestCombo: game.bestCombo,
    popped: game.popped,
    escaped: game.escaped,
    charge: game.charge,
    blasts: game.blasts,
    balloons: game.balloons.filter(balloon => game.onField(balloon)).length,
  };
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

const element = id => document.getElementById(id);
const canvas = element('scene');
const picker = element('stage');
const title = element('title');
const hud = element('hud');
const overlay = element('overlay');
const proceed = element('continue');
const renderer = new Renderer(canvas);
const audio = new BalloonAudio();
const format = new Intl.NumberFormat('en');
const stageLabel = i => String(i + 1).padStart(2, '0') + ' / ' + LEVELS[i].name;
let pointer = null;
let cursor = null;
let outcomeTime = 0;
let hudSignature = '';
let clock = 0;
let previous = null;

LEVELS.forEach((stage, i) => picker.add(new Option(stageLabel(i), i)));

function begin(level) {
  game.start(level);
  picker.value = String(level);
  renderer.reset();
  outcomeTime = 0;
  pointer = null;
  cursor = null;
  syncHud();
  canvas.focus({ preventScroll: true });
}

function showStages() {
  game.phase = 'title';
  pointer = null;
  cursor = null;
  syncHud();
  element('play').focus({ preventScroll: true });
}

function sendAction(action, payload) {
  const input = typeof action === 'string' ? { ...payload, type: action } : action;
  const type = input?.type ?? input?.action;
  const requested = Number(input?.level ?? input?.stage);
  const validStage = Number.isInteger(requested) && requested >= 1 && requested <= LEVELS.length;
  switch (type) {
    case 'start':
      begin(validStage ? requested - 1 : Number(picker.value));
      return true;
    case 'restart':
      begin(game.level);
      return true;
    case 'next_level':
      if (game.level >= LEVELS.length - 1) return false;
      begin(game.level + 1);
      return true;
    case 'select_level':
    case 'select_stage':
      if (game.phase !== 'title' || !validStage) return false;
      game.level = requested - 1;
      picker.value = String(game.level);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      pointer = null;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      previous = null;
      syncHud();
      canvas.focus({ preventScroll: true });
      return true;
    case 'tap':
    case 'pop': {
      if (game.phase !== 'playing') return false;
      const result = Number.isInteger(input.id)
        ? game.pop(game.balloons.find(balloon => balloon.id === input.id))
        : Number.isFinite(input.x) && Number.isFinite(input.y) && game.popAt(input.x, input.y);
      if (result) syncHud();
      return result;
    }
    default:
      return false;
  }
  syncHud();
  return true;
}

function syncHud() {
  const onTitle = game.phase === 'title';
  const paused = game.phase === 'paused';
  const victory = game.phase === 'victory';
  const showOverlay = paused || ((victory || game.phase === 'gameover') && outcomeTime > .55);
  const signature = [game.phase, game.level, game.score, game.combo, game.charge, Boolean(game.rainbow), game.escaped, showOverlay].join('/');
  if (signature === hudSignature) return;
  hudSignature = signature;
  title.hidden = !onTitle;
  hud.hidden = onTitle;
  hud.inert = game.phase !== 'playing';
  canvas.tabIndex = game.phase === 'playing' ? 0 : -1;
  const overlayWasHidden = overlay.hidden;
  overlay.hidden = !showOverlay;
  if (onTitle) return;

  const { target, limit } = game.stage;
  element('stage-name').textContent = stageLabel(game.level);
  element('score').textContent = format.format(game.score);
  element('combo').textContent = game.combo > 1 ? game.combo + '× Combo' : '';
  element('target').textContent = 'Goal ' + format.format(target);
  element('goal').max = target;
  element('goal').value = game.score;
  element('charge').max = RULES.chargeNeeded;
  element('charge').value = game.rainbow ? RULES.chargeNeeded : game.charge;
  element('rainbow-label').textContent = game.rainbow ? 'Rainbow ready' : 'Rainbow';
  element('charge-number').textContent = game.rainbow ? '' : game.charge + ' / ' + RULES.chargeNeeded;
  element('play-hint').textContent = game.rainbow ? 'Tap the rainbow balloon to blast nearby colors'
    : game.combo > 1 ? 'Keep popping to hold the combo' : 'Tap 2 or more matching neighbors';
  const escape = element('escapes');
  escape.textContent = game.escaped + ' / ' + limit;
  escape.parentElement.classList.toggle('danger', game.escaped >= limit - 3);
  if (!showOverlay) return;

  const last = game.level === LEVELS.length - 1;
  element('result-mark').textContent = paused ? 'Ⅱ' : victory ? '✦' : '↑';
  element('result-title').textContent = paused ? 'Paused' : victory ? (last ? 'Regatta champion!' : 'Stage cleared!') : 'Up and away!';
  element('result-copy').textContent = paused ? game.stage.name + ' · ' + format.format(game.score) + ' points'
    : victory ? format.format(game.score) + ' points · Best combo ' + game.bestCombo + '×'
    : 'Too many balloons escaped. You scored ' + format.format(game.score) + ' points.';
  proceed.textContent = paused ? 'Resume' : victory ? (last ? 'Play again' : 'Next stage') : 'Try again';
  if (overlayWasHidden) proceed.focus({ preventScroll: true });
}

function keyboardTarget() {
  const candidates = game.balloons.filter(balloon => game.onField(balloon));
  if (!candidates.length) return null;
  const anchor = cursor ?? { lane: 2, row: candidates[0].row };
  return candidates.reduce((nearest, balloon) => {
    const distance = item => Math.abs(item.row - anchor.row) * 2 + Math.abs(item.lane - anchor.lane);
    return distance(balloon) < distance(nearest) ? balloon : nearest;
  });
}

function moveCursor(key) {
  const active = keyboardTarget();
  if (!active) return;
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const direction = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  const axis = horizontal ? 'lane' : 'row';
  const other = horizontal ? 'row' : 'lane';
  const candidates = game.balloons.filter(balloon => game.onField(balloon) && (balloon[axis] - active[axis]) * direction > 0);
  const distance = balloon => Math.abs(balloon[axis] - active[axis]) + Math.abs(balloon[other] - active[other]) * 2;
  cursor = candidates.reduce((nearest, balloon) => !nearest || distance(balloon) < distance(nearest) ? balloon : nearest, null) ?? active;
}

element('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
picker.addEventListener('change', () => sendAction('select_stage', { level: Number(picker.value) + 1 }));
element('pause').addEventListener('click', () => sendAction('pause'));
element('stages').addEventListener('click', showStages);
proceed.addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory' && game.level < LEVELS.length - 1) sendAction('next_level');
  else sendAction('restart');
});

canvas.addEventListener('pointermove', event => {
  if (event.pointerType !== 'touch' && game.phase === 'playing') {
    cursor = null;
    pointer = renderer.fromPointer(event);
  }
});
canvas.addEventListener('pointerleave', () => { pointer = null; });
canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  canvas.focus({ preventScroll: true });
  cursor = null;
  const position = renderer.fromPointer(event);
  pointer = event.pointerType === 'touch' ? null : position;
  sendAction('tap', position);
});

canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    pointer = null;
    moveCursor(event.key);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    if (event.repeat) return;
    audio.unlock();
    cursor = keyboardTarget();
    if (cursor) sendAction('pop', { id: cursor.id });
  }
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.repeat || picker === document.activeElement) return;
  if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});

document.addEventListener('visibilitychange', () => { previous = null; });

function frame(now) {
  const dt = previous === null ? 0 : Math.max(0, Math.min(.05, (now - previous) / 1000));
  previous = now;
  if (game.phase !== 'paused') clock += dt;
  const wasPlaying = game.phase === 'playing';
  if (wasPlaying) game.step(dt);
  if (wasPlaying && game.phase === 'gameover') audio.play({ type: 'gameover' });

  for (const event of game.drainEvents()) {
    renderer.consume(event);
    audio.play(event);
  }
  if (game.phase !== 'paused') renderer.advance(dt);
  if (game.phase === 'victory' || game.phase === 'gameover') outcomeTime += dt;
  const activeCursor = game.phase === 'playing' && cursor ? keyboardTarget() : null;
  const hovered = game.phase === 'playing' && pointer ? game.hit(pointer.x, pointer.y) : null;
  const highlighted = activeCursor || hovered ? game.group(activeCursor ?? hovered) : [];
  renderer.render(game, clock, highlighted, activeCursor);
  syncHud();
  requestAnimationFrame(frame);
}

function runSelfTests() {
  const tests = {};
  const check = (name, detail, verify) => {
    try {
      tests[name] = { pass: Boolean(verify()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: String(error) };
    }
  };
  const fresh = () => {
    const model = new BalloonGame();
    model.start(0);
    return model;
  };
  check('authoredStages', 'Ten valid layouts with increasing speed and score goals.', () =>
    LEVELS.length === 10 && LEVELS.every((stage, i) => stage.rows.length >= FIELD.initialRows
      && stage.rows.every(row => row.length === FIELD.lanes && [...row].every(color => color === '.' || (color !== 'R' && PALETTE[color])))
      && (!i || (stage.speed > LEVELS[i - 1].speed && stage.target > LEVELS[i - 1].target))));
  check('matchingNeighbors', 'Four edge-linked pink balloons pop, while a lone balloon stays.', () => {
    const model = fresh();
    const origin = model.balloons[0];
    model.balloons[5].color = 'V';
    const lone = model.balloons.find(balloon => model.group(balloon).length === 1);
    const position = model.position(origin);
    return Boolean(lone && !model.pop(lone) && model.group(origin).length === 4
      && model.popAt(position.x, position.y) && model.popped === 4 && model.score === 350);
  });
  check('comboWindow', 'A second successful pop doubles points, then the combo expires.', () => {
    const model = fresh();
    model.pop(model.balloons[0]);
    model.pop(model.balloons.find(balloon => balloon.color === 'Y'));
    const doubled = model.combo === 2 && model.score === 1050;
    model.step(RULES.chainSeconds + .01);
    return doubled && model.combo === 0 && model.bestCombo === 2;
  });
  check('rainbowBlast', 'Building charge creates a rainbow that bursts nearby colors.', () => {
    const model = fresh();
    for (const color of ['P', 'Y', 'T']) model.pop(model.balloons.find(balloon => balloon.color === color));
    if (!model.rainbow || model.charge !== 0) return false;
    const remaining = model.balloons.length;
    return model.pop(model.rainbow) && model.blasts === 1 && model.rainbow === null && model.balloons.length < remaining - 1;
  });
  check('clockAndPause', 'Only active steps advance the clock and move balloons.', () => {
    const model = fresh();
    const top = model.balloons[0];
    const initialY = top.y;
    model.phase = 'paused';
    model.step(.05);
    if (model.tick !== 0 || top.y !== initialY) return false;
    model.phase = 'playing';
    model.step(.05);
    return model.tick === 1 && top.y < initialY && getStats().tick === getStats().tick;
  });
  check('escapeLimit', 'Escaping the rise line consumes the stage allowance and ends the run.', () => {
    const model = fresh();
    for (let i = 0; i < 400 && model.phase === 'playing'; i++) model.step(.05);
    return model.phase === 'gameover' && model.escaped >= model.stage.limit;
  });
  check('victoryAndRestart', 'Reaching the target wins, and a new stage clears the run.', () => {
    const model = fresh();
    model.score = model.stage.target - 1;
    model.pop(model.balloons[0]);
    const won = model.phase === 'victory' && !model.pop(model.balloons[0]);
    model.start(1);
    return won && model.phase === 'playing' && model.score === 0 && model.level === 1 && model.tick === 0;
  });
  return tests;
}

syncHud();
requestAnimationFrame(frame);
bootstrapGameSdk('balloon-pop-frenzy');
