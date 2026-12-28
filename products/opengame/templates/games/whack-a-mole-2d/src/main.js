import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, RULES, STAGES, WIDTH, burrows, exposure } from "./config.js";
import { Game, runSelfTests } from "./game.js";
import { MeadowAudio } from "./audio.js";
import { Renderer, paintGuide } from "./renderer.js";

const game = new Game();
window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

const ui = Object.fromEntries([
  "cabinet", "field", "menu", "stage", "play", "hud", "stage-name", "score", "target",
  "time", "clock", "combo", "fever", "fever-label", "pause", "sound", "result",
  "result-stage", "result-title", "result-copy", "continue", "replay", "stages",
].map(id => [id, document.getElementById(id)]));
const renderer = new Renderer(ui.field);
const audio = new MeadowAudio();
const compact = matchMedia("(max-aspect-ratio: 1/1)");
const number = new Intl.NumberFormat();
let timeDisplay = -1;
let lastPhase;

for (const [index, stage] of STAGES.entries()) {
  const option = new Option(String(index + 1).padStart(2, "0") + " · " + stage.name, index);
  ui.stage.add(option);
}
document.querySelectorAll("[data-target]").forEach(paintGuide);
ui.field.tabIndex = -1;

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function refresh() {
  const { phase, stage, level, score, remaining, combo, fever, feverCharge, bestCombo } = game;
  if (phase !== lastPhase) {
    ui.cabinet.dataset.phase = phase;
    ui.menu.hidden = phase !== "ready";
    ui.hud.hidden = phase !== "playing";
    ui.result.hidden = phase === "ready" || phase === "playing";
    lastPhase = phase;
  }
  if (phase === "ready") {
    ui.stage.value = level;
    return;
  }
  const stageName = "Stage " + (level + 1) + " · " + stage.name;
  if (phase === "playing") {
    const seconds = Math.ceil(remaining);
    if (seconds !== timeDisplay) {
      if (seconds <= 5 && seconds > 0 && timeDisplay > seconds) audio.play({ type: "hurry" });
      timeDisplay = seconds;
      setText(ui.time, seconds + "s");
    }
    setText(ui["stage-name"], stageName);
    setText(ui.score, number.format(score));
    setText(ui.target, number.format(stage.goal));
    setText(ui.combo, "Combo " + combo);
    setText(ui["fever-label"], fever > 0 ? "Fever ×2" : "Fever");
    ui.clock.value = remaining / stage.time;
    ui.fever.value = fever > 0 ? fever / RULES.feverSeconds : feverCharge / RULES.feverHits;
    ui.cabinet.classList.toggle("urgent", seconds <= 5);
    ui.cabinet.classList.toggle("fever", fever > 0);
    return;
  }

  const paused = phase === "paused";
  const lastStage = level === STAGES.length - 1;
  setText(ui["result-stage"], stageName);
  setText(ui["result-title"], paused ? "Paused" : phase === "loss" ? "Time’s up!" : lastStage ? "Finals cleared!" : "Stage cleared!");
  const points = number.format(score) + " / " + number.format(stage.goal) + " points";
  setText(ui["result-copy"], paused ? points : points + " · Best combo " + bestCombo);
  setText(ui.continue, paused ? "Resume" : phase === "loss" || lastStage ? "Play again" : "Next stage");
  ui.replay.hidden = phase === "loss" || (phase === "win" && lastStage);
}

function sendAction(action) {
  const type = typeof action === "string" ? action : action?.type;
  const level = action?.level;
  let accepted;
  switch (type) {
    case "start":
    case "restart": accepted = game.start(level ?? game.level); break;
    case "pause": accepted = game.pause(); break;
    case "resume": accepted = game.resume(); break;
    case "next_level": accepted = game.next(); break;
    case "select_stage": accepted = game.select(level); break;
    case "title": game.title(); accepted = true; break;
    case "tap":
    case "hit":
    case "whack":
    case "primary": {
      const index = action?.index ?? action?.hole ?? game.holes.findIndex(hole => exposure(hole.target) >= .3);
      accepted = game.hit(index);
      break;
    }
    default: return false;
  }
  if (!accepted) return false;
  if (type === "start" || type === "restart" || type === "next_level" || type === "title") {
    renderer.reset();
    timeDisplay = -1;
    if (type !== "title") audio.play({ type: "start" });
  }
  flushEffects();
  refresh();
  if (["tap", "hit", "whack", "primary"].includes(type) && game.phase === "loss") {
    ui.continue.focus({ preventScroll: true });
  }
  return true;
}

function flushEffects() {
  for (const event of game.drainEvents()) {
    renderer.effect(event);
    audio.play(event);
  }
}

function control(action) {
  audio.unlock();
  if (!sendAction(action)) return;
  if (game.phase === "playing") ui.field.focus({ preventScroll: true });
  else if (game.phase === "paused") ui.continue.focus({ preventScroll: true });
  else if (game.phase === "ready") ui.play.focus({ preventScroll: true });
}

ui.play.addEventListener("click", () => control("start"));
ui.stage.addEventListener("change", () => sendAction({ type: "select_stage", level: Number(ui.stage.value) }));
ui.pause.addEventListener("click", () => control("pause"));
ui.continue.addEventListener("click", () => control(
  game.phase === "paused" ? "resume" : game.phase === "win" && game.level < STAGES.length - 1 ? "next_level" : "restart"
));
ui.replay.addEventListener("click", () => control("restart"));
ui.stages.addEventListener("click", () => control("title"));
ui.sound.addEventListener("click", () => {
  audio.mute(audio.enabled);
  ui.sound.setAttribute("aria-pressed", String(audio.enabled));
  setText(ui.sound, audio.enabled ? "Sound on" : "Sound off");
});
ui.field.addEventListener("pointerdown", event => {
  if (event.button !== 0 || game.phase !== "playing") return;
  event.preventDefault();
  const box = ui.field.getBoundingClientRect();
  const x = (event.clientX - box.left) * WIDTH / box.width;
  const y = (event.clientY - box.top) * HEIGHT / box.height;
  const index = renderer.hitTest(x, y, game);
  if (index >= 0) {
    audio.unlock();
    sendAction({ type: "tap", index });
  }
});

window.addEventListener("keydown", event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === "Escape" && ["playing", "paused"].includes(game.phase)) {
    event.preventDefault();
    control(game.phase === "playing" ? "pause" : "resume");
  } else if (/^[1-9]$/.test(event.key) && game.phase === "playing") {
    event.preventDefault();
    audio.unlock();
    sendAction({ type: "hit", index: Number(event.key) - 1 });
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) sendAction("pause");
});

function resize() {
  renderer.resize(burrows(compact.matches));
  renderer.draw(game, 0);
}
new ResizeObserver(resize).observe(ui.field);
compact.addEventListener("change", resize);
resize();
refresh();

let previous = performance.now();
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  const wasPlaying = game.phase === "playing";
  game.step(dt);
  flushEffects();
  refresh();
  if (wasPlaying && (game.phase === "win" || game.phase === "loss") && !document.hidden) {
    ui.continue.focus({ preventScroll: true });
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('whack-a-mole-2d');
