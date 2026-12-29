import { bootstrapGameSdk } from './sdk.js';
import { FIELD, RULES, STAGES } from "./config.js";
import { Arena, runArenaTests } from "./game.js";
import { ArenaRenderer } from "./renderer.js";
import { ArenaAudio } from "./audio.js";

const game = new Arena();
const audio = new ArenaAudio();
const byId = (id) => document.getElementById(id);
const canvas = byId("arena");
const renderer = new ArenaRenderer(canvas);
const title = byId("title-screen");
const hud = byId("hud");
const stageSelect = byId("stage-select");
const modeSelect = byId("mode-select");
const dash = byId("dash");
const mute = byId("mute");
const overlay = byId("overlay");
const overlayPrimary = byId("overlay-primary");
const progress = byId("round-progress");
const health = byId("health");
const ringStatus = byId("ring-status");
const directions = new Map([
  ["ArrowUp", [0, -1]], ["KeyW", [0, -1]],
  ["ArrowDown", [0, 1]], ["KeyS", [0, 1]],
  ["ArrowLeft", [-1, 0]], ["KeyA", [-1, 0]],
  ["ArrowRight", [1, 0]], ["KeyD", [1, 0]],
]);

let stick = null;
let dashPointer = null;
let dashKey = false;
let accumulator = 0;
let overlayAction = "resume";
let lastStatus;
let lastHud = {};
const keys = new Set();

function clearInput() {
  if (stick && canvas.hasPointerCapture(stick.id)) canvas.releasePointerCapture(stick.id);
  if (dashPointer !== null && dash.hasPointerCapture(dashPointer)) dash.releasePointerCapture(dashPointer);
  stick = null;
  dashPointer = null;
  dashKey = false;
  keys.clear();
  game.steer(0, 0);
  game.setDash(false);
}

function setText(id, value) {
  const node = byId(id);
  if (node.textContent !== value) node.textContent = value;
}

function showState() {
  if (lastStatus === game.status) return;
  const previous = lastStatus;
  lastStatus = game.status;
  const state = game.status;
  title.hidden = state !== "title";
  hud.hidden = state === "title";
  overlay.hidden = state === "title" || state === "playing";
  hud.inert = !overlay.hidden;
  mute.inert = !overlay.hidden;
  if (overlay.hidden) {
    if (state === "title" && previous) byId("play").focus({ preventScroll: true });
    if (state === "playing" && previous === "paused") byId("pause").focus({ preventScroll: true });
    return;
  }
  const finale = game.selectedStage === STAGES.length - 1;
  const messages = {
    paused: ["Round " + (game.selectedStage + 1), "Paused", STAGES[game.selectedStage].name, "Resume", "resume"],
    gameover: ["Round " + (game.selectedStage + 1), "Fallen in battle", "Score " + game.score.toLocaleString(), "Try again", "restart"],
    victory: [
      finale ? "Final round" : "Round " + (game.selectedStage + 1),
      finale ? "Arena champion" : "Round clear",
      game.score.toLocaleString() + " points · " + game.kills + " rivals defeated",
      finale ? "Play again" : "Next round", finale ? "title" : "next_level",
    ],
  };
  const [kicker, heading, detail, button, action] = messages[state];
  setText("overlay-kicker", kicker);
  setText("overlay-title", heading);
  setText("overlay-detail", detail);
  overlayPrimary.firstElementChild.textContent = button;
  overlayAction = action;
  byId("overlay-restart").hidden = state !== "paused";
  byId("overlay-menu").hidden = state === "victory" && finale;
  overlayPrimary.focus({ preventScroll: true });
}

function showHud() {
  if (game.status === "title") return;
  const stats = game.getStats();
  if (lastHud.level !== stats.level) {
    setText("round-count", "Round " + String(stats.level).padStart(2, "0") + " / " + STAGES.length);
    setText("round-name", STAGES[stats.level - 1].name);
    for (const [index, mark] of [...progress.children].entries()) mark.classList.toggle("active", index < stats.level);
  }
  if (lastHud.score !== stats.score) setText("score", stats.score.toLocaleString());
  if (lastHud.maxHealth !== stats.maxHealth) {
    health.replaceChildren(...Array.from({ length: stats.maxHealth }, () => document.createElement("i")));
    health.setAttribute("aria-valuemax", stats.maxHealth);
  }
  if (lastHud.health !== stats.health || lastHud.maxHealth !== stats.maxHealth) {
    health.setAttribute("aria-valuenow", stats.health);
    for (const [index, mark] of [...health.children].entries()) mark.classList.toggle("lit", index < stats.health);
  }
  if (lastHud.blades !== stats.blades) setText("blades", stats.blades + " blades");
  if (lastHud.rivals !== stats.rivals) setText("rivals", stats.rivals + (stats.rivals === 1 ? " rival" : " rivals"));
  const outside = game.player.burn > 0;
  const lock = Math.max(0, RULES.ringGrace - stats.elapsed);
  const ringLabel = outside ? "Return to the ring" : lock ? "Ring closes in " + lock : "Stay inside the ring";
  if (ringStatus.textContent !== ringLabel) ringStatus.textContent = ringLabel;
  ringStatus.classList.toggle("danger", outside);
  const wait = Math.max(0, game.player.cooldown);
  setText("dash-status", wait ? (Math.ceil(wait * 10) / 10).toFixed(1) + "s" : "Ready");
  dash.style.setProperty("--dash-charge", (100 * Math.max(0, 1 - wait / RULES.dashCooldown)).toFixed(1) + "%");
  lastHud = stats;
}

function sendAction(raw) {
  const action = typeof raw === "string" ? raw : raw?.type ?? raw?.action;
  switch (action) {
    case "move":
    case "steer":
      return game.steer(raw?.x ?? raw?.dx, raw?.y ?? raw?.dy);
    case "stop":
      return game.steer(0, 0);
    case "dash":
      if (raw?.held === true) return game.setDash(true);
      if (raw?.held === false) return game.setDash(false);
      if (!game.setDash(true)) return false;
      game.setDash(false);
      return true;
    case "dash_start":
      return game.setDash(true);
    case "dash_end":
      return game.setDash(false);
    case "select_stage": {
      const selected = game.select(Number(raw.level) - 1);
      if (selected) stageSelect.value = String(game.selectedStage);
      return selected;
    }
    case "select_mode": {
      const selected = game.select(game.selectedStage, raw.mode);
      if (selected) modeSelect.value = game.mode;
      return selected;
    }
    case "mute": {
      const muted = audio.toggle();
      mute.setAttribute("aria-pressed", String(muted));
      mute.setAttribute("aria-label", muted ? "Unmute sound" : "Mute sound");
      setText("sound-label", muted ? "Sound off" : "Sound on");
      return true;
    }
    default:
      if (!game.transition(action)) return false;
      clearInput();
      accumulator = 0;
      if (action !== "pause" && action !== "resume") renderer.reset();
      if (action === "start" || action === "restart" || action === "next_level") audio.play("start");
      stageSelect.value = String(game.selectedStage);
      showState();
      showHud();
      return true;
  }
}

// The host can use the bridge as soon as this module evaluates.

let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.status),
  getStats: () => ({ ...(game.getStats()), tick: ++__omTick }),
  sendAction,
  runSelfTests: runArenaTests,
};

STAGES.forEach((stage, index) => stageSelect.add(new Option(String(index + 1).padStart(2, "0") + " · " + stage.name, String(index))));
STAGES.forEach(() => progress.appendChild(document.createElement("i")));
stageSelect.addEventListener("change", () => sendAction({ type: "select_stage", level: Number(stageSelect.value) + 1 }));
modeSelect.addEventListener("change", () => sendAction({ type: "select_mode", mode: modeSelect.value }));
for (const [id, action] of Object.entries({ play: "start", mute: "mute", pause: "pause", "overlay-restart": "restart", "overlay-menu": "title" })) {
  byId(id).addEventListener("click", () => {
    if (action !== "mute") audio.unlock();
    sendAction(action);
  });
}
overlayPrimary.addEventListener("click", () => {
  audio.unlock();
  sendAction(overlayAction);
});

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * FIELD.width / rect.width, y: (event.clientY - rect.top) * FIELD.height / rect.height };
}

function updateSteering() {
  if (stick) {
    game.steer(stick.dx, stick.dy);
    return;
  }
  let x = 0;
  let y = 0;
  for (const key of keys) {
    const [dx, dy] = directions.get(key);
    x += dx;
    y += dy;
  }
  game.steer(x, y);
}

canvas.addEventListener("pointerdown", (event) => {
  if (game.status !== "playing" || stick || event.button !== 0) return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  stick = { ...pointerPosition(event), id: event.pointerId, dx: 0, dy: 0 };
  updateSteering();
});
canvas.addEventListener("pointermove", (event) => {
  if (stick?.id !== event.pointerId) return;
  const point = pointerPosition(event);
  const dx = point.x - stick.x;
  const dy = point.y - stick.y;
  const length = Math.max(32, Math.hypot(dx, dy));
  stick.dx = dx / length;
  stick.dy = dy / length;
  updateSteering();
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(type, (event) => {
    if (stick?.id !== event.pointerId) return;
    stick = null;
    updateSteering();
  });
  dash.addEventListener(type, (event) => {
    if (dashPointer !== event.pointerId) return;
    dashPointer = null;
    game.setDash(dashKey);
  });
}
dash.addEventListener("pointerdown", (event) => {
  if (game.status !== "playing" || event.button !== 0 || dashPointer !== null) return;
  audio.unlock();
  dash.setPointerCapture(event.pointerId);
  dashPointer = event.pointerId;
  game.setDash(true);
});
dash.addEventListener("click", (event) => {
  if (event.detail === 0 && !dashKey) {
    audio.unlock();
    sendAction("dash");
  }
});

window.addEventListener("keydown", (event) => {
  if (!overlay.hidden && event.key === "Tab") {
    const buttons = [...overlay.querySelectorAll("button")].filter((button) => !button.hidden);
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
    return;
  }
  if (event.code === "Escape" && !event.repeat && ["playing", "paused"].includes(game.status)) {
    event.preventDefault();
    sendAction(game.status === "playing" ? "pause" : "resume");
    return;
  }
  if (game.status !== "playing") return;
  if (directions.has(event.code)) {
    event.preventDefault();
    keys.add(event.code);
    updateSteering();
  } else if (event.code === "Space" && (event.target.tagName !== "BUTTON" || event.target === dash)) {
    event.preventDefault();
    if (!event.repeat) {
      audio.unlock();
      dashKey = true;
      game.setDash(true);
    }
  }
});
window.addEventListener("keyup", (event) => {
  if (keys.delete(event.code)) updateSteering();
  if (event.code === "Space" && dashKey) {
    event.preventDefault();
    dashKey = false;
    game.setDash(dashPointer !== null);
  }
});
window.addEventListener("blur", clearInput);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && game.status === "playing") sendAction("pause");
});

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
showState();
renderer.draw(game, 0, stick);

let lastTime;
function frame(now) {
  const dt = Math.min(RULES.maxFrameTime, Math.max(0, (now - (lastTime ?? now)) / 1000));
  lastTime = now;
  if (game.status === "playing") {
    accumulator += dt;
    while (accumulator >= RULES.simulationStep) {
      game.update(RULES.simulationStep);
      accumulator -= RULES.simulationStep;
    }
  }
  for (const event of game.events.splice(0)) {
    renderer.addEvent(event);
    audio.play(event.type, event.player);
  }
  if (lastStatus === "playing" && game.status !== "playing") clearInput();
  showState();
  showHud();
  renderer.draw(game, dt, stick);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('blade-clash-arena');
