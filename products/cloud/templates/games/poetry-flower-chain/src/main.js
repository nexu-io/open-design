import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { PoetryGame } from './game.js';
import { InkRenderer } from './renderer.js';
import { SilkAudio } from './audio.js';

const game = new PoetryGame();

function runSelfTests() {
  const fresh = () => new PoetryGame(() => .42);
  const tap = (g, char) => g.act({ type: 'tap', index: g.tiles.findIndex(tile => tile.char === char && !tile.used) });
  const checks = {
    'Stage catalog': ['Ten tagged verses fit the character tray', () => STAGES.length === 10 && STAGES.every(stage =>
      stage.line.includes(stage.keyword) && [...stage.line, ...stage.decoys].length <= RULES.columns ** 2)],
    'Bridge phases': ['Ready, play, pause and resume expose the expected phase', () => {
      const g = fresh();
      if (g.getState().phase !== 'ready' || !g.act('start')) return false;
      g.act('pause');
      if (g.getState().phase !== 'paused' || tap(g, g.line[0])) return false;
      g.act('resume');
      return g.getState().phase === 'playing';
    }],
    'Live tick': ['Stats reads stay pure and the timer freezes on pause', () => {
      const g = fresh();
      g.act('start');
      g.step(.02);
      g.getStats();
      g.act('pause');
      const time = g.time;
      g.step(.03);
      return g.getStats().tick === 1 && g.time === time;
    }],
    'Mistake and hint': ['Mistakes drain time and hints reveal one character', () => {
      const g = fresh();
      g.act('start');
      tap(g, g.line[0]);
      const time = g.time;
      const wrong = tap(g, [...g.stage.decoys][0]);
      const hint = g.act('hint');
      return wrong?.kind === 'wrong' && g.time === time - RULES.wrongSeconds && g.combo === 0
        && hint?.kind === 'hint' && g.hints === g.stage.hints - 1 && g.hintTime > 0 && !g.act('hint');
    }],
    'Full progression': ['Every verse is solvable, including repeated characters', () => {
      const g = fresh();
      g.act('start');
      for (let i = 0; i < STAGES.length; i++) {
        const before = g.score;
        for (const char of g.line) if (!tap(g, char)) return false;
        if (g.getState().result !== 'win' || g.score <= before) return false;
        if (Boolean(g.act('next_level')) !== (i < STAGES.length - 1)) return false;
      }
      return true;
    }],
    'Timeout and retry': ['A timed-out puzzle can be restarted cleanly', () => {
      const g = fresh();
      g.act('start');
      g.step(g.stage.time);
      if (g.getState().result !== 'loss') return false;
      g.act('restart');
      return g.getState().phase === 'playing' && g.time === g.stage.time && !g.filled && !g.score;
    }],
  };
  return Object.fromEntries(Object.entries(checks).map(([name, [detail, check]]) => {
    try { return [name, { pass: Boolean(check()), detail }]; }
    catch (error) { return [name, { pass: false, detail: error.message }]; }
  }));
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(node => [node.id, node]));
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const renderer = new InkRenderer(ui.canvas, ui.ink, motion.matches);
motion.addEventListener('change', event => { renderer.reducedMotion = event.matches; });
const audio = new SilkAudio();
const sound = document.querySelector('.sound');
ui.penalty.textContent = `错字 −${RULES.wrongSeconds} 秒`;

for (const [i, stage] of STAGES.entries()) {
  ui.stage.add(new Option(`${String(i + 1).padStart(2, '0')}　${stage.keyword} · ${RULES.tierNames[stage.tier]}`, i + 1));
}

function layout() {
  const surface = ui.game.getBoundingClientRect();
  renderer.resize(surface.width, surface.height);
  if (ui['play-screen'].hidden) return;
  const rect = ui.board.getBoundingClientRect();
  const board = { x: rect.left - surface.left, y: rect.top - surface.top, width: rect.width, height: rect.height };
  for (const [i, tile] of renderer.layout(board, game.tiles.length).entries()) {
    const button = ui.board.children[i];
    button.style.left = `${tile.x}px`;
    button.style.top = `${tile.y}px`;
    button.style.width = `${tile.w}px`;
    button.style.height = `${tile.h}px`;
  }
}

function buildStage() {
  const { stage, level } = game;
  ui.stage.value = level + 1;
  ui.level.textContent = String(level + 1).padStart(2, '0');
  ui.keyword.textContent = stage.keyword;
  ui.attribution.textContent = `${stage.era} · ${stage.author}《${stage.poem}》`;
  ui.clue.textContent = stage.clue;
  ui['verse-pair'].classList.toggle('first', Boolean(stage.first));
  ui.slots.replaceChildren(...game.line.map(() => document.createElement('span')));
  ui.board.replaceChildren(...game.tiles.map((tile, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.index = index;
    button.setAttribute('aria-label', tile.char);
    return button;
  }));
  ui.timer.setAttribute('aria-valuemax', stage.time);
  ui.announcement.textContent = '';
}

function updateClock() {
  const seconds = Math.ceil(game.time);
  ui['time-fill'].style.transform = `scaleX(${game.time / game.stage.time})`;
  if (ui.timer.getAttribute('aria-valuenow') === String(seconds)) return;
  ui.timer.setAttribute('aria-valuenow', seconds);
  ui.seconds.textContent = `${seconds} 秒`;
  ui.timer.classList.toggle('low', seconds <= 8);
}

function updateProgress() {
  ui.score.textContent = game.score.toLocaleString('zh-CN');
  ui.combo.textContent = game.combo;
  ui.progress.textContent = `${game.filled} / ${game.line.length}`;
  ui.hint.textContent = `提示 · ${game.hints}`;
  ui.hint.disabled = !game.hints || game.hintTime > 0;
  for (const [i, slot] of [...ui.slots.children].entries()) {
    const hinted = i === game.filled && game.hintTime > 0;
    slot.textContent = i < game.filled || hinted ? game.line[i] : '';
    slot.classList.toggle('current', i === game.filled);
    slot.classList.toggle('hinted', hinted);
  }
  for (const [i, tile] of game.tiles.entries()) ui.board.children[i].disabled = tile.used;
}

function updateScreen() {
  const title = game.phase === 'title';
  const overlay = !title && game.phase !== 'playing';
  ui['title-screen'].hidden = !title;
  ui['play-screen'].hidden = title;
  ui['play-screen'].inert = overlay;
  ui.overlay.hidden = !overlay;
  if (!overlay) return;
  const last = game.level === STAGES.length - 1;
  const [seal, heading, detail, action, button] = {
    paused: ['歇', '小憩片刻', '倒计时已暂停。', 'resume', '继续拼诗'],
    victory: ['成', last ? '终令已成' : '飞花令成', `${game.stage.line} · 得分 ${game.score.toLocaleString('zh-CN')}`,
      last ? 'menu' : 'next_level', last ? '再选一令' : '下一令'],
    gameover: ['惜', '时辰已尽', `本令诗句是「${game.stage.line}」。`, 'restart', '再试一次'],
  }[game.phase];
  ui['outcome-seal'].textContent = seal;
  ui.outcome.textContent = heading;
  ui['outcome-detail'].textContent = detail;
  ui.continue.textContent = button;
  ui.continue.dataset.action = action;
  ui.overlay.querySelector('.secondary').hidden = action === 'menu';
  ui.continue.focus({ preventScroll: true });
}

function sendAction(input) {
  const type = typeof input === 'string' ? input : input?.type ?? input?.action;
  if (type === 'sound') {
    audio.toggle();
    sound.textContent = audio.muted ? '音效 · 关' : '音效 · 开';
    sound.setAttribute('aria-pressed', String(audio.muted));
    return true;
  }
  const previousPhase = game.phase;
  const event = game.act(input);
  if (!event) return false;
  if (event.kind === 'load') buildStage();
  if (game.phase !== previousPhase || event.kind === 'load') updateScreen();
  if (event.kind === 'load') {
    layout();
    if (type === 'menu') ui.start.focus({ preventScroll: true });
    else if (game.phase === 'playing') ui.board.firstElementChild.focus({ preventScroll: true });
  } else if (event.kind === 'resume') {
    ui['play-screen'].querySelector('.pause').focus({ preventScroll: true });
  }
  renderer.event(event, game);
  audio.play(event.kind === 'load' && game.phase === 'playing' ? 'open' : event.kind, game.combo);
  if (event.kind === 'wrong') ui.announcement.textContent = `「${game.tiles[event.index].char}」不匹配，扣除 ${RULES.wrongSeconds} 秒。`;
  if (event.kind === 'hint') ui.announcement.textContent = `下一个字是「${game.line[game.filled]}」。`;
  updateProgress();
  updateClock();
  return true;
}

ui.stage.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(ui.stage.value) }));

ui.game.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  if (button.dataset.action === 'sound') {
    sendAction('sound');
    return;
  }
  audio.unlock();
  if (button.dataset.index !== undefined) {
    const index = Number(button.dataset.index);
    sendAction({ type: 'tap', index });
    if (event.detail === 0 && game.phase === 'playing' && button.disabled) {
      const buttons = [...ui.board.children];
      const next = buttons.slice(index + 1).find(tile => !tile.disabled) ?? buttons.find(tile => !tile.disabled);
      next?.focus({ preventScroll: true });
    }
  } else {
    sendAction(button.dataset.action);
  }
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});

let lastFrame = null;
function frame(now) {
  const dt = lastFrame === null ? 0 : Math.min(Math.max(0, (now - lastFrame) / 1000), RULES.maxFrame);
  lastFrame = now;
  if (game.phase === 'playing') {
    const showingHint = game.hintTime > 0;
    if (game.step(dt)) {
      audio.play('timeout');
      updateScreen();
    }
    if (showingHint && !game.hintTime) updateProgress();
    updateClock();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

buildStage();
layout();
new ResizeObserver(layout).observe(ui.game);
requestAnimationFrame(frame);
bootstrapGameSdk('poetry-flower-chain');
