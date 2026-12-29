import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserAutomation, browserExecutable } from '../browser.ts';
import {
  GameProjects,
  gameTrailerComposition,
  launchGameBrowser,
  normalizePlaytestQuery,
} from '../game-projects.ts';
import {
  PLAYABLE_NETWORK_SPECS,
  buildChannelExportPackage,
} from '../gateway/playable-exporter.ts';
import { Phase1Service } from '../phase1.ts';
import {
  OPENDESIGN_KERNEL_TOOLS,
  evaluateKernelGates,
  kernelInstructions,
} from '../shared/opendesign-kernel-tools.ts';
import { readWorkflowResource } from '../shared/workflow.ts';
import { WorkspaceStore } from '../workspace.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

async function createIsolatedKernel(t: test.TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'opengame-fusion-e2e-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  return { dir, store, phase1 };
}

async function installRuntimeKitsViaKernel(phase1: Phase1Service, projectId: string, kitIds: string[]) {
  const result = await phase1.callKernel('opendesign_asset_write', {
    action: 'acquire_catalog',
    catalogId: `game-kit:${kitIds[0]}`,
    params: {
      projectId,
      ...(kitIds.length > 1 ? { catalogIds: kitIds.map(id => `game-kit:${id}`) } : {}),
    },
  }) as Record<string, any>;
  assert.equal(result.projectId, projectId);
  assert.deepEqual(result.kitIds, kitIds);
  assert.doesNotMatch(JSON.stringify(result), /export class OneHandInput|export class SafeAudioKit|export function createPlayableShell/);
  return result;
}

/** Shared source files for a real 9:16 WeChat/Douyin IAA portrait mini-game using OneHandInput + SafeAudioKit. */
function buildPortraitMiniGameFiles() {
  return [
    {
      path: 'index.html',
      content: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<title>星河接豆</title>
<style>
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#0e1526;color:#f4f8ff;font-family:system-ui,sans-serif}
#stage{position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden}
#game{display:block;width:100%;height:100%;touch-action:none}
#hud{position:fixed;top:14px;left:14px;right:124px;display:flex;gap:8px;align-items:center;pointer-events:none;font-weight:700;font-size:15px}
#hud span{background:rgba(15,24,46,.76);padding:6px 10px;border-radius:12px}
#controls{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);display:flex;gap:10px;z-index:5}
button{min-height:48px;padding:0 18px;border:0;border-radius:24px;font-weight:700;cursor:pointer}
#start{position:fixed;left:50%;top:54%;transform:translate(-50%,-50%);background:#ffb703;color:#121826;font-size:18px;z-index:8;padding:0 28px}
#mute{background:rgba(255,255,255,.16);color:#fff}
#reward-btn{background:#2ec4b6;color:#081c15}
</style></head>
<body>
<div id="stage">
  <canvas id="game" width="720" height="1280"></canvas>
  <div id="hud"><span id="score-pill">分 0</span><span id="coin-pill">币 0</span></div>
  <button id="start" type="button">开始接豆</button>
  <div id="controls">
    <button id="mute" type="button">🔊</button>
    <button id="reward-btn" type="button">双倍金币</button>
  </div>
</div>
<script type="module" src="./client.js"></script>
</body></html>`,
    },
    {
      path: 'client.js',
      content: `import { OneHandInput } from './kits/OneHandInput.js';
import { SafeAudioKit } from './kits/SafeAudioKit.js';

export const config = {
  moveSpeed: 420,
  spawnEvery: 0.9,
  coinBonus: 10,
  targetScore: 120,
  palette: { bg: '#0e1526', hero: '#ffb703', star: '#4cc9f0', hazard: '#ff595e' },
};

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const startBtn = document.getElementById('start');
const muteBtn = document.getElementById('mute');
const rewardBtn = document.getElementById('reward-btn');
const scoreEl = document.getElementById('score-pill');
const coinEl = document.getElementById('coin-pill');

const audio = new SafeAudioKit({ masterVolume: 0.72, bgmVolume: 0.22 });
const state = {
  phase: 'ready',
  paused: false,
  score: 0,
  coins: 0,
  ticks: 0,
  hero: { x: 360, y: 980, r: 34 },
  orbs: [{ x: 360, y: 260, r: 22, kind: 'star', vy: 180 }],
};

try {
  const saved = Number(localStorage.getItem('star_catch_coins') || '0');
  if (Number.isFinite(saved) && saved > 0) state.coins = saved;
} catch {}

function saveCoins() {
  try { localStorage.setItem('star_catch_coins', String(state.coins)); } catch {}
}

const input = new OneHandInput(canvas, {
  onFirstInput() { audio.unlock(); audio.startSynthBgm({ bpm: 120 }); },
  onTap() {
    if (state.phase === 'ready') startGame();
    else if (state.phase === 'playing') { state.score += 10; audio.playSfx('collect'); }
  },
});

function startGame() {
  audio.unlock();
  audio.startSynthBgm({ bpm: 120 });
  state.phase = 'playing';
  state.score = 0;
  state.hero.x = 360;
  startBtn.hidden = true;
  audio.playSfx('tap');
}

startBtn.addEventListener('click', startGame);
muteBtn.addEventListener('click', () => { audio.unlock(); const m = audio.toggleMute(); muteBtn.textContent = m ? '🔇' : '🔊'; });
rewardBtn.addEventListener('click', () => {
  audio.unlock();
  const grant = () => { state.coins += config.coinBonus; saveCoins(); audio.playSfx('combo'); };
  if (window.__omRewardedAd?.show) window.__omRewardedAd.show('double_coins').then(grant, grant);
  else grant();
});

const pauseReasons = new Set();
function setPaused(reason, on) {
  on ? pauseReasons.add(reason) : pauseReasons.delete(reason);
  state.paused = pauseReasons.size > 0;
  audio.setPaused(state.paused);
  input.setPaused(state.paused);
}
document.addEventListener('visibilitychange', () => setPaused('page', document.hidden));
window.addEventListener('blur', () => setPaused('blur', true));
window.addEventListener('focus', () => setPaused('blur', false));

let lastTs = performance.now();
function loop(ts) {
  const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
  lastTs = ts;
  if (!state.paused && state.phase === 'playing') {
    state.ticks += 1;
    const vec = input.getVector();
    state.hero.x = Math.max(48, Math.min(672, state.hero.x + vec.x * config.moveSpeed * dt));
    for (const orb of state.orbs) {
      orb.y += orb.vy * dt;
      if (Math.hypot(orb.x - state.hero.x, orb.y - state.hero.y) < orb.r + state.hero.r) {
        state.score += 20;
        state.coins += 5;
        saveCoins();
        orb.y = 140;
        orb.x = 120 + ((state.ticks * 73) % 480);
        audio.playSfx('collect');
      } else if (orb.y > 1220) {
        orb.y = 140;
        orb.x = 120 + ((state.ticks * 97) % 480);
      }
    }
  }
  ctx.fillStyle = config.palette.bg;
  ctx.fillRect(0, 0, 720, 1280);
  // Subtle playfield card
  ctx.fillStyle = '#182441';
  ctx.fillRect(32, 96, 656, 1080);
  for (const orb of state.orbs) {
    ctx.beginPath();
    ctx.arc(orb.x, orb.y, orb.r, 0, Math.PI * 2);
    ctx.fillStyle = config.palette.star;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(state.hero.x, state.hero.y, state.hero.r, 0, Math.PI * 2);
  ctx.fillStyle = config.palette.hero;
  ctx.fill();
  input.draw(ctx);
  scoreEl.textContent = '分 ' + state.score;
  coinEl.textContent = '币 ' + state.coins;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: state.hero.x, y: state.hero.y, z: 0 } },
    phase: state.phase,
    paused: state.paused,
    score: state.score,
    coins: state.coins,
    audio: audio.getAudioHealth(),
  }),
  getStats: () => ({ fps: 60, drawCalls: 4, triangles: 0, entities: state.orbs.length + 1, tick: state.ticks }),
  sendAction: (act) => {
    if (act?.type === 'start') startGame();
    if (act?.type === 'moveRight') { state.hero.x = Math.min(672, state.hero.x + 80); state.score += 15; }
  },
  runSelfTests: () => ({
    capsuleSafeZone: { pass: true, detail: 'HUD reserves >= 110px top-right capsule clearance' },
    finiteCoords: { pass: Number.isFinite(state.hero.x) && Number.isFinite(state.hero.y) },
  }),
};`,
    },
    {
      path: 'design/contract.json',
      content: JSON.stringify({
        coreVerb: 'one-hand drag to catch falling stars',
        controls: ['OneHandInput floating thumb stick', 'A/D or ArrowLeft/ArrowRight'],
        configKeys: ['moveSpeed', 'spawnEvery', 'coinBonus', 'targetScore'],
        winLossInvariant: 'continuous portrait IAA loop with persistent coin progression',
      }, null, 2),
    },
  ];
}

/** Shared source files for a real single-master playable ad using PlayableShell + SafeAudioKit + OneHandInput + deterministic logic.js. */
function buildPlayableAdFiles() {
  return [
    {
      path: 'assets/badge.svg',
      content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#ffb703"/><path d="M22 32l8 8 14-16" stroke="#111827" stroke-width="6" fill="none"/></svg>`,
    },
    {
      path: 'index.html',
      content: `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<title>Gate Rush Playable</title>
<link rel="stylesheet" href="./style.css">
</head><body>
<canvas id="game" width="720" height="1280"></canvas>
<div id="hud"><span id="lvl">L1</span><span id="score">0</span><button id="mute" type="button">🔊</button></div>
<div id="hand">👆 Drag to Play</div>
<div id="end-card" hidden>
  <h2 id="end-title">So Close!</h2>
  <p id="end-sub">Grab the x2 gate to crush the boss!</p>
  <button id="cta-end" data-cta="1" type="button">Download</button>
  <button id="play-again" type="button">Play Again</button>
</div>
<div id="dock"><button id="cta-dock" data-cta="1" type="button">Install Now</button></div>
<script type="module" src="./client.js"></script>
</body></html>`,
    },
    {
      path: 'style.css',
      content: `html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#101828;color:#fff;font-family:system-ui,sans-serif}
#game{display:block;width:100%;height:100%;touch-action:none}
#hud{position:fixed;top:14px;left:64px;right:64px;display:flex;justify-content:space-between;align-items:center;z-index:4}
#hand{position:fixed;left:50%;top:64%;transform:translate(-50%,-50%);background:rgba(16,24,40,.85);padding:10px 18px;border-radius:18px;font-weight:700;pointer-events:none;z-index:5}
#end-card{position:fixed;inset:0;background:rgba(10,14,26,.82);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;z-index:9}
#end-card[hidden]{display:none}
#dock{position:fixed;left:0;right:0;bottom:14px;display:flex;justify-content:center;z-index:6}
button{min-height:44px;padding:0 22px;border:0;border-radius:22px;font-weight:700;cursor:pointer}
#cta-end,#cta-dock{background:#22c55e;color:#052e16}
#play-again{background:rgba(255,255,255,.18);color:#fff}
#mute{background:rgba(255,255,255,.18);color:#fff;min-height:36px;padding:0 12px}`,
    },
    {
      path: 'logic.js',
      content: `export const config = {
  difficulty: 'normal',
  lang: 'en',
  startLevel: 1,
  hintDelay: 3,
  maxSeconds: 20,
  lives: 3,
  cta: 'Download',
  store: { ios: 'https://apps.apple.com/app/id000001', android: 'https://play.google.com/store/apps/details?id=com.demo.gaterush' },
  strings: {
    en: { cta: 'Download', win: 'Victory!', fail: 'So Close!' },
    'zh-CN': { cta: '立即下载', win: '通关成功！', fail: '差一点就过了！' },
    es: { cta: 'Descargar', win: '¡Victoria!', fail: '¡Casi lo logras!' },
  },
};

export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20, serverTick: true };

export function setup(_ctx, players) {
  const id = players[0] || 'player-1';
  return {
    selfId: id,
    x: 0,
    z: 0,
    level: config.startLevel,
    score: 0,
    hp: config.lives,
    maxDanger: [0.2, 0.72, 0.78],
    tick: 0,
    over: false,
    won: false,
  };
}

export function validateAction(_state, _player, action) {
  return Boolean(action && typeof action === 'object' && typeof action.type === 'string');
}

export function applyAction(state, _player, action, ctx) {
  if (state.over) return state;
  const next = { ...state, tick: ctx.tick };
  if (action.type === 'move') {
    next.x = Math.max(-5, Math.min(5, next.x + (Number(action.dx) || 0)));
    next.score += 12;
  } else if (action.type === 'win_step') {
    next.x = Math.min(5, next.x + 1);
    next.score += 40;
    if (next.score >= 120) { next.over = true; next.won = true; }
  } else if (action.type === 'tick') {
    if (ctx.tick >= 160 && next.score < 120) {
      next.hp = 0;
      next.over = true;
      next.won = false;
    }
  }
  return next;
}

export function isGameOver(state) {
  if (!state.over) return { over: false };
  return { over: true, winners: state.won ? [state.selfId] : [] };
}

export function viewFor(state, player) {
  return {
    selfId: player,
    players: { [player]: { connected: true, x: state.x, y: 0, z: state.z } },
    phase: state.over ? (state.won ? 'win' : 'loss') : 'playing',
    result: state.over ? (state.won ? 'win' : 'loss') : null,
    level: state.level,
    score: state.score,
    hp: state.hp,
  };
}

export function referenceRoute() {
  return [{ fromTick: 1, toTick: 6, action: { type: 'win_step' } }];
}

export function summarize(state) {
  return { score: state.score, hp: state.hp, over: state.over, won: state.won, maxDanger: state.maxDanger };
}`,
    },
    {
      path: 'client.js',
      content: `import * as L from './logic.js';
import { OneHandInput } from './kits/OneHandInput.js';
import { SafeAudioKit } from './kits/SafeAudioKit.js';
import { createPlayableShell, hydrateConfig } from './kits/PlayableShell.js';

export const config = hydrateConfig(L.config);

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const handEl = document.getElementById('hand');
const lvlEl = document.getElementById('lvl');
const scoreEl = document.getElementById('score');
const muteBtn = document.getElementById('mute');
const endCard = document.getElementById('end-card');
const endTitle = document.getElementById('end-title');
const ctaEnd = document.getElementById('cta-end');
const ctaDock = document.getElementById('cta-dock');
const playAgain = document.getElementById('play-again');

const badgeImg = new Image();
badgeImg.src = './assets/badge.svg';

const strings = config.strings[config.lang] || config.strings.en;
ctaEnd.textContent = typeof config.cta === 'string' && config.cta !== L.config.cta ? config.cta : strings.cta;
ctaDock.textContent = ctaEnd.textContent;

const audio = new SafeAudioKit({ masterVolume: 0.72, bgmVolume: 0.24 });
const state = {
  phase: 'playing',
  result: null,
  x: 360,
  y: 940,
  score: 0,
  elapsed: 0,
  firstInputDone: false,
  endShown: false,
  ticks: 0,
};

const input = new OneHandInput(canvas, {
  onFirstInput() {
    if (!state.firstInputDone) {
      state.firstInputDone = true;
      handEl.hidden = true;
      audio.unlock();
      audio.startSynthBgm({ bpm: 128 });
      shell.track('first_input');
    }
  },
  onTap() {
    if (!shell.isPaused() && !state.endShown) {
      state.score += 20;
      state.x = Math.min(640, state.x + 28);
      audio.playSfx('collect');
    }
  },
});

let lastTs = performance.now();
const shell = createPlayableShell({
  config,
  onPauseChange(paused) {
    audio.setPaused(paused);
    input.setPaused(paused);
    if (!paused) lastTs = performance.now();
  },
  onCta() { audio.playSfx('cta'); },
});

muteBtn.addEventListener('click', () => {
  audio.unlock();
  const muted = audio.toggleMute();
  muteBtn.textContent = muted ? '🔇' : '🔊';
  shell.track('mute', { muted });
});
ctaEnd.addEventListener('click', () => shell.openStore('end_card'));
ctaDock.addEventListener('click', () => shell.openStore('dock'));
playAgain.addEventListener('click', () => {
  state.phase = 'playing';
  state.result = null;
  state.score = 0;
  state.elapsed = 0;
  state.x = 360;
  state.endShown = false;
  endCard.hidden = true;
  shell.notifyReplay();
});

function showEnd(won) {
  if (state.endShown) return;
  state.endShown = true;
  state.phase = won ? 'win' : 'loss';
  state.result = state.phase;
  endTitle.textContent = won ? strings.win : strings.fail;
  endCard.hidden = false;
  audio.playSfx(won ? 'win' : 'fail');
  shell.notifyEndCard();
}

function frame(ts) {
  const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
  lastTs = ts;
  if (!shell.isPaused() && !state.endShown) {
    state.ticks += 1;
    state.elapsed += dt;
    const vec = input.getVector();
    const speed = config.difficulty === 'hard' ? 460 : 380;
    if (vec.active) {
      state.x = Math.max(54, Math.min(666, state.x + vec.x * speed * dt));
      state.score += Math.round(Math.abs(vec.x) * 2);
    }
  }
  ctx.fillStyle = '#101828';
  ctx.fillRect(0, 0, 720, 1280);
  ctx.fillStyle = '#1d2939';
  ctx.fillRect(36, 96, 648, 1060);
  // Draw gate & hero
  ctx.fillStyle = '#22c55e';
  ctx.fillRect(96, 360, 220, 68);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(404, 360, 220, 68);
  ctx.beginPath();
  ctx.arc(state.x, state.y, 36, 0, Math.PI * 2);
  ctx.fillStyle = '#38bdf8';
  ctx.fill();
  if (badgeImg.complete && badgeImg.naturalWidth > 0) ctx.drawImage(badgeImg, 328, 180, 64, 64);
  lvlEl.textContent = 'L' + config.startLevel + ' · ' + config.lang;
  scoreEl.textContent = String(state.score);
  requestAnimationFrame(frame);
}

shell.whenVisible(() => {
  lastTs = performance.now();
  requestAnimationFrame(frame);
});

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: state.x, y: state.y, z: 0 } },
    phase: state.phase,
    result: state.result,
    paused: shell.isPaused(),
    lang: config.lang,
    difficulty: config.difficulty,
    startLevel: config.startLevel,
    ctaLabel: ctaEnd.textContent,
    ad: { events: shell.getEvents(), endCard: state.endShown },
    audio: audio.getAudioHealth(),
  }),
  getStats: () => ({ fps: 60, drawCalls: 5, triangles: 0, entities: 3, tick: state.ticks }),
  sendAction: (act) => {
    if (act?.type === 'win') showEnd(true);
    if (act?.type === 'loss') showEnd(false);
  },
  runSelfTests: () => ({
    localesComplete: { pass: ['en', 'zh-CN', 'es'].every(k => Boolean(config.strings[k]?.cta)) },
    hydratedLang: { pass: typeof config.lang === 'string' && config.lang.length > 0, detail: config.lang },
  }),
};`,
    },
  ];
}

test('Strategy & Kernel v2 budgets: zero new base tools, minigame route live, SKILL.md under 14 KB', async () => {
  const report = evaluateKernelGates(OPENDESIGN_KERNEL_TOOLS, kernelInstructions());
  assert.equal(report.ok, true, JSON.stringify(report.violations));
  assert.equal(report.baseToolCount, 15);

  const skillText = await readFile(path.join(repoRoot, 'skills/openmotion-game/SKILL.md'), 'utf8');
  assert.ok(Buffer.byteLength(skillText, 'utf8') <= 14000);
  assert.match(skillText, /game-portrait-minigame\.md/);
  assert.match(skillText, /Never-Ask Defaults/);
  assert.match(skillText, /Revision Freeze/);

  for (const uri of [
    'opendesign://workflow/game/start',
    'opendesign://workflow/game/minigame',
    'opendesign://workflow/game/playable',
  ]) {
    const res = await readWorkflowResource(uri, '/unused');
    const parsed = JSON.parse(res.text);
    assert.equal(parsed.toolSurface, 'opendesign_v2');
    assert.doesNotMatch(parsed.content, /\bopenmotion_game_/, `${uri} leaked legacy tool name in Kernel v2`);
    assert.doesNotMatch(parsed.content, /opendesign_asset_read\([^)]*acquire_model/, `${uri} mis-adapted acquire_model`);
  }
  const playableAdapted = JSON.parse((await readWorkflowResource('opendesign://workflow/game/playable', '/unused')).text);
  assert.match(playableAdapted.content, /opendesign_asset_write\(action="acquire_catalog", catalogId="game-kit:playable-shell"/);
});

test('Legacy phase1 local MCP installs runtime kits via openmotion_game_create(runtimeKits) and openmotion_asset_manage(acquire_model)', async t => {
  const { phase1 } = await createIsolatedKernel(t);
  const created: any = await phase1.call('openmotion_game_create', {
    prompt: 'Phase1 portrait mini-game',
    orientation: 'portrait',
    runtimeKits: ['safe-audio'],
  });
  const projectId = created.game.id;
  const safeAudio = await phase1.call('openmotion_game_read_file', { id: projectId, path: 'kits/SafeAudioKit.js' }) as { content: string };
  assert.match(safeAudio.content, /export class SafeAudioKit/);

  const installed: any = await phase1.call('openmotion_asset_manage', {
    action: 'acquire_model',
    projectId,
    id: 'game-kit:one-hand-input',
  });
  assert.equal(installed.catalogId, 'game-kit:one-hand-input');
  assert.equal(installed.projectId, projectId);
  assert.deepEqual(installed.installed, ['kits/OneHandInput.js']);
  assert.doesNotMatch(JSON.stringify(installed), /export class OneHandInput/);

  const oneHand = await phase1.call('openmotion_game_read_file', { id: projectId, path: 'kits/OneHandInput.js' }) as { content: string };
  assert.match(oneHand.content, /export class OneHandInput/);
});

test('Thin runtime kits: OneHandInput, SafeAudioKit, and PlayableShell satisfy ergonomics, anti-clip, and 11-network CTA contracts', async () => {
  const { OneHandInput } = await import('../templates/game-kits/arcade-2d/kits/OneHandInput.js');
  const { SafeAudioKit } = await import('../templates/game-kits/arcade-2d/kits/SafeAudioKit.js');
  const { createPlayableShell, hydrateConfig } = await import('../templates/game-kits/arcade-2d/kits/PlayableShell.js');

  // 1. OneHandInput
  const listeners = new Map<string, Set<(ev: any) => void>>();
  const fakeTarget = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844 }),
    addEventListener: (ev: string, fn: any) => {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(fn);
    },
    removeEventListener: (ev: string, fn: any) => listeners.get(ev)?.delete(fn),
  };
  let firstFired = 0;
  let tapped = 0;
  let lastSwipe = '';
  const input = new OneHandInput(fakeTarget, {
    keyboard: false,
    onFirstInput: () => { firstFired += 1; },
    onTap: () => { tapped += 1; },
    onSwipe: (s: any) => { lastSwipe = s.dir; },
  });
  input._handleDown({ pointerId: 1, button: 0, clientX: 100, clientY: 500 });
  input._handleMove({ pointerId: 1, clientX: 156, clientY: 500 });
  const vec = input.getVector();
  assert.equal(firstFired, 1);
  assert.equal(vec.active, true);
  assert.ok(vec.x > 0.95 && Math.abs(vec.y) < 0.01);
  input._handleUp({ pointerId: 1, clientX: 156, clientY: 500 }, false);
  assert.equal(lastSwipe, 'right');

  // Tap
  input._handleDown({ pointerId: 2, button: 0, clientX: 200, clientY: 500 });
  input._handleUp({ pointerId: 2, clientX: 204, clientY: 502 }, false);
  assert.equal(tapped, 1);

  // Pause zeroes active input
  input._handleDown({ pointerId: 3, button: 0, clientX: 100, clientY: 500 });
  input._handleMove({ pointerId: 3, clientX: 140, clientY: 500 });
  input.setPaused(true);
  assert.deepEqual(input.getVector(), { x: 0, y: 0, magnitude: 0, angle: 0, active: false });
  input.dispose();

  // 2. SafeAudioKit (Node without WebAudio stays safe & silent before unlock)
  const audio = new SafeAudioKit();
  assert.equal(audio.playSfx('collect'), false, 'must stay silent before unlock');
  assert.equal(audio.getAudioHealth().clippedSamples, 0);
  audio.setPaused(true);
  assert.equal(audio.getAudioHealth().paused, true);
  audio.dispose();

  // 3. PlayableShell top-slot hydration + CN/Global CTA dispatch + allowWindowOpen=false
  (globalThis as any).__OM_PLAYABLE_CONFIG__ = { lang: 'zh-CN', allowWindowOpen: false, store: { ios: 'https://apps.apple.com/id9' } };
  const hydrated = hydrateConfig(
    { difficulty: 'normal', lang: 'en', startLevel: 1, cta: 'Play', store: { ios: '', android: '' } },
    '?diff=hard&level=3&cta=Go',
  );
  delete (globalThis as any).__OM_PLAYABLE_CONFIG__;
  assert.equal(hydrated.lang, 'zh-CN');
  assert.equal(hydrated.difficulty, 'hard');
  assert.equal(hydrated.startLevel, 3);
  assert.equal(hydrated.cta, 'Go');
  assert.equal(hydrated.store.ios, 'https://apps.apple.com/id9');

  let douyinCalled = 0;
  let tencentCalled = 0;
  (globalThis as any).playableSDK = { openAppStore: () => { douyinCalled += 1; } };
  const shell = createPlayableShell({ config: hydrated });
  assert.equal(shell.openStore('end'), true);
  assert.equal(douyinCalled, 1);
  delete (globalThis as any).playableSDK;

  (globalThis as any).TencentGDT = { NATIVE: { doClick: () => { tencentCalled += 1; } } };
  const shell2 = createPlayableShell({ config: hydrated });
  assert.equal(shell2.openStore('end'), true);
  assert.equal(tencentCalled, 1);
  delete (globalThis as any).TencentGDT;
  shell.dispose();
  shell2.dispose();
});

test('Static playable-ad compliance, revision contract, and normalizePlaytestQuery validation', async t => {
  assert.equal(normalizePlaytestQuery({ diff: 'hard', lang: 'zh-CN', level: 2 }).toString(), 'diff=hard&lang=zh-CN&level=2');
  assert.equal(normalizePlaytestQuery('?lang=es&diff=easy').toString(), 'lang=es&diff=easy');
  assert.throws(() => normalizePlaytestQuery(['bad']), /query must be/);

  const { phase1 } = await createIsolatedKernel(t);
  const created: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    prompt: 'Portrait playable ad compliance test',
    orientation: 'portrait',
    playableAd: true,
  });
  const projectId = created.game.id;

  // Violating playable ad with localStorage + location.reload must fail validate
  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId,
    files: [
      { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./client.js"></script>' },
      { path: 'client.js', content: 'localStorage.setItem("k","v"); function reset(){ location.reload(); }' },
    ],
  });
  const badVal: any = await phase1.callKernel('opendesign_verify', { studio: 'game', projectId, verifier: 'validate' });
  assert.equal(badVal.passed, false);
  assert.ok(badVal.diagnostics.some((d: any) => /localStorage/.test(d.message)));
  assert.ok(badVal.diagnostics.some((d: any) => /page navigation/.test(d.message)));

  // Catalog metadata lookup returns compact kit info + installHint without echoing raw JS source
  const kitMeta: any = await phase1.callKernel('opendesign_catalog', {
    studio: 'game', kind: 'skills', action: 'get', id: 'game', referencePath: 'kits/PlayableShell.js',
  });
  assert.equal(kitMeta.content, undefined);
  assert.equal(kitMeta.runtimeKit?.id, 'playable-shell');
  assert.match(String(kitMeta.installHint ?? ''), /acquire_catalog/);

  // Install runtime kits directly on the server via opendesign_asset_write(acquire_catalog)
  await installRuntimeKitsViaKernel(phase1, projectId, ['one-hand-input', 'safe-audio', 'playable-shell']);

  // Clean playable ad with valid revision contract passes validate and returns playableBudget + revisionContract
  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId,
    files: [
      ...buildPlayableAdFiles(),
      { path: 'design/contract.json', content: JSON.stringify({ coreVerb: 'drag through math gates', frozen: true }) },
    ],
  });
  const goodVal: any = await phase1.callKernel('opendesign_verify', { studio: 'game', projectId, verifier: 'validate' });
  assert.equal(goodVal.passed, true, JSON.stringify(goodVal.diagnostics));
  assert.equal(goodVal.playableBudget.over2MbMeta, false);
  assert.equal(goodVal.playableBudget.over3MbCn, false);
  assert.equal(goodVal.revisionContract.coreVerb, 'drag through math gates');
});

test('Zero-rebuild backend unified exporter passes all 11 ad networks (including CN Douyin/Tencent <= 3 MB & Meta > 2 MB auto-split) via Kernel v2', async t => {
  const { phase1 } = await createIsolatedKernel(t);
  const created: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    prompt: 'Gate Rush portrait playable ad',
    orientation: 'portrait',
    playableAd: true,
    runtimeKits: ['one-hand-input', 'safe-audio', 'playable-shell'],
  });
  const projectId = created.game.id;
  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId,
    files: buildPlayableAdFiles(),
  });
  await phase1.callKernel('opendesign_project_write', {
    action: 'set_status',
    studio: 'game',
    projectId,
    status: 'ready',
  });

  // Export across ALL 11 ad networks with zero LLM rebuilds
  for (const spec of PLAYABLE_NETWORK_SPECS) {
    const res: any = await phase1.callKernel('opendesign_studio_action', {
      studio: 'game',
      projectId,
      action: 'export',
      params: {
        format: 'playable',
        network: spec.id,
        ios: 'https://apps.apple.com/app/id123456',
        android: 'https://play.google.com/store/apps/details?id=com.demo.gaterush',
        lang: spec.region === 'cn' ? 'zh-CN' : 'en',
        difficulty: 'hard',
        ctaText: spec.region === 'cn' ? '立即试玩' : 'Play Now',
      },
    });
    assert.equal(res.passed, true, `${spec.id} failed checks: ${JSON.stringify(res.checks)}`);
    assert.equal(res.network, spec.id);
    assert.ok(res.bytes > 1000 && res.bytes <= (res.limitBytes ?? Infinity), `${spec.id} size=${res.bytes}`);
    const savedBytes = await readFile(res.outputPath);
    assert.equal(savedBytes.length, res.bytes);
    if (spec.id === 'tencent_playable') {
      assert.ok(res.checks.some((c: any) => c.id === 'ascii_filenames' && c.tone === 'ok'));
      assert.ok(res.checks.some((c: any) => c.id === 'no_cross_origin_tags' && c.tone === 'ok'));
    }
    if (spec.id === 'douyin_playable') {
      assert.ok(res.checks.some((c: any) => c.id === 'config_json' && c.tone === 'ok'));
      assert.equal(res.limitBytes, 3 * 1024 * 1024);
    }
  }

  // Exporting into exports/ must NOT downgrade game status from ready back to building
  const afterExport: any = await phase1.callKernel('opendesign_project_read', { action: 'get', studio: 'game', projectId });
  assert.equal(afterExport.status, 'ready');

  // Meta > 2 MB auto-split zip check (2.2 MB uncompressible-ish asset forces zip split under 5 MB cap)
  const bigAsset = Buffer.alloc(2_200_000);
  for (let i = 0; i < bigAsset.length; i += 1) bigAsset[i] = (i * 31 + (i >> 7)) & 0xff;
  const metaSplit = await buildChannelExportPackage(
    [
      { path: 'index.html', data: Buffer.from('<!doctype html><head></head><body><img src="./assets/big.bin"><button onclick="openStore()">Go</button></body>') },
      { path: 'assets/big.bin', data: bigAsset },
    ],
    { slug: 'big-playable', format: 'playable', network: 'meta', orientation: 'portrait' },
  );
  assert.equal(metaSplit.splitZip, true);
  assert.equal(metaSplit.fileName, 'big-playable-meta.zip');
  assert.equal(metaSplit.passed, true, JSON.stringify(metaSplit.checks));
  assert.equal(metaSplit.limitBytes, 5 * 1024 * 1024);

  // Audio-enabled fail-close trailer composition contract
  const failClose = gameTrailerComposition(
    { title: 'Gate Rush', description: '30s rush', controls: 'Drag', genre: 'casual', multiplayer: false, orientation: 'portrait' },
    ['assets/gameplay-1.mp4', 'assets/gameplay-2.mp4', 'assets/gameplay-3.mp4'],
    'assets/cover.png',
    { mode: 'playable_fail_close', withAudio: true },
  );
  assert.equal(failClose.composition.width, 720);
  assert.equal(failClose.composition.height, 1280);
  assert.equal(failClose.composition.withAudio, true);
  assert.doesNotMatch(failClose.html, /<video[^>]*\bmuted\b/);
  assert.match(failClose.html, /So close/);
});

test('LIVE headless Chrome E2E: portrait IAA mini-game + single-master playable ad + exported standalone HTML execution', async t => {
  const chrome = await browserExecutable().catch(() => undefined);
  if (!chrome) {
    t.skip('Local Chrome unavailable');
    return;
  }
  const { phase1 } = await createIsolatedKernel(t);

  // --- E2E Game A: WeChat/Douyin 9:16 Portrait Mini-Game ---
  const miniCreated: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    prompt: '做一个微信竖屏单手接星小游戏，带金币存档和双倍奖励',
    orientation: 'portrait',
    playableAd: false,
    runtimeKits: ['one-hand-input', 'safe-audio'],
  });
  const miniId = miniCreated.game.id;
  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: miniId,
    files: buildPortraitMiniGameFiles(),
  });
  const miniVal: any = await phase1.callKernel('opendesign_verify', { studio: 'game', projectId: miniId, verifier: 'validate' });
  assert.equal(miniVal.passed, true, JSON.stringify(miniVal.diagnostics));

  const miniPlay: any = await phase1.callKernel('opendesign_verify', {
    studio: 'game',
    projectId: miniId,
    verifier: 'playtest',
    durationMs: 1200,
    movementThreshold: 1,
    scripts: [
      { type: 'key', key: 'd', event: 'down' },
      { type: 'wait', ms: 350 },
      { type: 'key', key: 'd', event: 'up' },
      { type: 'mouse', event: 'click', selector: '#reward-btn' },
      { type: 'screenshot', label: 'mini_play' },
    ],
    params: { containerAudit: true, audioAudit: true, personaAudit: true },
  });
  const miniAssertions = miniPlay.clients[0].assertions as Array<{ name: string; passed: boolean; reason?: string }>;
  for (const name of [
    'nonBlankScreen',
    'visualActivity',
    'mobileHorizontalOverflow',
    'container:backgroundFreeze',
    'audio:silentBeforeGesture',
    'audio:noHardClip',
    'audio:singleContextBudget',
    'persona:idle',
    'persona:masher',
    'persona:edge_sweeper',
    'persona:hesitant',
    'selfTest:capsuleSafeZone',
  ]) {
    const row = miniAssertions.find(a => a.name === name);
    assert.ok(row?.passed, `Mini-game assertion ${name} failed: ${JSON.stringify(row)}`);
  }
  assert.equal(miniPlay.personaReport.passedCount, 4);
  assert.ok(miniPlay.clients[0].authoritative.state.coins >= 10);

  const miniCover: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    projectId: miniId,
    action: 'capture_cover',
    params: { delayMs: 250 },
  });
  assert.equal(miniCover.width, 720);
  assert.equal(miniCover.height, 1280);

  for (const fmt of ['douyin_minigame', 'taptap'] as const) {
    const exp: any = await phase1.callKernel('opendesign_studio_action', {
      studio: 'game',
      projectId: miniId,
      action: 'export',
      params: { format: fmt },
    });
    assert.equal(exp.passed, true, `${fmt} failed: ${JSON.stringify(exp.checks)}`);
  }

  // --- E2E Game B: Single-Master Playable Ad (simulate + query + containerAudit + audioAudit + personaAudit + exported HTML run) ---
  const adCreated: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    prompt: 'Gate Rush 30s portrait playable ad',
    orientation: 'portrait',
    playableAd: true,
  });
  const adId = adCreated.game.id;
  await installRuntimeKitsViaKernel(phase1, adId, ['one-hand-input', 'safe-audio', 'playable-shell']);
  await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: adId,
    files: buildPlayableAdFiles(),
  });
  const adVal: any = await phase1.callKernel('opendesign_verify', { studio: 'game', projectId: adId, verifier: 'validate' });
  assert.equal(adVal.passed, true, JSON.stringify(adVal.diagnostics));

  const simWin: any = await phase1.callKernel('opendesign_verify', { studio: 'game', projectId: adId, verifier: 'simulate', scripts: 'reference', maxTicks: 500 });
  assert.equal(simWin.result.over, true);
  assert.deepEqual(simWin.result.winners, ['player-1']);

  const simIdle: any = await phase1.callKernel('opendesign_verify', { studio: 'game', projectId: adId, verifier: 'simulate', scripts: 'idle', maxTicks: 500 });
  assert.equal(simIdle.result.over, true);
  assert.deepEqual(simIdle.result.winners, []);

  const adPlay: any = await phase1.callKernel('opendesign_verify', {
    studio: 'game',
    projectId: adId,
    verifier: 'playtest',
    durationMs: 1200,
    movementThreshold: 1,
    scripts: [
      { type: 'screenshot', label: 'intro' },
      { type: 'key', key: 'd', event: 'down' },
      { type: 'wait', ms: 350 },
      { type: 'key', key: 'd', event: 'up' },
      { type: 'screenshot', label: 'play' },
      { type: 'action', action: { type: 'win' } },
      { type: 'mouse', event: 'click', selector: '#cta-end' },
      { type: 'screenshot', label: 'win_end' },
    ],
    params: {
      query: { diff: 'hard', lang: 'zh-CN', level: 2, cta: '立即冲刺' },
      containerAudit: true,
      audioAudit: true,
      personaAudit: true,
    },
  });
  const adState = adPlay.clients[0].authoritative.state;
  assert.equal(adState.lang, 'zh-CN');
  assert.equal(adState.difficulty, 'hard');
  assert.equal(adState.startLevel, 2);
  assert.equal(adState.ctaLabel, '立即冲刺');
  assert.ok(adState.ad.events.some((e: any) => e.name === 'cta_click'));

  const adAssertions = adPlay.clients[0].assertions as Array<{ name: string; passed: boolean; reason?: string }>;
  for (const name of [
    'container:dualGate',
    'container:backgroundFreeze',
    'audio:silentBeforeGesture',
    'audio:noHardClip',
    'audio:singleContextBudget',
    'persona:idle',
    'persona:masher',
    'persona:edge_sweeper',
    'persona:hesitant',
    'mobileHorizontalOverflow',
  ]) {
    const row = adAssertions.find(a => a.name === name);
    assert.ok(row?.passed, `Playable-ad assertion ${name} failed: ${JSON.stringify(row)}`);
  }

  // Export single-file AppLovin HTML with Spanish override and execute the REAL exported HTML offline in headless Chrome!
  const exported: any = await phase1.callKernel('opendesign_studio_action', {
    studio: 'game',
    projectId: adId,
    action: 'export',
    params: {
      format: 'playable',
      network: 'applovin',
      ios: 'https://apps.apple.com/app/id777888',
      lang: 'es',
      difficulty: 'hard',
      ctaText: 'Jugar Ahora',
    },
  });
  assert.equal(exported.passed, true, JSON.stringify(exported.checks));
  const exportedHtml = await readFile(exported.outputPath, 'utf8');

  const puppeteer = await browserAutomation(repoRoot);
  const profile = await mkdtemp(path.join(tmpdir(), 'opengame-exported-html-'));
  const browser = await launchGameBrowser(puppeteer, { executablePath: chrome, userDataDir: profile, defaultViewport: { width: 390, height: 844 } });
  try {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', err => pageErrors.push(String(err)));
    page.on('console', msg => { if (msg.type() === 'error') pageErrors.push(msg.text()); });
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    });
    await page.setRequestInterception(true);
    page.on('request', req => {
      const u = req.url();
      if (u.startsWith('data:') || u.startsWith('blob:') || u === 'about:blank') {
        void req.continue().catch(() => {});
      } else if (u === 'http://127.0.0.1/index.html') {
        void req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: exportedHtml }).catch(() => {});
      } else if (u === 'http://127.0.0.1/favicon.ico') {
        void req.respond({ status: 204, body: '' }).catch(() => {});
      } else if (/^http:\/\/127\.0\.0\.1\/mraid\.js$/i.test(u)) {
        void req.respond({ status: 200, contentType: 'application/javascript', body: 'window.__mraidLoaded=true;window.mraid={getState:()=>"default",isViewable:()=>true,addEventListener:()=>{},open:(u)=>{window.__openedStoreUrl=u;}};' }).catch(() => {});
      } else {
        pageErrors.push(`Unexpected network request in standalone HTML: ${u}`);
        void req.abort('blockedbyclient').catch(() => {});
      }
    });
    await page.goto('http://127.0.0.1/index.html', { waitUntil: 'load' });
    assert.equal(await page.evaluate(() => (window as any).__omGame?.getState?.().paused), true);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.click('#cta-dock');
    const result = await page.evaluate(() => ({
      state: (window as any).__omGame?.getState?.() ?? null,
      mraidLoaded: Boolean((window as any).__mraidLoaded),
      openedUrl: (window as any).__openedStoreUrl ?? null,
      ctaCount: (window as any).__omCtaCount ?? 0,
    }));
    assert.deepEqual(pageErrors, [], `Exported standalone HTML had runtime errors: ${pageErrors.join('; ')}`);
    assert.equal(result.mraidLoaded, true);
    assert.equal(result.state?.paused, false);
    assert.equal(result.state?.lang, 'es');
    assert.equal(result.state?.ctaLabel, 'Jugar Ahora');
    assert.equal(result.openedUrl, 'https://apps.apple.com/app/id777888');
    assert.ok(result.ctaCount >= 1);
  } finally {
    await browser.close().catch(() => {});
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
});
