import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES, VIEW } from "./config.js";
import { SkiGame, clamp, rampLift, runSelfTests, snowLine } from "./game.js";
import { SkiRenderer } from "./renderer.js";
import { SkiAudio } from "./audio.js";

const game = new SkiGame();
const audio = new SkiAudio();

window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
});

const byId = id => document.getElementById(id);
const shell = byId("game");
const canvas = byId("scene");
const renderer = new SkiRenderer(canvas);
const title = byId("title");
const stage = byId("stage");
const note = byId("stage-note");
const hud = byId("hud");
const progress = byId("progress");
const danger = byId("danger");
const outcome = byId("outcome");
const outcomePrimary = byId("outcome-primary");
const pause = byId("pause");
const sound = byId("sound");
const distance = byId("distance");
const score = byId("score");
const DURATION = 1 / 60;
let accumulator = 0;
let previousTime;
let lastDistance;
let lastScore;
let lastPhase;
let outcomeAction;
let primaryPointer = null;
let spaceHeld = false;

stage.replaceChildren(...LEVELS.map(({ name }, index) => new Option(
  `${String(index + 1).padStart(2, "0")} · ${name}`, String(index),
)));

function sendAction(action) {
  const name = typeof action === "string" ? action : action?.type ?? action?.action;
  const oldPhase = game.phase;
  const accepted = name === "select_level" ? game.select(action.index) : game.action(name);
  if (!accepted) return false;
  if (["start", "restart", "next_level", "title", "select_level"].includes(name)) {
    renderer.reset();
    accumulator = 0;
  }
  if (game.phase !== oldPhase || name === "select_level" || name === "restart") {
    renderHud();
    if (game.phase === "playing" && document.activeElement?.matches("button, select")) {
      document.activeElement.blur();
    }
  }
  return true;
}

function updatePanels() {
  const { phase } = game;
  const changed = lastPhase !== undefined && lastPhase !== phase;
  lastPhase = phase;
  shell.dataset.phase = phase;
  title.hidden = phase !== "title";
  hud.hidden = phase === "title";
  pause.hidden = phase !== "playing";
  outcome.hidden = phase === "title" || phase === "playing";
  stage.value = game.levelIndex;
  note.textContent = game.level.note;
  byId("stage-number").textContent = String(game.levelIndex + 1).padStart(2, "0");
  if (phase === "title" && changed) byId("play").focus({ preventScroll: true });
  if (outcome.hidden) return;

  const stats = game.getStats();
  const finalCourse = game.levelIndex === LEVELS.length - 1;
  const messages = {
    paused: [game.level.name, "Paused", "Your run will pick up where you left off.", "RESUME", "resume"],
    victory: [finalCourse ? "CIRCUIT COMPLETE" : "STAGE CLEARED", "Clear tracks.",
      `${stats.score.toLocaleString()} points · ${stats.flips} clean backflips`,
      finalCourse ? "PLAY AGAIN" : "NEXT STAGE", finalCourse ? "restart" : "next_level"],
    gameover: ["AVALANCHE", "Snowed under.", `${stats.distance} m skied · ${stats.score.toLocaleString()} points`, "RETRY", "restart"],
  };
  const [kicker, heading, detail, primary, action] = messages[phase];
  byId("outcome-kicker").textContent = kicker;
  byId("outcome-title").textContent = heading;
  byId("outcome-detail").textContent = detail;
  outcomePrimary.textContent = primary;
  outcomeAction = action;
  if (changed) outcomePrimary.focus({ preventScroll: true });
}

function renderHud() {
  updatePanels();
  updateMeters();
}

function updateMeters() {
  if (game.phase === "title") return;
  const stats = game.getStats();
  if (lastDistance !== stats.distance) {
    distance.textContent = `${stats.distance} m`;
    lastDistance = stats.distance;
  }
  if (lastScore !== stats.score) {
    score.textContent = stats.score.toLocaleString();
    lastScore = stats.score;
  }
  progress.value = game.player.x / game.level.finish;
  danger.value = clamp((RULES.initialGap - game.gap) / (RULES.initialGap - RULES.caughtGap), 0, 1);
}

function startWithSound(action) {
  audio.unlock();
  sendAction(action);
}

byId("play").addEventListener("click", () => startWithSound("start"));
stage.addEventListener("change", () => sendAction({ type: "select_level", index: Number(stage.value) }));
outcomePrimary.addEventListener("click", () => startWithSound(outcomeAction));
byId("courses").addEventListener("click", () => sendAction("title"));
pause.addEventListener("click", () => sendAction("pause"));
sound.addEventListener("click", () => {
  const muted = audio.toggle();
  sound.setAttribute("aria-pressed", String(muted));
  sound.textContent = muted ? "Sound off" : "Sound on";
});

function syncHold() {
  sendAction(primaryPointer !== null || spaceHeld ? "hold" : "release");
}

shell.addEventListener("pointerdown", event => {
  if (event.button !== 0 || primaryPointer !== null || game.phase !== "playing" ||
      event.target.closest("button, select, label")) return;
  event.preventDefault();
  primaryPointer = event.pointerId;
  shell.setPointerCapture(event.pointerId);
  startWithSound("press");
});
for (const eventName of ["pointerup", "pointercancel", "lostpointercapture"]) {
  shell.addEventListener(eventName, event => {
    if (event.pointerId !== primaryPointer) return;
    primaryPointer = null;
    syncHold();
  });
}

window.addEventListener("keydown", event => {
  if (event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.code === "Escape" && (game.phase === "paused" || game.phase === "playing")) {
    event.preventDefault();
    sendAction(game.phase === "playing" ? "pause" : "resume");
    return;
  }
  if (event.code !== "Space" || event.target.closest?.("button, select")) return;
  if (game.phase === "title" || game.phase === "playing") {
    event.preventDefault();
    if (game.phase === "title") startWithSound("start");
    else {
      spaceHeld = true;
      startWithSound("press");
    }
  }
});
window.addEventListener("keyup", event => {
  if (event.code !== "Space" || !spaceHeld) return;
  spaceHeld = false;
  syncHold();
});
window.addEventListener("blur", () => {
  spaceHeld = false;
  primaryPointer = null;
  syncHold();
});
document.addEventListener("visibilitychange", () => {
  previousTime = undefined;
  accumulator = 0;
  if (document.hidden && game.phase === "playing") sendAction("pause");
});

function frame(time) {
  const dt = previousTime === undefined ? 0 : clamp((time - previousTime) / 1000, 0, .05);
  previousTime = time;
  if (game.phase === "playing") {
    accumulator += dt;
    while (accumulator >= DURATION && game.phase === "playing") {
      game.step(DURATION);
      accumulator -= DURATION;
      const { x, z, airborne } = game.player;
      const ground = snowLine(game.level, x) - (airborne ? z : rampLift(game.level, x));
      for (const event of game.events) {
        renderer.effects(event.type, VIEW.riderX, ground, event);
        audio.play(event.type);
      }
      game.events.length = 0;
    }
    if (lastPhase !== game.phase) updatePanels();
    updateMeters();
  } else {
    accumulator = 0;
  }
  renderer.draw(game, game.phase === "paused" ? 0 : dt);
  audio.mix(game);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderHud();
requestAnimationFrame(frame);
bootstrapGameSdk('snow-dash-runner');
