import { bootstrapGameSdk } from './sdk.js';
import { FIELD, STAGES, createBricks } from './config.js';
import { Game, sweepCircleAabb } from './game.js';
import { Renderer } from './renderer.js';
import { GameAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const ui = Object.fromEntries([
  'game', 'hud', 'score', 'level', 'lives', 'combo', 'mute', 'pause', 'restart',
  'overlay', 'overlay-tag', 'overlay-title', 'overlay-copy', 'overlay-controls',
  'primary', 'stage-selector', 'stage-preview', 'stage-options', 'stage-menu', 'stage-name', 'bottom-hint', 'announcement',
].map((id) => [id, byId(id)]));

const game = new Game();
const renderer = new Renderer(ui.game);
const audio = new GameAudio();
const held = new Set();
let pointer = null;
let previousState = '';
let previousLevel = -1;
let previousTime = null;
let accumulator = 0;

const overlays = {
  title: { tag: '12 STAGES · 5 POWER-UPS', title: 'ARKANOID', accent: 'BLOCKS', copy: '', button: 'PLAY', action: 'start' },
  paused: { tag: 'Game paused', title: 'TAKE A', accent: 'BREATHER', copy: 'Pick up where you left off.', button: 'RESUME', action: 'resume' },
  victory: { tag: 'Stage cleared', title: 'STAGE', accent: 'CLEAR', button: 'NEXT LEVEL', action: 'next_level' },
  complete: { tag: 'Final stage cleared', title: 'BOARD', accent: 'CLEARED', button: 'PLAY AGAIN', action: 'restart' },
  gameover: { tag: 'Out of lives', title: 'GAME', accent: 'OVER', button: 'RETRY STAGE', action: 'retry_stage' },
};

const stageButtons = STAGES.map(({ name }, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'stage-pill';
  button.textContent = String(index + 1).padStart(2, '0');
  button.setAttribute('aria-label', `Stage ${index + 1}: ${name}`);
  button.addEventListener('click', () => sendAction({ type: 'select_stage', stage: index + 1 }));
  ui['stage-options'].append(button);
  return button;
});

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function overlayForState() {
  if (game.state === 'victory' && game.stageIndex === STAGES.length - 1) return overlays.complete;
  return overlays[game.state];
}

function syncUI() {
  const stats = game.getStats();
  if (previousState !== game.state || previousLevel !== stats.level) {
    const overlay = overlayForState();
    ui.hud.hidden = game.state === 'title';
    ui.pause.hidden = game.state !== 'playing' && game.state !== 'paused';
    ui.pause.setAttribute('aria-label', game.state === 'paused' ? 'Resume game' : 'Pause game');
    const pauseGlyph = ui.pause.querySelector('path');
    pauseGlyph.setAttribute('d', game.state === 'paused' ? 'm9 6 9 6-9 6z' : 'M9 6v12m6-12v12');
    ui.restart.hidden = game.state === 'title';
    ui.overlay.hidden = !overlay;
    ui.overlay.classList.toggle('title-screen', game.state === 'title');
    ui['overlay-controls'].hidden = game.state !== 'title';
    ui['stage-selector'].hidden = game.state !== 'title';
    ui['stage-menu'].hidden = !overlay || game.state === 'title';
    if (game.state === 'title') {
      setText(ui['stage-preview'], `${String(stats.level).padStart(2, '0')} / ${game.level.name.toUpperCase()}`);
      stageButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === game.stageIndex)));
    }
    if (overlay) {
      const accent = document.createElement('em');
      accent.textContent = overlay.accent;
      ui['overlay-title'].replaceChildren(overlay.title, document.createElement('br'), accent);
      setText(ui['overlay-tag'], overlay.tag);
      const arrow = document.createElement('span');
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '→';
      ui.primary.replaceChildren(overlay.button, arrow);
      const summary = game.state === 'victory' && overlay !== overlays.complete
        ? `Up next · ${STAGES[stats.level].name}`
        : `Final score · ${stats.score.toLocaleString('en-US')}`;
      setText(ui['overlay-copy'], overlay.copy ?? summary);
      ui['overlay-copy'].hidden = game.state === 'title';
      if (previousState && game.state !== 'title') setText(ui.announcement, `${overlay.title} ${overlay.accent}. ${overlay.copy ?? summary}`);
    } else {
      setText(ui.announcement, `Stage ${stats.level}. ${game.level.name}.`);
      if (document.activeElement === ui.primary) ui.primary.blur();
    }
    previousState = game.state;
    previousLevel = stats.level;
  }

  setText(ui.score, String(stats.score).padStart(6, '0'));
  setText(ui.level, `${String(stats.level).padStart(2, '0')} / ${String(STAGES.length).padStart(2, '0')}`);
  setText(ui.lives, String(stats.lives));
  setText(ui.combo, stats.combo ? `${stats.combo}×` : '—');
  setText(ui['stage-name'], game.state === 'title' ? 'BRICK BREAKER' : game.level.name);
  setText(ui['bottom-hint'], game.state === 'playing' && !stats.launched ? 'TAP / SPACE TO LAUNCH' : 'DRAG / ARROWS');
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (type === 'select_stage') {
    if (!game.selectStage(action?.stage)) return false;
    renderer.reset();
    syncUI();
    return true;
  }
  if (type === 'move' && game.state === 'playing' && Number.isFinite(action?.x)) {
    held.clear();
    game.direction = 0;
    game.moveTo(action.x);
    return true;
  }
  if (type === 'toggle_mute' || type === 'mute') {
    const muted = audio.toggleMute();
    ui.mute.setAttribute('aria-pressed', String(muted));
    ui.mute.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
    return true;
  }
  const aliases = { tap: 'primary', space: 'primary', move_left: 'left', move_right: 'right' };
  const command = Object.hasOwn(aliases, type) ? aliases[type] : type;
  const handled = game.action(command);
  if (!handled) return false;
  if (['start', 'restart', 'retry_stage', 'next_level', 'title'].includes(command)) {
    renderer.reset();
    accumulator = 0;
  }
  if (['start', 'restart', 'retry_stage', 'next_level', 'title', 'pause', 'resume'].includes(command)) {
    held.clear();
    pointer = null;
    game.direction = 0;
  }
  syncUI();
  return true;
}

function runSelfTests() {
  const tests = {};
  function check(name, evaluate) {
    try {
      const [pass, detail] = evaluate();
      tests[name] = { pass: Boolean(pass), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: String(error) };
    }
  }
  check('canvasMounted', () => [
    ui.game.isConnected && Boolean(renderer.ctx) && ui.game.width > 0 && ui.game.height > 0,
    'The live playfield has a mounted Canvas 2D context.',
  ]);
  check('levelLayoutsInitialized', () => [
    STAGES.length === 12 && new Set(STAGES.map((stage) => stage.rows.join())).size === 12 &&
      STAGES.every((stage, index) => stage.rows.every((row) => /^[1-7ATX.]{9}$/.test(row)) &&
        createBricks(index).some((brick) => Number.isFinite(brick.hp)) &&
        createBricks(index).every((brick) => brick.x > FIELD.side &&
          brick.x + brick.w < FIELD.width - FIELD.side && brick.y > FIELD.ceiling &&
          brick.y + brick.h < FIELD.paddleY)),
    'Twelve distinct stages contain bounded, destructible brick formations.',
  ]);
  const sandbox = new Game();
  check('startTransitionsToPlaying', () => [
    sandbox.state === 'title' && sandbox.action('start') && sandbox.state === 'playing' &&
      sandbox.lives === FIELD.startingLives,
    'Start opens stage one with a docked ball and full lives.',
  ]);
  check('launchMovementAndSweptCollision', () => {
    const initial = sandbox.getStats();
    sandbox.action('left');
    sandbox.action('launch');
    sandbox.step(FIELD.tick);
    const current = sandbox.getStats();
    const box = { x: 40, y: 40, w: 20, h: 20 };
    const impact = sweepCircleAabb(0, 50, 1000, 0, 6, box, 0.1);
    const corner = sweepCircleAabb(30, 30, 100, 100, 6, box, 0.2);
    const miss = sweepCircleAabb(0, 33, 1000, 0, 6, box, 0.1);
    return [
      current.launched === 1 && current.paddleX < initial.paddleX && sandbox.balls[0].vy < 0 &&
        Math.abs((impact?.t ?? 0) - 0.034) < 0.0001 && corner?.nx < 0 && corner?.ny < 0 && miss === null,
      'Input moves the paddle and launches the ball. Face, rounded corner, and near-miss sweeps agree.',
    ];
  });
  check('restartResetsCleanly', () => {
    sandbox.hitBrick(sandbox.bricks[0]);
    sandbox.lives -= 1;
    const paused = sandbox.action('pause') && sandbox.state === 'paused';
    sandbox.action('restart');
    const stats = sandbox.getStats();
    return [
      paused && sandbox.state === 'playing' && stats.level === 1 && stats.score === 0 &&
        stats.combo === 0 && stats.lives === FIELD.startingLives && stats.launched === 0 &&
        stats.bricksRemaining === createBricks(0).length,
      'Restart restores the stage, score, lives, and ball without changing the live game.',
    ];
  });
  check('stagePickerAndFinalStage', () => {
    const level = new Game();
    const picked = level.selectStage(11) && !level.selectStage(13) && level.action('start') && level.stageIndex === 10;
    level.state = 'victory';
    const final = level.action('next_level') && level.stageIndex === 11;
    level.state = 'victory';
    return [picked && final && !level.action('next_level'), 'A selected stage starts cleanly and progression ends at stage twelve.'];
  });
  check('pointerAndAimMatch', () => {
    const level = new Game();
    level.action('start');
    level.trackPointer(240);
    const aimed = level.serveAngle;
    const docked = level.paddle.x === 240 && level.balls[0].x === 240;
    level.launch();
    const { vx, vy } = level.balls[0];
    return [docked && Math.abs(Math.atan2(vx, -vy) - aimed) < 1e-7, 'Pointer input tracks immediately and the aim guide matches launch.'];
  });
  check('armorBlastAndHitstop', () => {
    const level = new Game();
    level.selectStage(2);
    level.action('start');
    const armor = level.bricks.find((brick) => brick.kind === 'armor');
    const tnt = level.bricks.find((brick) => brick.kind === 'tnt');
    level.hitBrick(armor);
    const cracked = armor.alive && armor.hp === 1;
    level.hitBrick(armor);
    const stopped = level.hitstop === .020;
    level.hitBrick(tnt);
    const chain = level.drainEvents().filter((event) => event.type === 'blast').length;
    level.launch();
    const y = level.balls[0].y;
    level.step(FIELD.tick);
    return [cracked && stopped && !armor.alive && chain > 1 && level.balls[0].y === y,
      'Armor takes two hits, neighboring TNT chains, and impact briefly freezes ball travel.'];
  });
  check('allFivePowerUps', () => {
    const level = new Game();
    level.action('start');
    level.launch();
    level.collect('multi', 200, 400);
    for (const power of ['wide', 'laser', 'fire', 'slow']) level.collect(power, 200, 400);
    level.step(FIELD.tick);
    return [level.balls.length === 3 && level.paddle.width === FIELD.wideWidth &&
      level.shots.length === 2 && level.timers.fire > 0 && level.timers.slow > 0,
    'Five pickups activate their distinct ball, paddle, shot or timing behavior.'];
  });
  return tests;
}

window.__omGame = Object.freeze({
  getState: () => game.state,
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
});

function horizontalPosition(event) {
  const rect = ui.game.getBoundingClientRect();
  return (event.clientX - rect.left) * FIELD.width / rect.width;
}

function trackPointer(event) {
  held.clear();
  game.direction = 0;
  game.trackPointer(horizontalPosition(event));
}

ui.game.addEventListener('pointerdown', (event) => {
  if (game.state !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, dragged: false };
  ui.game.setPointerCapture(event.pointerId);
  trackPointer(event);
});
ui.game.addEventListener('pointermove', (event) => {
  if (game.state !== 'playing' || (pointer && pointer.id !== event.pointerId)) return;
  if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 9) pointer.dragged = true;
  if (pointer || event.pointerType === 'mouse') trackPointer(event);
});
ui.game.addEventListener('pointerup', (event) => {
  if (!pointer || pointer.id !== event.pointerId) return;
  if (!pointer.dragged) sendAction('launch');
  pointer = null;
});
for (const type of ['pointercancel', 'lostpointercapture']) {
  ui.game.addEventListener(type, (event) => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

ui.primary.addEventListener('click', () => {
  audio.unlock();
  if (sendAction(overlayForState()?.action)) ui.game.focus({ preventScroll: true });
});
ui['stage-menu'].addEventListener('click', () => {
  if (sendAction('title')) stageButtons[game.stageIndex].focus({ preventScroll: true });
});
ui.restart.addEventListener('click', () => {
  audio.unlock();
  if (sendAction('restart')) ui.game.focus({ preventScroll: true });
});
ui.pause.addEventListener('click', () => {
  const resuming = game.state === 'paused';
  if (sendAction(resuming ? 'resume' : 'pause')) {
    (resuming ? ui.game : ui.primary).focus({ preventScroll: true });
  }
});
ui.mute.addEventListener('click', (event) => {
  audio.unlock();
  sendAction('toggle_mute');
  if (event.detail > 0 && game.state === 'playing') ui.game.focus({ preventScroll: true });
});

function updateDirection() {
  game.direction = Number(held.has('ArrowRight')) - Number(held.has('ArrowLeft'));
}
window.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (['ArrowLeft', 'ArrowRight'].includes(event.key) && game.state === 'playing') {
    event.preventDefault();
    audio.unlock();
    held.add(event.key);
    updateDirection();
    return;
  }
  if (event.repeat) return;
  if (event.code === 'Space' && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    audio.unlock();
    sendAction(overlayForState()?.action ?? 'launch');
  }
  if (event.key === 'Escape' || event.key.toLowerCase() === 'p') {
    sendAction(game.state === 'paused' ? 'resume' : 'pause');
  }
});
window.addEventListener('keyup', (event) => {
  if (!held.delete(event.key)) return;
  updateDirection();
  if (!game.direction) game.moveTo(game.paddle.x);
});
window.addEventListener('blur', () => {
  held.clear();
  game.direction = 0;
  game.moveTo(game.paddle.x);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  previousTime = null;
  accumulator = 0;
});
new ResizeObserver(() => renderer.resize()).observe(ui.game);

function frame(now) {
  const dt = previousTime === null ? 0 : Math.min(FIELD.maxFrame, (now - previousTime) / 1000);
  previousTime = now;
  if (game.state === 'playing') {
    accumulator += dt;
    while (accumulator >= FIELD.tick && game.state === 'playing') {
      game.step(FIELD.tick);
      accumulator -= FIELD.tick;
    }
  } else {
    accumulator = 0;
  }
  const events = game.drainEvents();
  audio.play(events);
  audio.update(game.state === 'playing' && !document.hidden, game.stageIndex, game.combo);
  renderer.draw(game, dt, events);
  syncUI();
  requestAnimationFrame(frame);
}

syncUI();
renderer.draw(game, 0, []);
requestAnimationFrame(frame);
bootstrapGameSdk('arkanoid-blocks');
