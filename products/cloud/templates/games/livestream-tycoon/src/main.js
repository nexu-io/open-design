import { bootstrapGameSdk } from './sdk.js';
import { CHAT, HOSTS, money, RULES, short, STAGES, UPGRADES } from './config.js';
import { StudioGame, runSelfTests } from './game.js';
import { StudioRenderer } from './renderer.js';
import { BroadcastAudio } from './audio.js';

const game = new StudioGame();
const externalPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const aliases = { tap: 'stream', collect_gifts: 'collect', upgrade_mic: 'mic', upgrade_lights: 'lights', recruit_host: 'host', unlock_topic: 'topic' };
const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'world', 'broadcast', 'live-label', 'audience', 'host-name', 'host-role', 'chat', 'chat-user', 'chat-text',
  'dashboard', 'stage-number', 'stage-name', 'clock', 'goal-count', 'goal-bar', 'tap-value', 'gift-value',
  'wallet', 'shop', 'pause', 'status', 'sound', 'title-panel', 'stage-select', 'play', 'stream', 'collect',
  'result-panel', 'result-kicker', 'result-title', 'result-detail', 'result-primary', 'retry', 'stages'
].map(id => [id, byId(id)]));

window.__omGame = {
  getState() {
    const phase = externalPhase[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, viewers: game.viewers,
      cash: game.wallet, uncollected: game.gifts, combo: game.combo, timeLeft: game.time,
      taps: game.taps, mic: game.levels.mic, lights: game.levels.lights, hosts: game.levels.host, topics: game.levels.topic
    };
  },
  sendAction(action) {
    const input = typeof action === 'string' ? action : action?.type ?? action?.action;
    if (typeof input !== 'string') return false;
    const type = Object.hasOwn(aliases, input) ? aliases[input] : input;
    if (UPGRADES.some(upgrade => upgrade.id === type)) return dispatch('upgrade', type);
    return dispatch(type, action?.value ?? action?.id);
  },
  runSelfTests
};

const renderer = new StudioRenderer(ui.world, ui.broadcast);
const audio = new BroadcastAudio();
const shop = UPGRADES.map(upgrade => {
  const button = document.createElement('button');
  button.className = 'upgrade';
  button.type = 'button';
  button.innerHTML = '<i class="shop-icon" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="' +
    upgrade.icon + '"/></svg></i><span><strong></strong><small></small></span><b></b>';
  const label = button.querySelector('strong');
  const description = button.querySelector('small');
  const price = button.querySelector('b');
  label.textContent = upgrade.label;
  button.addEventListener('click', () => dispatch('upgrade', upgrade.id));
  ui.shop.append(button);
  return { ...upgrade, button, description, price };
});
STAGES.forEach((stage, index) => {
  ui['stage-select'].add(new Option(String(index + 1).padStart(2, '0') + '  ·  ' + stage.name, index));
});

let previousPhase;
let notice = '';
let noticeUntil = 0;
let lastHud = -Infinity;
let lastFrame;
const hasNext = () => game.index + 1 < STAGES.length;

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function dispatch(type, value) {
  const before = game.phase;
  const event = game.act(type, value);
  if (!event) return false;
  if (event.type === 'phase') {
    if (type !== 'pause' && type !== 'resume') {
      renderer.reset();
      notice = '';
      if (game.phase === 'playing') audio.play('start');
    }
  } else {
    renderer.react(event);
    audio.play(event.id === 'topic' ? 'topic' : event.type, event.combo);
    if (event.type === 'upgrade' || event.type === 'collect') {
      notice = event.type === 'collect' ? money(event.amount) + ' collected' :
        event.id === 'topic' ? game.stage.topic + ' is trending' :
        event.id === 'host' ? HOSTS[game.levels.host].name + ' joined' :
        shop.find(item => item.id === event.id).label + ' upgraded';
      noticeUntil = game.elapsed + 2.5;
    }
  }
  syncHUD();
  if (game.phase !== before || type === 'stage') renderer.measure();
  return true;
}

function syncHUD() {
  const { phase, index, stage, time, score, gifts, wallet, viewers, levels, elapsed } = game;
  const title = phase === 'title';
  const modal = phase === 'paused' || phase === 'victory' || phase === 'gameover';
  if (previousPhase !== phase) {
    ui['title-panel'].hidden = !title;
    ui.dashboard.hidden = title;
    ui.dashboard.inert = modal;
    ui['result-panel'].hidden = !modal;
    ui.chat.hidden = title;
    ui.audience.hidden = title;
    setText(ui['live-label'], title ? 'PREVIEW' : phase === 'playing' ? 'LIVE' : 'OFF AIR');
    if (modal) {
      const won = phase === 'victory';
      const paused = phase === 'paused';
      const finalWin = won && !hasNext();
      setText(ui['result-kicker'], stage.name);
      setText(ui['result-title'], paused ? 'Broadcast paused' : finalWin ? 'Agency built' : won ? 'Stage cleared' : 'Stream ended');
      setText(ui['result-detail'], paused ? 'Your studio will pick up where you left off.' :
        money(score) + ' in gifts collected toward a ' + money(stage.goal) + ' goal.');
      setText(ui['result-primary'], paused ? 'Resume' : finalWin ? 'Choose a stage' : won ? 'Next stage' : 'Try again');
      ui.retry.hidden = phase === 'gameover';
      ui.stages.hidden = finalWin;
      ui['result-primary'].focus({ preventScroll: true });
      if (!paused) audio.play(phase);
    } else if (previousPhase) {
      (title ? ui['stage-select'] : ui.stream).focus({ preventScroll: true });
    }
    previousPhase = phase;
  }
  setText(ui['host-name'], HOSTS[levels.host].name);
  setText(ui['host-role'], levels.host ? 'Signed creator' : 'Founding creator');
  if (title) {
    ui['stage-select'].value = index;
    return;
  }
  setText(ui.audience, short(viewers) + ' watching');
  const [chatUser, chatText] = CHAT[Math.floor(elapsed / 3.2 + game.taps / 7) % CHAT.length];
  setText(ui['chat-user'], '@' + chatUser);
  setText(ui['chat-text'], game.boost > 0 ? stage.topic + ' is live!' : chatText);
  setText(ui['stage-number'], 'STAGE ' + String(index + 1).padStart(2, '0') + ' / ' + STAGES.length);
  setText(ui['stage-name'], stage.name);
  setText(ui.clock, '0:' + String(Math.ceil(time)).padStart(2, '0'));
  ui.clock.classList.toggle('urgent', time < 10);
  setText(ui['goal-count'], money(score) + ' / ' + money(stage.goal));
  ui['goal-bar'].value = Math.min(1, score / stage.goal);
  setText(ui['tap-value'], '+' + money(game.tapValue) + ' per tap' + (game.combo >= 5 ? ' · ' + game.combo + ' combo' : ''));
  setText(ui['gift-value'], money(gifts));
  ui.collect.disabled = gifts === 0;
  setText(ui.wallet, money(wallet));
  setText(ui.status, elapsed < noticeUntil && notice ? notice :
    game.boost > 0 ? 'Trend boost · ' + Math.ceil(game.boost) + 's' : score === 0 ? 'Collect gifts to reach your goal' : '');
  for (const { id, effect, button, description, price } of shop) {
    const level = levels[id];
    const cost = game.cost(id);
    setText(description, (id === 'topic' ? stage.topic : effect) + (level ? ' · Lv ' + level : ''));
    setText(price, level === RULES.upgradeLimit ? 'MAX' : money(cost));
    button.disabled = wallet < cost || level === RULES.upgradeLimit;
  }
}

ui['stage-select'].addEventListener('change', event => dispatch('stage', Number(event.target.value)));
ui.play.addEventListener('click', () => dispatch('start'));
ui.stream.addEventListener('click', () => dispatch('stream'));
ui.broadcast.addEventListener('pointerdown', event => {
  if (event.isPrimary && event.button === 0) dispatch('stream');
});
ui.collect.addEventListener('click', () => dispatch('collect'));
ui.pause.addEventListener('click', () => dispatch('pause'));
ui.retry.addEventListener('click', () => dispatch('restart'));
ui.stages.addEventListener('click', () => dispatch('title'));
ui.sound.addEventListener('click', () => {
  audio.enabled = !audio.enabled;
  ui.sound.setAttribute('aria-pressed', audio.enabled);
  setText(ui.sound, audio.enabled ? 'Sound on' : 'Sound off');
  if (audio.enabled) audio.unlock();
});
ui['result-primary'].addEventListener('click', () => {
  const action = game.phase === 'paused' ? 'resume' :
    game.phase === 'victory' ? (hasNext() ? 'next_level' : 'title') : 'restart';
  dispatch(action);
});

function unlockAudio(event) {
  if (event.isTrusted) audio.unlock();
}
document.addEventListener('pointerdown', unlockAudio, true);
document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  unlockAudio(event);
  if (event.code === 'Escape') {
    dispatch(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (event.code === 'Tab' && !ui['result-panel'].hidden) {
    const buttons = [...ui['result-panel'].querySelectorAll('button:not([hidden])')];
    const edge = buttons[event.shiftKey ? 0 : buttons.length - 1];
    if (document.activeElement === edge) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
    }
    return;
  }
  if (event.code === 'KeyC') {
    dispatch('collect');
  } else if (event.code === 'Space' && game.phase === 'playing' && !event.target.closest?.('button, select')) {
    event.preventDefault();
    dispatch('stream');
  }
});
document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  if (document.hidden) dispatch('pause');
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  game.update(dt);
  if (game.phase !== previousPhase || (game.phase === 'playing' && now - lastHud >= 90)) {
    syncHUD();
    lastHud = now;
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

syncHUD();
renderer.measure();
requestAnimationFrame(frame);
bootstrapGameSdk('livestream-tycoon');
