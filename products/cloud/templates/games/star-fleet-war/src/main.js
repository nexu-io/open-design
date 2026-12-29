import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ENEMIES, FIELD, PILOT, STAGES } from "./config.js";
import { clamp, createGame } from "./game.js";
import { createRenderer } from "./renderer.js";
import { createFleetAudio } from "./audio.js";

const byId = (id) => document.getElementById(id);
const canvas = byId("field");
const game = createGame();
const audio = createFleetAudio();
const renderer = createRenderer(canvas);
const stageSelect = byId("stage");
const sound = byId("sound");
const hull = byId("hull");
const keys = new Set();
const MOVEMENT = {
  ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0],
  ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1],
};
const PHASES = { title: "ready", playing: "playing", paused: "paused", victory: "win", gameover: "loss" };
const STORAGE_SLOT = "star-fleet-assault-audio";
let pointer = null;
let renderedPhase = "";
let overlayDelay = 0;
let hudSignature = "";
let muted = false;
try { muted = sdkStorage.getItem(STORAGE_SLOT) === "off"; } catch {}

function resetPresentation() {
  pointer = null;
  keys.clear();
  overlayDelay = 0;
  renderer.reset();
}

function runAction(request) {
  const input = typeof request === "string" ? { type: request } : request;
  if (!input || typeof input !== "object") return false;
  const stage = input.stage ?? (input.level == null ? game.stageIndex : input.level - 1);
  let accepted;
  switch (input.type ?? input.action) {
    case "start":
      if (game.phase !== "title") return false;
      accepted = game.start(stage);
      break;
    case "restart":
      accepted = game.start(game.stageIndex, game.stageBase || 0);
      break;
    case "next_level":
      accepted = game.next();
      break;
    case "pause":
      if (!game.pause()) return false;
      pointer = null;
      keys.clear();
      updateInterface();
      return true;
    case "resume":
      if (!game.resume()) return false;
      audio.unlock();
      updateInterface();
      return true;
    case "select_stage":
      if (!game.select(stage)) return false;
      updateStagePicker();
      return true;
    case "title":
      game.title();
      resetPresentation();
      updateStagePicker();
      updateInterface();
      return true;
    case "move":
    case "drag": {
      const point = input.payload ?? input;
      return game.move(point.x, point.z ?? point.y);
    }
    default:
      return false;
  }
  if (!accepted) return false;
  resetPresentation();
  audio.unlock();
  audio.play("launch");
  updateStagePicker();
  updateInterface();
  return true;
}

function runSelfTests() {
  const check = (fn) => {
    try {
      const pass = Boolean(fn());
      return { pass, detail: pass ? "Verified on an isolated simulation" : "Behavior did not match the expected outcome" };
    } catch (error) {
      return { pass: false, detail: String(error.message || error) };
    }
  };
  const live = () => {
    const test = createGame();
    test.start();
    return test;
  };
  return {
    "Phase and tick lifecycle": check(() => {
      const test = createGame();
      test.step(.02);
      if (test.tick !== 0 || PHASES[test.phase] !== "ready") return false;
      test.start();
      test.step(.02);
      test.pause();
      test.step(.02);
      if (test.tick !== 1 || PHASES[test.phase] !== "paused") return false;
      test.resume();
      test.step(.02);
      return test.tick === 2 && PHASES[test.phase] === "playing";
    }),
    "Flight bounds and auto-fire": check(() => {
      const test = live();
      test.move(-999, 9999);
      for (let i = 0; i < 60; i++) test.step(1 / 60);
      return test.player.x === FIELD.margin && test.player.z === FIELD.height - 29 && test.lasers.length > 2;
    }),
    "Handcrafted flight scheduling": check(() => {
      const test = live();
      for (let i = 0; i < 103; i++) test.step(1 / 60);
      return STAGES.length === 8 && test.wave === 1 && test.enemies.length === 2 && test.pending.length === 1;
    }),
    "Laser damage and combo score": check(() => {
      const test = live();
      const foe = { ...ENEMIES.scout, ship: "scout", lane: .5, index: 0, route: "line", x: 200, z: 300, hp: 1, time: 0, cooldown: 2, drop: "core" };
      test.enemies.push(foe);
      test.lasers.push({ x: 200, z: 304, vx: 0, vz: -560 });
      test.step(.016);
      return test.kills === 1 && test.score === 100 && test.combo === 1 && test.drops[0]?.kind === "core";
    }),
    "Core pickup and repair": check(() => {
      const test = live();
      test.player.hull--;
      for (const kind of ["core", "repair"]) test.drops.push({ x: test.player.x, z: test.player.z, kind, time: 0 });
      test.step(.016);
      return test.player.power === 2 && test.player.hull === PILOT.hull && test.drops.length === 0 && test.score === 300;
    }),
    "Damage and loss transition": check(() => {
      const test = live();
      test.player.hull = 1;
      test.plasma.push({ x: test.player.x, z: test.player.z, vx: 0, vz: 0, radius: 4 });
      test.step(.016);
      return test.player.hull === 0 && PHASES[test.phase] === "loss" && test.events.some(event => event.type === "loss");
    }),
    "Dreadnought victory and campaign progress": check(() => {
      const test = live();
      test.boss = { x: 200, z: -60, hp: 1, radius: 49, time: 0, cooldown: 2, flash: 0 };
      test.lasers.push({ x: 200, z: -62, vx: 0, vz: -560 });
      test.step(.016);
      const earned = test.score;
      return PHASES[test.phase] === "win" && earned >= 2500 && test.next()
        && test.stageIndex === 1 && test.score === earned && test.boss === null;
    }),
  };
}

window.__omGame = {
  getState() {
    const phase = PHASES[game.phase];
    return {
      selfId: "player-1",
      players: { "player-1": { connected: true, x: phase === "ready" ? 0 : game.player.x, z: phase === "ready" ? 0 : game.player.z } },
      phase,
      result: phase === "win" || phase === "loss" ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score || 0, level: game.stageIndex + 1, tick: game.tick,
      hull: game.player.hull, power: game.player.power, kills: game.kills || 0,
      combo: game.combo || 0, bestCombo: game.peakCombo || 0, wave: game.wave || 0,
      elapsed: game.elapsed || 0,
    };
  },
  sendAction: runAction,
  runSelfTests,
};

function updateStagePicker() {
  const { stageIndex } = game;
  stageSelect.value = String(stageIndex);
  byId("previous").disabled = stageIndex === 0;
  byId("next").disabled = stageIndex === STAGES.length - 1;
  byId("sector-count").textContent = String(stageIndex + 1).padStart(2, "0") + " / " + String(STAGES.length).padStart(2, "0");
  byId("briefing").textContent = STAGES[stageIndex].brief;
}

function updateInterface() {
  const phase = game.phase;
  const ready = phase === "title";
  const ended = phase === "victory" || phase === "gameover";
  const overlay = phase === "paused" || (ended && overlayDelay <= 0);
  const panel = byId("intermission");
  const reveal = overlay && panel.hidden;
  if (phase !== renderedPhase || overlay !== !panel.hidden) {
    byId("title-screen").hidden = !ready;
    byId("hud").hidden = ready;
    byId("weapon-status").hidden = ready;
    byId("footer-mark").hidden = !ready;
    byId("tools").hidden = phase !== "playing";
    panel.hidden = !overlay;
    if (ready && renderedPhase) byId("play").focus();
    if (phase === "playing" && renderedPhase === "paused") byId("pause").focus();
    renderedPhase = phase;
    if (overlay) {
      const victory = phase === "victory";
      const paused = phase === "paused";
      const final = victory && game.stageIndex === STAGES.length - 1;
      byId("result-label").textContent = paused ? "FLIGHT CONTROL" : victory ? "MISSION COMPLETE" : "SIGNAL LOST";
      byId("result-title").textContent = paused ? "Flight paused" : final ? "Fleet secured" : victory ? "Sector clear" : "Fighter down";
      byId("result-detail").textContent = paused ? STAGES[game.stageIndex].name
        : game.score.toLocaleString("en-US") + " points  ·  " + game.kills + " ships destroyed";
      const button = byId("continue");
      button.textContent = paused ? "RESUME" : final ? "PLAY AGAIN" : victory ? "NEXT SECTOR" : "RETRY SECTOR";
      if (reveal) button.focus({ preventScroll: true });
    }
  }
  if (ready) return;
  const stage = STAGES[game.stageIndex];
  const signature = [game.stageIndex, game.score, game.wave, game.player.hull, game.player.power, game.boss?.hp].join("|");
  if (signature === hudSignature) return;
  hudSignature = signature;
  byId("score").textContent = String(game.score).padStart(6, "0");
  byId("combat-sector").textContent = "SECTOR " + String(game.stageIndex + 1).padStart(2, "0");
  byId("wave").textContent = game.boss ? "BOSS" : "WAVE " + game.wave + "/" + stage.flights.length;
  byId("weapon").textContent = "MK " + String(game.player.power).padStart(2, "0");
  hull.setAttribute("aria-label", game.player.hull + " of " + PILOT.hull + " hull");
  [...hull.children].forEach((segment, i) => segment.classList.toggle("on", i < game.player.hull));
  byId("boss-meter").hidden = !game.boss;
  if (game.boss) byId("boss-fill").style.width = game.boss.hp / stage.hull * 100 + "%";
}

function drawSoundState() {
  sound.setAttribute("aria-pressed", String(muted));
  sound.setAttribute("aria-label", muted ? "Unmute sound" : "Mute sound");
  sound.title = muted ? "Unmute sound" : "Mute sound";
}

for (const [index, stage] of STAGES.entries()) stageSelect.add(new Option(stage.name, index));
for (let i = 0; i < PILOT.hull; i++) hull.append(document.createElement("i"));
updateStagePicker();
updateInterface();
drawSoundState();
if (muted) audio.setMuted(true);

byId("previous").addEventListener("click", () => runAction({ type: "select_stage", stage: game.stageIndex - 1 }));
byId("next").addEventListener("click", () => runAction({ type: "select_stage", stage: game.stageIndex + 1 }));
stageSelect.addEventListener("change", () => runAction({ type: "select_stage", stage: Number(stageSelect.value) }));
byId("play").addEventListener("click", () => runAction("start"));
byId("pause").addEventListener("click", () => runAction("pause"));
byId("return").addEventListener("click", () => runAction("title"));
byId("continue").addEventListener("click", () => {
  if (game.phase === "paused") runAction("resume");
  else if (game.phase === "victory" && game.stageIndex < STAGES.length - 1) runAction("next_level");
  else if (game.phase === "victory") {
    runAction("title");
    runAction({ type: "start", stage: 0 });
  } else runAction("restart");
});
sound.addEventListener("click", () => {
  muted = !muted;
  audio.setMuted(muted);
  drawSoundState();
  try { sdkStorage.setItem(STORAGE_SLOT, muted ? "off" : "on"); } catch {}
});

function fieldPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * FIELD.width / rect.width, z: (event.clientY - rect.top) * FIELD.height / rect.height };
}
canvas.addEventListener("pointerdown", (event) => {
  if (game.phase !== "playing" || pointer || event.button !== 0) return;
  event.preventDefault();
  const point = fieldPoint(event);
  pointer = { id: event.pointerId, dx: game.player.x - point.x, dz: game.player.z - point.z };
  game.aim = null;
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", (event) => {
  if (pointer?.id !== event.pointerId) return;
  const point = fieldPoint(event);
  game.move(point.x + pointer.dx, point.z + pointer.dz);
});
for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(event, (input) => {
    if (pointer?.id === input.pointerId) pointer = null;
  });
}

window.addEventListener("keydown", (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === "Escape" || key === "p") {
    if (event.repeat || !["playing", "paused"].includes(game.phase)) return;
    event.preventDefault();
    runAction(game.phase === "playing" ? "pause" : "resume");
  } else if (Object.hasOwn(MOVEMENT, key) && game.phase === "playing") {
    event.preventDefault();
    keys.add(key);
  }
});
window.addEventListener("keyup", (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const hadKey = keys.delete(key);
  if (hadKey && !keys.size) game.aim = null;
});
window.addEventListener("blur", () => {
  if (keys.size) game.aim = null;
  keys.clear();
  pointer = null;
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) runAction("pause");
});

function keyboardFlight(dt) {
  let x = 0;
  let z = 0;
  for (const key of keys) {
    x += MOVEMENT[key][0];
    z += MOVEMENT[key][1];
  }
  const length = Math.hypot(x, z) || 1;
  game.move(game.player.x + x / length * PILOT.speed * dt, game.player.z + z / length * PILOT.speed * dt);
}

let last;
function frame(now) {
  const dt = last === undefined ? 0 : clamp((now - last) / 1000, 0, .034);
  last = now;
  if (game.phase === "playing") {
    if (keys.size) keyboardFlight(dt);
    game.step(dt);
    for (const event of game.events) audio.play(event.type, game.player.power);
    renderer.consume(game.events);
    game.events.length = 0;
    if (game.phase === "playing") audio.tick(Boolean(game.boss), STAGES[game.stageIndex].tempo);
    else overlayDelay = .58;
  } else if (overlayDelay > 0) {
    overlayDelay -= dt;
  }
  updateInterface();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
renderer.resize();
new ResizeObserver(renderer.resize).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('star-fleet-war');
