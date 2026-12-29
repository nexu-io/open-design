import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { AUTO_INTERVALS, FIELD, LEVELS, payoutMultiplier } from './config.js';
import { PlinkoGame } from './game.js';
import { BoardRenderer } from './renderer.js';
import { MarbleAudio } from './audio.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const upgrades = [...document.querySelectorAll('[data-buy]')];
const STORAGE_SLOT = 'plinky:sound:v2';

function readSound() {
  try { return sdkStorage.getItem(STORAGE_SLOT) !== 'off'; }
  catch { return true; }
}

const game = new PlinkoGame();
const demo = new PlinkoGame();
const renderer = new BoardRenderer(ui.board);
const audio = new MarbleAudio(readSound());
const money = new Intl.NumberFormat('en-US');
const cash = value => '$' + money.format(value);
const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let lastHud = '';
let shownPhase;
let demoWait = 0.35;
let beforeOverlay;

function runSelfTests() {
  const results = {};
  const test = (name, detail, check) => {
    try { results[name] = { pass: Boolean(check()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  };
  const fresh = () => {
    const session = new PlinkoGame(() => 0.61);
    session.start();
    return session;
  };
  test('stageLayouts', 'Ten configured stages build peg fields and nine positive reward slots.', () =>
    LEVELS.length === 10 && LEVELS.every((level, i) => {
      const session = new PlinkoGame();
      session.choose(i);
      return session.pegs.length > 60 && level.slots.length === 9 &&
        level.slots.every(value => value > 0) && (!i || level.goal > LEVELS[i - 1].goal);
    }));
  test('pauseFreezesSimulation', 'Fixed steps advance only while playing.', () => {
    const session = fresh();
    session.advance(0.025);
    const tick = session.tick;
    session.pause();
    session.advance(1);
    if (!tick || session.tick !== tick) return false;
    session.resume();
    session.advance(0.025);
    return session.tick > tick;
  });
  test('marbleLands', 'A real marble clears the pegs and credits its reward.', () => {
    const session = fresh();
    if (!session.drop(340) || session.drop(340)) return false;
    for (let i = 0; i < 720 && !session.landed; i++) session.advance(1 / 60);
    return session.landed === 1 && session.wallet === session.score && session.score > 0;
  });
  test('upgradeEconomy', 'A purchase debits the bank and adds a marble to every drop.', () => {
    const session = fresh();
    const price = session.price('split');
    if (session.buy('split')) return false;
    session.wallet = price;
    return session.buy('split') && session.wallet === 0 && session.drop() && session.balls.length === 2;
  });
  test('idleDrops', 'Auto Drop produces a marble without a manual drop.', () => {
    const session = fresh();
    session.wallet = session.price('auto');
    session.buy('auto');
    for (let i = 0; i < 180; i++) session.advance(1 / 60);
    return session.balls.length > 0 || session.landed > 0;
  });
  test('stageProgression', 'A stage win opens the next board and carries the bank and upgrades.', () => {
    const session = fresh();
    session.wallet = 100;
    session.buy('value');
    session.score = session.level.goal;
    session.advance(0.02);
    return session.phase === 'victory' && session.nextLevel() && session.index === 1 &&
      session.phase === 'playing' && session.wallet === 45 && session.upgrades.value === 1 && session.score === 0;
  });
  test('rushTimeout', 'Rush can end in a loss and restart at full time.', () => {
    const session = new PlinkoGame();
    session.choose(3, 'rush');
    session.start();
    session.remaining = 0.01;
    session.advance(0.03);
    return session.phase === 'gameover' && session.restart() && session.phase === 'playing' &&
      session.remaining === LEVELS[3].seconds && session.tick === 0;
  });
  return results;
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  let changed;
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      changed = game.start();
      break;
    case 'restart': changed = game.restart(); break;
    case 'pause': changed = game.pause(); break;
    case 'resume': changed = game.resume(); break;
    case 'next_level': changed = game.nextLevel(); break;
    case 'drop': return game.drop(action?.x);
    case 'buy': changed = game.buy(action?.upgrade ?? action?.kind); break;
    case 'buy_value': changed = game.buy('value'); break;
    case 'buy_split': changed = game.buy('split'); break;
    case 'buy_auto': changed = game.buy('auto'); break;
    case 'stage_select':
      choose(game.index, game.mode);
      changed = true;
      break;
    default: return false;
  }
  if (changed) {
    if (type === 'start' || type === 'restart' || type === 'next_level') renderer.clear();
    updateHud();
  }
  return changed;
}

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.phase === 'title' ? 0 : game.aim, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, money: game.wallet,
      balls: game.balls.length, landed: game.landed, goal: game.level.goal,
      payoutLevel: game.upgrades.value, multiDropLevel: game.upgrades.split, autoDropLevel: game.upgrades.auto,
      timeRemaining: Math.ceil(game.remaining),
    };
  },
  sendAction: dispatch,
  runSelfTests,
};

function choose(index, mode) {
  game.choose(index, mode);
  demo.choose(index, mode);
  demo.start();
  demoWait = 0.35;
  renderer.clear();
}

function updateHud() {
  const { phase, index, mode, level, wallet, score } = game;
  const seconds = Math.ceil(game.remaining);
  const signature = [phase, index, mode, wallet, score, seconds, ...Object.values(game.upgrades)].join('/');
  if (signature === lastHud) return;
  lastHud = signature;

  const title = phase === 'title';
  const playing = phase === 'playing';
  const modal = !title && !playing;
  ui.intro.hidden = !title;
  ui.dashboard.hidden = title;
  ui['drop-bar'].hidden = !playing;
  ui.pause.hidden = !playing;
  ui.overlay.hidden = !modal;
  ui['machine-stage'].textContent = level.name;
  ui['machine-mode'].textContent = mode === 'rush' ? 'RUSH MODE' : 'RELAXED';
  ui['board-status'].textContent = title ? 'Live preview' : playing ? 'Tap the board to aim' : 'Marbles on hold';
  const stageNumber = String(index + 1).padStart(2, '0');
  ui['current-stage'].textContent = `STAGE ${stageNumber} / ${LEVELS.length}`;
  ui.stage.value = index;
  ui.mode.value = mode;
  ui.wallet.textContent = cash(wallet);
  ui['goal-amount'].textContent = `${cash(score)} / ${cash(level.goal)}`;
  ui.goal.max = level.goal;
  ui.goal.value = score;
  ui.timer.hidden = mode !== 'rush';
  ui.timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  ui.timer.classList.toggle('urgent', seconds <= 10);
  const benefits = {
    value: `${payoutMultiplier(game.upgrades.value)}× payout`,
    split: `${1 + game.upgrades.split} marbles per drop`,
    auto: `Every ${AUTO_INTERVALS[game.upgrades.auto]} seconds`,
  };
  upgrades.forEach(button => {
    const kind = button.dataset.buy;
    const price = game.price(kind);
    const rank = game.upgrades[kind];
    button.disabled = !playing || price === undefined || wallet < price;
    button.querySelector('b').textContent = price === undefined ? 'MAX' : cash(price);
    button.querySelector('small').textContent = rank ? benefits[kind] : button.dataset.description;
  });

  if (modal) {
    const finalStage = index === LEVELS.length - 1;
    const content = {
      paused: ['ON HOLD', 'Taking a break?', 'Your marbles will be right here.', 'RESUME', 'resume'],
      victory: [finalStage ? 'ARCADE COMPLETE' : 'STAGE CLEARED', finalStage ? 'Grand finish!' : 'Goal reached!',
        `You earned ${cash(score)} on this board.`, finalStage ? 'PLAY AGAIN' : 'NEXT STAGE', finalStage ? 'restart' : 'next_level'],
      gameover: ['RUSH COMPLETE', 'Time’s up!', `You earned ${cash(score)} of the ${cash(level.goal)} target.`, 'TRY AGAIN', 'restart'],
    }[phase];
    ui['overlay-label'].textContent = content[0];
    ui['overlay-title'].textContent = content[1];
    ui['overlay-detail'].textContent = content[2];
    ui['overlay-action'].textContent = content[3];
    ui['overlay-action'].dataset.action = content[4];
  }
  ui.dashboard.inert = modal;
  ui.sound.inert = modal;
  if (phase !== shownPhase) {
    if (modal) {
      beforeOverlay = document.activeElement;
      ui['overlay-action'].focus();
    } else if (shownPhase) {
      const target = title ? ui.play : beforeOverlay === ui.pause ? ui.pause : ui.drop;
      target.focus();
      beforeOverlay = null;
    }
    shownPhase = phase;
  }
}

function soundLabel() {
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
  ui['sound-label'].textContent = audio.enabled ? 'Sound on' : 'Sound off';
}

function listen(button, action) {
  button.addEventListener('click', () => { audio.unlock(); dispatch(action()); });
}

LEVELS.forEach((level, index) => ui.stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, index)));
upgrades.forEach(button => {
  button.dataset.description = button.querySelector('small').textContent;
  listen(button, () => ({ type: 'buy', upgrade: button.dataset.buy }));
});
for (const selector of [ui.stage, ui.mode]) {
  selector.addEventListener('change', () => { choose(Number(ui.stage.value), ui.mode.value); updateHud(); });
}
listen(ui.play, () => 'start');
listen(ui.pause, () => 'pause');
listen(ui.drop, () => 'drop');
listen(ui.back, () => 'stage_select');
listen(ui['overlay-action'], () => ui['overlay-action'].dataset.action);
ui.sound.addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  if (audio.enabled) audio.unlock();
  try { sdkStorage.setItem(STORAGE_SLOT, audio.enabled ? 'on' : 'off'); } catch {}
  soundLabel();
});

function boardX(event) {
  const bounds = ui.board.getBoundingClientRect();
  return (event.clientX - bounds.left) / bounds.width * FIELD.width;
}

ui.board.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse' && game.phase === 'playing') game.setAim(boardX(event));
});
ui.board.addEventListener('pointerdown', event => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  audio.unlock();
  dispatch({ type: 'drop', x: boardX(event) });
});
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    dispatch(game.phase === 'playing' ? 'pause' : 'resume');
  } else if (event.code === 'Tab' && !ui.overlay.hidden) {
    event.preventDefault();
    (document.activeElement === ui['overlay-action'] ? ui.back : ui['overlay-action']).focus();
  } else if (event.code === 'Space' && game.phase === 'playing' &&
      (!event.target.closest('button, select, input') || event.target === ui.drop)) {
    event.preventDefault();
    if (!event.repeat) { audio.unlock(); dispatch('drop'); }
  }
});

choose(0, 'relaxed');
updateHud();
soundLabel();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(ui.board);
let previous = performance.now();
function frame(now) {
  const dt = Math.min(Math.max(0, (now - previous) / 1000), 0.05);
  previous = now;
  if (game.phase === 'title') {
    if (!renderer.motion.matches) {
      demoWait -= dt;
      if (demo.phase !== 'playing') demo.restart();
      if (demoWait <= 0) {
        demo.drop(FIELD.width / 2 + Math.sin(renderer.time * 1.65) * 107);
        demoWait = 0.88;
      }
      demo.advance(dt);
      demo.drainEvents();
    }
    renderer.render(demo, dt, true);
  } else {
    game.advance(dt);
    for (const event of game.drainEvents()) {
      renderer.react(event);
      audio.play(event);
    }
    renderer.render(game, dt);
    updateHud();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('plinky');
