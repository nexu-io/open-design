import { bootstrapGameSdk } from './sdk.js';
(() => {
  'use strict';

  const { Game, Renderer, HordeAudio, stages, rules, clamp } = window.BulletStorm;
  const game = new Game();
  const audio = new HordeAudio();
  const byId = id => document.getElementById(id);
  const ui = Object.fromEntries([
    'arena', 'title', 'stage', 'stage-meta', 'campaign', 'endless', 'previous', 'next', 'play', 'sound',
    'hud', 'score', 'clock', 'wave', 'hp', 'level', 'xp', 'boss', 'boss-hp', 'pause', 'surge', 'charge',
    'overlay', 'dialog-tag', 'dialog-title', 'dialog-copy', 'choices', 'continue', 'retry', 'home',
  ].map(id => [id, byId(id)]));
  const dialog = ui.overlay.querySelector('.dialog');
  const pressed = new Set();
  const directions = {
    ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
    ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  };
  const phaseMap = { title: 'ready', victory: 'win', gameover: 'loss' };
  let stage = 0;
  let endless = false;
  let pointer = null;
  let shown = '';
  let renderer;

  function formatTime(seconds) {
    const t = Math.floor(Math.max(0, seconds));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  }

  function clearInput() {
    if (pointer && ui.arena.hasPointerCapture(pointer.id)) ui.arena.releasePointerCapture(pointer.id);
    pointer = null;
    pressed.clear();
    game.clearInput();
  }

  function refreshStage() {
    ui.stage.innerHTML = '';
    if (endless) {
      ui.stage.add(new Option('Endless Siege', 'endless'));
    } else {
      stages.forEach((item, index) => ui.stage.add(new Option(item.name, index)));
      ui.stage.value = stage;
    }
    ui.stage.disabled = endless;
    ui.previous.disabled = endless || stage === 0;
    ui.next.disabled = endless || stage === stages.length - 1;
    ui.campaign.setAttribute('aria-pressed', String(!endless));
    ui.endless.setAttribute('aria-pressed', String(endless));
    ui['stage-meta'].textContent = endless
      ? 'Survive an escalating horde'
      : `Stage ${String(stage + 1).padStart(2, '0')} / ${stages.length} · ${formatTime(stages[stage].seconds)} to commander`;
  }

  function setStage(index) {
    stage = clamp(Math.trunc(index), 0, stages.length - 1);
    refreshStage();
  }

  function start(index = stage, mode = endless) {
    audio.wake();
    endless = mode;
    setStage(index);
    clearInput();
    renderer?.clear();
    game.reset(mode ? 0 : stage, mode);
    shown = '';
    audio.cue('start');
    return true;
  }

  function goHome() {
    clearInput();
    renderer?.clear();
    game.phase = 'title';
    game.reason = null;
    shown = '';
    return true;
  }

  function setText(element, text) {
    if (element.textContent !== String(text)) element.textContent = text;
  }

  function meter(element, percent) {
    const next = `${Math.round(clamp(percent, 0, 100))}%`;
    if (element.style.width !== next) element.style.width = next;
  }

  function syncHud() {
    setText(ui.score, game.score.toLocaleString('en-US'));
    setText(ui.clock, formatTime(game.time));
    setText(ui.wave, `WAVE ${String(game.wave).padStart(2, '0')}`);
    setText(ui.level, `LV ${game.level}`);
    setText(ui.charge, `${Math.floor(game.charge)}%`);
    meter(ui.hp, 100 * game.player.hp / game.player.maxHp);
    meter(ui.xp, 100 * game.xp / game.need);
    ui.surge.disabled = game.charge < 100 || game.phase !== 'playing';
    const commander = game.enemies.find(enemy => enemy.type === 'boss');
    ui.boss.hidden = !commander;
    if (commander) {
      setText(ui.boss.firstElementChild, game.endless ? `SIEGE COMMANDER ${game.bossCount}` : game.stage.boss.toUpperCase());
      meter(ui['boss-hp'], 100 * commander.hp / commander.maxHp);
    }
  }

  function showOverlay() {
    const upgrade = game.reason === 'upgrade';
    const victory = game.phase === 'victory';
    const loss = game.phase === 'gameover';
    const canAdvance = victory && game.stageIndex + 1 < stages.length;
    ui['dialog-tag'].textContent = upgrade ? `LEVEL ${game.level}` : victory ? 'STAGE CLEARED' : loss ? 'RUN ENDED' : 'FIELD BREAK';
    ui['dialog-title'].textContent = upgrade ? 'Choose an upgrade' : victory ? game.stage.name : loss ? 'Overrun' : 'Paused';
    ui['dialog-copy'].textContent = upgrade ? 'Pick one upgrade for this run.' : victory || loss
      ? `${game.score.toLocaleString('en-US')} score · ${game.kills} defeated · ${formatTime(game.time)}`
      : 'Your run resumes where you left off.';
    ui.continue.hidden = upgrade;
    ui.continue.textContent = canAdvance ? 'Next stage' : victory || loss ? 'Play again' : 'Resume';
    ui.retry.hidden = upgrade || loss || (victory && !canAdvance);
    ui.home.hidden = upgrade;
    ui.choices.replaceChildren();
    for (const [index, item] of game.offer.entries()) {
      if (!upgrade) break;
      const button = document.createElement('button');
      const icon = document.createElement('i');
      const copy = document.createElement('span');
      const name = document.createElement('strong');
      const detail = document.createElement('small');
      const rank = document.createElement('b');
      const next = game.mods[item.id] + 1;
      button.className = 'choice';
      icon.textContent = item.icon;
      icon.setAttribute('aria-hidden', 'true');
      name.textContent = item.name;
      detail.textContent = next === item.max ? item.evolve : item.text;
      rank.textContent = next === item.max ? 'MAX' : `RANK ${next}`;
      copy.append(name, detail);
      button.append(icon, copy, rank);
      button.addEventListener('click', () => sendAction({ type: 'upgrade', index }));
      ui.choices.append(button);
    }
    dialog.focus({ preventScroll: true });
  }

  function sync() {
    const showing = game.phase + (game.reason || '');
    const title = game.phase === 'title';
    const modal = !title && game.phase !== 'playing';
    ui.title.hidden = !title;
    ui.hud.hidden = title;
    ui.hud.inert = modal;
    ui.overlay.hidden = !modal;
    if (!title) syncHud();
    if (showing === shown) return;
    const prior = shown;
    shown = showing;
    if (modal) {
      clearInput();
      showOverlay();
      if (game.phase === 'victory') audio.cue('win');
      if (game.phase === 'gameover') audio.cue('loss');
    } else if (prior) {
      (title ? ui.play : ui.arena).focus({ preventScroll: true });
    }
  }

  function state() {
    const phase = phaseMap[game.phase] || game.phase;
    const ready = phase === 'ready';
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: ready ? 0 : game.player.x, z: ready ? 0 : game.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  function stats() {
    return {
      score: game.score, level: game.level, tick: game.tick, stage: game.stageIndex + 1,
      wave: game.wave, kills: game.kills, hp: game.player.hp, xp: game.xp,
      combo: game.combo, elapsed: game.time, charge: game.charge,
    };
  }

  function action(command) {
    const data = typeof command === 'string' ? { type: command } : command || {};
    switch (data.type ?? data.action) {
      case 'start': {
        const index = Number.isFinite(data.stage) ? data.stage - 1 : stage;
        return game.phase === 'title' ? start(index, data.endless ?? endless) : false;
      }
      case 'restart': return start(game.phase === 'title' || endless ? stage : game.stageIndex, endless);
      case 'pause': return game.pause();
      case 'resume': return game.resume();
      case 'next_level': {
        const index = game.phase === 'title' ? stage : game.stageIndex;
        if (endless || index + 1 >= stages.length) return false;
        if (game.phase === 'title') {
          setStage(index + 1);
          return true;
        }
        return game.phase === 'victory' ? start(index + 1, false) : false;
      }
      case 'title': return goHome();
      case 'surge':
      case 'special': return game.surge();
      case 'upgrade':
      case 'select_upgrade': return game.choose(data.id ?? data.index);
      case 'move':
      case 'drag': {
        if (game.phase !== 'playing') return false;
        if (Number.isFinite(data.dx) && Number.isFinite(data.dy ?? data.dz)) {
          game.setInput(data.dx, data.dy ?? data.dz);
        } else if (Number.isFinite(data.x) && Number.isFinite(data.z ?? data.y)) {
          game.setTarget(data.x, data.z ?? data.y);
        } else return false;
        return true;
      }
      case 'stop':
      case 'release':
        clearInput();
        return true;
      default: return false;
    }
  }

  function sendAction(command) {
    const accepted = action(command);
    if (accepted) sync();
    return accepted;
  }

  function selfTests() {
    const results = {};
    const check = (name, detail, test) => {
      try {
        results[name] = { pass: Boolean(test(new Game(() => .41))), detail };
      } catch (error) {
        results[name] = { pass: false, detail: error.message };
      }
    };
    check('live_contract', 'Player, phase and numeric stats are present, and reading stats leaves tick untouched.', () => {
      const value = state();
      const before = stats();
      return value.selfId === 'player-1' && value.players[value.selfId].connected &&
        ['ready', 'playing', 'paused', 'win', 'loss'].includes(value.phase) &&
        Object.values(before).every(Number.isFinite) && stats().tick === before.tick;
    });
    check('stage_selection', 'Ten stages have unique names and progressively later commander arrivals.', trial => {
      trial.reset(9);
      return stages.length === 10 && new Set(stages.map(item => item.name)).size === 10 &&
        stages.every((item, i) => !i || item.seconds > stages[i - 1].seconds) && trial.stage === stages[9];
    });
    check('movement_and_clock', 'Movement respects the arena bounds and paused simulation freezes its tick.', trial => {
      trial.reset();
      trial.spawnClock = Infinity;
      trial.enemies.length = 0;
      trial.setTarget(999, 80);
      for (let i = 0; i < 150; i++) trial.update(.016);
      const { x, y } = trial.player;
      trial.pause();
      const tick = trial.tick;
      trial.update(.016);
      return x === rules.width - 17 && y === 80 && tick === 150 && trial.tick === tick && trial.resume();
    });
    check('auto_fire', 'Automatic fire defeats a target and produces score and an experience gem.', trial => {
      trial.reset();
      trial.spawnClock = Infinity;
      trial.enemies.length = 0;
      trial.spawn('crawler', trial.player.x, trial.player.y - 140);
      for (let i = 0; i < 70; i++) trial.update(.016);
      return trial.kills === 1 && trial.score > 0 && trial.gems.length === 1;
    });
    check('experience_and_upgrade', 'Collecting a gem opens a weapon choice and selecting it resumes combat.', trial => {
      trial.reset();
      trial.gems.push({ x: trial.player.x, y: trial.player.y, value: trial.need });
      trial.update(.016);
      return trial.reason === 'upgrade' && !trial.resume() && trial.choose('blade') && trial.phase === 'playing' && trial.bladePoints().length === 1;
    });
    check('surge_and_loss', 'A charged Surge clears hostile shots, and fatal damage ends the run.', trial => {
      trial.reset();
      trial.hazards.push({ x: 0, y: 0 });
      trial.charge = 100;
      const cleared = trial.surge() && !trial.hazards.length && trial.charge === 0;
      trial.player.invincible = 0;
      trial.takeDamage(999);
      return cleared && trial.phase === 'gameover';
    });
    check('commander_and_endless', 'A stage commander can be defeated to win while Endless continues.', trial => {
      trial.reset();
      trial.time = trial.nextBoss;
      trial.update(.016);
      const boss = trial.enemies.find(enemy => enemy.type === 'boss');
      if (!boss) return false;
      trial.hurt(boss, boss.hp);
      const won = trial.phase === 'victory';
      trial.reset(0, true);
      const endlessBoss = trial.spawn('boss', 10, 10);
      trial.hurt(endlessBoss, endlessBoss.hp);
      return won && trial.phase === 'playing';
    });
    return results;
  }

  window.__omGame = { getState: state, getStats: stats, sendAction, runSelfTests: selfTests };
  renderer = new Renderer(ui.arena);
  ui.arena.tabIndex = -1;

  const point = event => {
    const rect = ui.arena.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * rules.width / rect.width, y: (event.clientY - rect.top) * rules.height / rect.height };
  };

  function keyboardMotion() {
    let x = 0;
    let y = 0;
    for (const key of pressed) {
      x += directions[key][0];
      y += directions[key][1];
    }
    if (!pointer) game.setInput(x, y);
  }

  ui.arena.addEventListener('pointerdown', event => {
    if (pointer || game.phase !== 'playing' || event.button !== 0) return;
    audio.wake();
    ui.arena.setPointerCapture(event.pointerId);
    pointer = { ...point(event), id: event.pointerId, dx: 0, dy: 0 };
    game.clearInput();
  });
  ui.arena.addEventListener('pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    const next = point(event);
    const dx = next.x - pointer.x;
    const dy = next.y - pointer.y;
    const length = Math.max(32, Math.hypot(dx, dy));
    pointer.dx = dx / length;
    pointer.dy = dy / length;
    game.setInput(pointer.dx, pointer.dy);
  });
  function endPointer(event) {
    if (pointer?.id !== event.pointerId) return;
    pointer = null;
    keyboardMotion();
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) ui.arena.addEventListener(name, endPointer);

  window.addEventListener('keydown', event => {
    if (event.code === 'Tab' && !ui.overlay.hidden) {
      const buttons = Array.from(dialog.querySelectorAll('button:not([hidden])'));
      const first = buttons[0];
      const last = buttons.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
      return;
    }
    if (game.reason === 'upgrade' && /^Digit[1-3]$/.test(event.code)) sendAction({ type: 'upgrade', index: Number(event.code.at(-1)) - 1 });
    if (event.code === 'Escape' && !event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    if (game.phase !== 'playing') return;
    if (directions[event.code]) {
      event.preventDefault();
      pressed.add(event.code);
      keyboardMotion();
    } else if (event.code === 'Space' && !event.repeat && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      sendAction('surge');
    }
  });
  window.addEventListener('keyup', event => {
    if (pressed.delete(event.code)) keyboardMotion();
  });
  window.addEventListener('blur', () => clearInput());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInput();
      sendAction('pause');
    }
  });

  ui.stage.addEventListener('change', () => setStage(Number(ui.stage.value)));
  ui.previous.addEventListener('click', () => setStage(stage - 1));
  ui.next.addEventListener('click', () => setStage(stage + 1));
  ui.campaign.addEventListener('click', () => { endless = false; refreshStage(); });
  ui.endless.addEventListener('click', () => { endless = true; refreshStage(); });
  ui.play.addEventListener('click', () => sendAction('start'));
  ui.pause.addEventListener('click', () => sendAction('pause'));
  ui.surge.addEventListener('click', () => sendAction('surge'));
  ui.retry.addEventListener('click', () => sendAction('restart'));
  ui.home.addEventListener('click', () => sendAction('title'));
  ui.continue.addEventListener('click', () => sendAction(
    game.phase === 'paused' ? 'resume' : game.phase === 'victory' && game.stageIndex + 1 < stages.length ? 'next_level' : 'restart',
  ));
  ui.sound.addEventListener('click', () => {
    const enabled = audio.toggle();
    ui.sound.setAttribute('aria-pressed', String(enabled));
    ui.sound.textContent = enabled ? 'Sound on' : 'Sound off';
  });

  refreshStage();
  sync();
  let previous = null;
  function frame(now) {
    const dt = previous === null ? 0 : clamp((now - previous) / 1000, 0, rules.maxStep);
    previous = now;
    game.update(dt);
    const events = game.takeEvents();
    renderer.ingest(events);
    for (const event of events) audio.cue(event.type, event.count);
    renderer.draw(game, dt, endless ? '#7ef3cf' : stages[stage].tint, pointer);
    sync();
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
bootstrapGameSdk('bullet-storm-horde');
