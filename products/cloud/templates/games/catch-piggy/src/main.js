import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES, TOYS, WIDTH } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { ToyAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('playfield');
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new ToyAudio();
const stageSelect = byId('stages');
const clock = document.querySelector('.clock');
const trayReadout = document.querySelector('.tray-readout');
const progress = document.querySelector('.progress');
const boosters = [...document.querySelectorAll('[data-boost]')];
const phaseName = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const number = value => String(value).padStart(2, '0');

for (const [index, level] of LEVELS.entries()) {
  stageSelect.add(new Option(level.name, index + 1));
}

let lastPhase;
let cursorToy = null;
let frameTime;
let ambientTime = 0;

function setText(id, content) {
  const element = byId(id);
  const value = String(content);
  if (element.textContent !== value) element.textContent = value;
}

function sync() {
  const title = game.phase === 'title';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const final = game.level === LEVELS.length - 1;
  const overlay = !title && game.phase !== 'playing';
  if (game.phase !== lastPhase) {
    byId('title-screen').hidden = !title;
    byId('play-hud').hidden = title;
    byId('overlay').hidden = !overlay;
    byId('play-hud').inert = overlay;
    byId('sound').inert = overlay;
    canvas.inert = overlay;
    if (overlay) {
      setText('end-caption', 'STAGE ' + number(game.level + 1) + ' / ' + LEVELS[game.level].name.toUpperCase());
      setText('end-title', paused ? 'Taking a break?' : won ? (final ? 'Toy Box Champion!' : 'Pile cleared!') : (game.reason === 'tray' ? 'Tray jam!' : 'Time’s up!'));
      setText('end-text', paused ? 'Your pile will be here.' : won ? game.score.toLocaleString() + ' points · All toys matched' : game.reason === 'tray' ? 'Use Auto-Match or Pop-Out to free a slot.' : 'Give the pile another tumble.');
      setText('continue', paused ? 'Resume' : won && !final ? 'Next stage' : 'Try again');
      byId('replay').hidden = !paused && (!won || final);
      byId('continue').focus({ preventScroll: true });
    }
    lastPhase = game.phase;
  }
  if (title) {
    if (stageSelect.value !== String(game.level + 1)) stageSelect.value = game.level + 1;
    setText('stage-caption', 'STAGE ' + number(game.level + 1) + ' / ' + LEVELS.length);
    byId('prev').disabled = game.level === 0;
    byId('next').disabled = final;
    return;
  }
  setText('level-label', 'STAGE ' + number(game.level + 1) + ' · SCORE');
  setText('score', game.score.toLocaleString());
  const time = Math.ceil(game.time);
  setText('time', Math.floor(time / 60) + ':' + number(time % 60));
  setText('clock-label', game.freezeLeft > 0 ? 'FROZEN · ' + Math.ceil(game.freezeLeft) + 'S' : 'TIME LEFT');
  clock.toggleAttribute('data-urgent', time <= 12);
  clock.toggleAttribute('data-frozen', game.freezeLeft > 0);
  const percent = Math.round(game.matched / game.total * 100);
  if (progress.getAttribute('aria-valuenow') !== String(percent)) {
    progress.setAttribute('aria-valuenow', percent);
    byId('progress-fill').style.transform = 'scaleX(' + percent / 100 + ')';
  }
  trayReadout.toggleAttribute('data-full', game.full);
  setText('tray-count', game.tray.length + ' / ' + RULES.traySize);
  setText('tray-message', game.full ? 'TRAY FULL · ' + Math.ceil(game.fullLeft) + 'S TO RESCUE' :
    game.combo > 1 && game.comboLeft > 0 ? game.combo + '× COMBO' : 'MATCH 3 OF A KIND');
  for (const button of boosters) {
    const type = button.dataset.boost;
    const count = button.querySelector('b');
    if (count.textContent !== String(game.stock[type])) count.textContent = game.stock[type];
    button.disabled = !game.canBoost(type);
  }
}

function flushEvents() {
  for (const event of game.events.splice(0)) {
    renderer.event(event, game);
    audio.play(event.type, event.combo);
    if (event.type === 'reset') cursorToy = null;
    if (event.type === 'match') setText('announcement', TOYS[event.toyType].name + ' triple. ' + event.points + ' points.');
    if (event.type === 'full') setText('announcement', 'Tray full. Use Auto-Match or Pop-Out.');
  }
}

function sendAction(action) {
  const args = typeof action === 'string' ? { type: action } : action;
  if (!args || typeof args.type !== 'string') return false;
  const previousPhase = game.phase;
  let accepted = true;
  switch (args.type) {
    case 'start':
      if (game.phase !== 'title') return false;
      game.reset();
      audio.play('start');
      break;
    case 'restart':
      game.reset();
      audio.play('start');
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.level + 1 >= LEVELS.length) return false;
      game.level++;
      game.reset();
      audio.play('start');
      break;
    case 'select_level':
      if (game.phase !== 'title') return false;
      accepted = game.select(args.level - 1);
      break;
    case 'home':
      game.reset('title');
      break;
    case 'pick':
    case 'tap': {
      const toy = args.id == null ? game.visibleToy(args.x, args.y) :
        game.toys.find(candidate => candidate.id === args.id);
      accepted = game.pick(toy);
      break;
    }
    case 'freeze':
    case 'auto_match':
    case 'pop_out':
      accepted = game.boost(args.type);
      break;
    default:
      return false;
  }
  flushEvents();
  sync();
  if (game.phase !== previousPhase && game.phase === 'playing') canvas.focus({ preventScroll: true });
  if (game.phase !== previousPhase && game.phase === 'title') byId('play').focus({ preventScroll: true });
  return accepted;
}

function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: detail + ' ' + error.message };
    }
  }
  check('stage_inventory', 'All ten stages contain complete triples and increase in size.', () => {
    let last = 0;
    return LEVELS.length === 10 && LEVELS.every((stage, index) => {
      const test = new Game();
      test.select(index);
      test.reset();
      const grew = test.total > last;
      last = test.total;
      return grew && test.time === stage.seconds && Object.keys(stage.sets)
        .every(type => test.toys.filter(toy => toy.type === type).length === stage.sets[type] * RULES.matchSize);
    });
  });
  check('triples_and_combo', 'Matching clears three slots and a quick second match increases the score.', () => {
    const test = new Game();
    test.reset();
    for (const type of ['pig', 'bear']) {
      test.toys.filter(toy => toy.type === type).slice(0, 3).forEach(toy => test.pick(toy));
    }
    return test.tray.length === 0 && test.matched === 6 && test.combo === 2 && test.score === RULES.points * 3;
  });
  check('full_tray_rescue', 'A full tray rejects picks, and Auto-Match can clear it without overfilling.', () => {
    const test = new Game();
    test.select(9);
    test.reset();
    Object.keys(TOYS).slice(0, 7).forEach(type => test.pick(test.toys.find(toy => toy.type === type)));
    const rejected = !test.pick(test.toys[0]);
    return rejected && test.full && test.boost('auto_match') && test.tray.length === 6 && test.stock.auto_match === 0;
  });
  check('pop_out', 'Pop-Out returns the last collected toy to the pile with its identity intact.', () => {
    const test = new Game();
    test.reset();
    const toy = test.toys[0];
    test.pick(toy);
    return test.boost('pop_out') && test.toys.includes(toy) && test.tray.length === 0 && !test.boost('pop_out');
  });
  check('freeze_and_pause', 'Freeze holds the clock; pause holds both simulation tick and freeze timer.', () => {
    const test = new Game();
    test.reset();
    const time = test.time;
    test.boost('freeze');
    test.step(.025);
    const freeze = test.freezeLeft;
    test.phase = 'paused';
    test.step(.025);
    return test.tick === 1 && test.time === time && test.freezeLeft === freeze && freeze < RULES.freezeTime;
  });
  check('terminal_states', 'Clearing the pile wins; running out of time or rescue time loses.', () => {
    const test = new Game();
    test.reset();
    for (const type of Object.keys(TOYS)) test.toys.filter(toy => toy.type === type).forEach(toy => test.pick(toy));
    const won = test.phase === 'victory';
    test.reset();
    test.time = .01;
    test.step(.02);
    const timedOut = test.phase === 'gameover' && test.reason === 'time';
    test.select(9);
    test.reset();
    Object.keys(TOYS).slice(0, 7).forEach(type => test.pick(test.toys.find(toy => toy.type === type)));
    test.fullLeft = .01;
    test.step(.02);
    return won && timedOut && test.phase === 'gameover' && test.reason === 'tray';
  });
  check('topmost_pick', 'Tapping overlapped toys selects the one drawn on top.', () => {
    const test = new Game();
    const [bottom, top] = test.toys;
    bottom.x = top.x = 195;
    bottom.y = top.y = 400;
    test.toys = [bottom, top];
    return test.visibleToy(195, 400) === top && test.visibleToy(0, 0) === null;
  });
  return checks;
}

window.__omGame = {
  getState() {
    const phase = phaseName[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return { tick: game.tick, score: game.score, level: game.level + 1, time: game.time,
      remaining: game.toys.length, matched: game.matched, tray: game.tray.length, combo: game.combo };
  },
  sendAction,
  runSelfTests,
};

function resize() {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  game.resize(height * WIDTH / width);
  renderer.resize(width, height, Math.min(2, window.devicePixelRatio || 1));
}

function position(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) / rect.width * WIDTH,
    y: (event.clientY - rect.top) / rect.height * game.height };
}

canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  audio.unlock();
  sendAction({ type: 'pick', ...position(event) });
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || game.phase !== 'playing') return;
  const { x, y } = position(event);
  renderer.hover = game.visibleToy(x, y)?.id ?? null;
});
canvas.addEventListener('pointerleave', () => { renderer.hover = null; });
canvas.addEventListener('blur', () => { renderer.hover = null; });
canvas.addEventListener('keydown', event => {
  if (game.phase !== 'playing') return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    const visible = game.toys.filter(toy => game.visibleToy(toy.x, toy.y) === toy).sort((a, b) => a.x - b.x || a.y - b.y);
    const index = visible.findIndex(toy => toy.id === cursorToy);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const toy = visible[index === -1 ? (delta === 1 ? 0 : visible.length - 1) : (index + delta + visible.length) % visible.length];
    cursorToy = renderer.hover = toy?.id ?? null;
    if (toy) setText('announcement', TOYS[toy.type].name);
  }
  if ((event.key === 'Enter' || event.key === ' ') && cursorToy !== null) {
    event.preventDefault();
    audio.unlock();
    sendAction({ type: 'pick', id: cursorToy });
    cursorToy = renderer.hover = null;
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});

function bind(id, action) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    sendAction(typeof action === 'function' ? action() : action);
  });
}

bind('play', 'start');
bind('pause', 'pause');
bind('prev', () => ({ type: 'select_level', level: game.level }));
bind('next', () => ({ type: 'select_level', level: game.level + 2 }));
bind('continue', () => game.phase === 'paused' ? 'resume' :
  game.phase === 'victory' && game.level < LEVELS.length - 1 ? 'next_level' : 'restart');
bind('replay', 'restart');
bind('home', 'home');
stageSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageSelect.value) }));
for (const button of boosters) button.addEventListener('click', () => {
  audio.unlock();
  sendAction(button.dataset.boost);
});
byId('sound').addEventListener('click', () => byId('sound').setAttribute('aria-pressed', audio.toggle()));
document.addEventListener('visibilitychange', () => {
  frameTime = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

const observer = new ResizeObserver(resize);
observer.observe(canvas);
resize();
flushEvents();
sync();
renderer.draw(game, 0, 0);

function frame(now) {
  const dt = frameTime === undefined ? 0 : Math.min(.033, Math.max(0, (now - frameTime) / 1000));
  frameTime = now;
  if (dt > 0) game.step(dt);
  flushEvents();
  sync();
  if (game.phase === 'title' || game.phase === 'playing') ambientTime += dt;
  if (reducedMotion.matches) renderer.shake = 0;
  renderer.draw(game, game.phase === 'paused' ? 0 : dt, reducedMotion.matches ? 0 : ambientTime);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('catch-piggy');
