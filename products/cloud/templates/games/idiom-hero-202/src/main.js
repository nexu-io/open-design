import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { RULES } from "./config.js";
import { BOARDS, createGame, rankFor } from "./game.js";
import { createRenderer } from "./renderer.js";
import { createAudio } from "./audio.js";

const byId = id => document.getElementById(id);
const game = createGame();
const renderer = createRenderer(byId("scene"));
const audio = createAudio();
const root = byId("game");
const title = byId("title");
const stage = byId("stage");
const playfield = byId("playfield");
const controls = byId("board-controls");
const bank = byId("bank");
const overlay = byId("overlay");
const continueButton = byId("continue");
const storageSlot = "idiom-hero-202.v2";
const sound = byId("sound");
const hint = byId("hint");
let cellButtons = [];
let glyphButtons = [];
let feedback = "";
let best = {};
let muted = false;

try {
  const saved = JSON.parse(sdkStorage.getItem(storageSlot) || "{}");
  if (saved?.best && typeof saved.best === "object") {
    for (const [index, score] of Object.entries(saved.best)) {
      if (BOARDS[Number(index)] && Number.isFinite(score) && score > 0) best[index] = score;
    }
  }
  muted = saved?.muted === true;
} catch {
  // The game can run in a preview that blocks storage.
}

function persist() {
  try { sdkStorage.setItem(storageSlot, JSON.stringify({ best, muted })); } catch {}
}

function phaseName(phase) {
  return { title: "ready", victory: "win", gameover: "loss" }[phase] ?? phase;
}

function snapshot() {
  const state = game.state;
  const position = state.board?.cells.get(state.selected);
  const phase = phaseName(state.phase);
  return {
    selfId: "player-1",
    players: { "player-1": { connected: true, x: position?.col ?? 0, z: position?.row ?? 0 } },
    phase,
    result: phase === "win" || phase === "loss" ? phase : null,
  };
}

function stats() {
  const state = game.state;
  return {
    score: state.score, level: state.level + 1, tick: state.tick, seconds: state.seconds ?? 0,
    solved: state.complete?.size ?? 0, mistakes: state.mistakes ?? 0, combo: state.combo ?? 0,
    filled: state.filled?.size ?? 0, hints: state.hints ?? RULES.hints, clears: Object.keys(best).length,
  };
}

function runSelfTests() {
  const results = {};
  function check(name, detail, run) {
    try { results[name] = { pass: Boolean(run()), detail }; }
    catch (error) { results[name] = { pass: false, detail: error.message }; }
  }
  const trial = () => createGame(() => .37);
  const solve = test => {
    while (test.state.selected && test.state.phase === "playing") {
      const char = test.state.board.cells.get(test.state.selected).char;
      if (!test.act("choose", char)) break;
    }
  };

  check("connectedCrosswords", "Every board has matching, connected words and every word has a blank.", () =>
    BOARDS.every(board => {
      const visited = new Set([0]);
      for (const word of visited) {
        for (const id of board.words[word]) board.cells.get(id).words.forEach(index => visited.add(index));
      }
      return visited.size === board.words.length && board.words.every(word =>
        word.length === 4 && word.some(id => board.cells.get(id).blank));
    }));
  check("allStagesSolvable", "All ten stages clear through ordinary character placement.", () =>
    BOARDS.every((board, index) => {
      const test = trial();
      test.act("start", index);
      solve(test);
      return test.state.phase === "victory" && test.state.complete.size === board.words.length;
    }));
  check("scoringAndCombo", "Correct consecutive answers raise the combo and wrong choices reset it.", () => {
    const test = trial();
    test.act("start");
    const first = test.act("choose", "一");
    const second = test.act("choose", test.state.board.cells.get(test.state.selected).char);
    test.act("choose", "雨");
    return first.points === RULES.tileScore && second.points > first.points &&
      test.state.score === first.points + second.points && test.state.combo === 0;
  });
  check("mistakeLimit", "The fifth wrong answer ends the round and restart resets it.", () => {
    const test = trial();
    test.act("start");
    for (let i = 0; i < RULES.mistakes; i++) test.act("choose", "雨");
    const lost = test.state.phase === "gameover" && test.act("choose", "一") === null;
    test.act("restart");
    return lost && test.state.phase === "playing" && test.state.mistakes === 0 && test.state.filled.size === 0;
  });
  check("pauseAndTick", "Only the simulation step during play advances the tick.", () => {
    const test = trial();
    test.act("start");
    test.step(.02);
    test.act("pause");
    test.step(.02);
    const paused = test.state.tick === 1 && test.act("choose", "一") === null;
    test.act("resume");
    test.step(.02);
    return paused && test.state.tick === 2;
  });
  check("hints", "Hints fill the selected blank, spend their allowance, and earn no placement points.", () => {
    const test = trial();
    test.act("start");
    for (let i = 0; i < RULES.hints; i++) test.act("hint");
    return test.state.filled.size === RULES.hints && test.state.score === 0 &&
      test.state.hints === 0 && test.act("hint") === null;
  });
  check("campaignProgression", "A clear unlocks the next stage and the final board ends the route.", () => {
    const test = trial();
    test.act("start");
    const locked = test.act("next_level") === null;
    solve(test);
    test.act("next_level");
    const advanced = test.state.level === 1 && test.state.phase === "playing" && test.state.tick === 0;
    test.act("start", BOARDS.length - 1);
    solve(test);
    return locked && advanced && test.act("next_level") === null;
  });
  return results;
}

function relativeRect(element) {
  const origin = root.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  return { x: rect.x - origin.x, y: rect.y - origin.y, width: rect.width, height: rect.height };
}

function layout() {
  renderer.layout(relativeRect(byId("board")), relativeRect(byId("hero-art")),
    relativeRect(playfield), relativeRect(title), game.state);
  for (const { cell, button } of cellButtons) {
    const rect = renderer.tileRect(cell);
    if (!rect) continue;
    Object.assign(button.style, {
      left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.size}px`, height: `${rect.size}px`,
    });
  }
}

function rebuild(state) {
  cellButtons = state.board.blanks.map(cell => {
    const button = document.createElement("button");
    button.className = "cell-target";
    button.dataset.cell = cell.id;
    return { cell, button };
  });
  glyphButtons = state.bank.map(char => {
    const button = document.createElement("button");
    button.className = "glyph";
    button.dataset.char = char;
    button.textContent = char;
    return { char, button };
  });
  controls.replaceChildren(...cellButtons.map(entry => entry.button));
  bank.replaceChildren(...glyphButtons.map(entry => entry.button));
}

function update() {
  const state = game.state;
  const atTitle = state.phase === "title";
  const modal = !atTitle && state.phase !== "playing";
  title.hidden = !atTitle;
  playfield.hidden = atTitle;
  playfield.inert = modal;
  overlay.hidden = !modal;
  if (atTitle) {
    stage.value = String(state.level + 1);
    const clears = Object.keys(best).length;
    byId("progress").textContent = `${rankFor(clears)} · 已通关 ${clears} / ${BOARDS.length}`;
    return;
  }

  byId("chapter").textContent = `第 ${String(state.level + 1).padStart(2, "0")} 关`;
  byId("level-name").textContent = state.board.name;
  byId("score").textContent = state.score.toLocaleString("zh-CN");
  byId("phrases").textContent = `成语 ${state.complete.size} / ${state.board.words.length}`;
  byId("resolve").textContent = `容错 ${RULES.mistakes - state.mistakes} / ${RULES.mistakes}`;
  byId("meter-fill").style.width = `${state.complete.size / state.board.words.length * 100}%`;
  const selected = state.board.cells.get(state.selected);
  byId("instruction").textContent = feedback || (selected?.words.length > 1 ?
    "交叉字 · 同时补全两条成语" : "点空格，再选汉字");
  byId("hint-count").textContent = String(state.hints);
  hint.disabled = !state.hints;
  sound.textContent = muted ? "声音：关" : "声音：开";
  sound.setAttribute("aria-pressed", String(!muted));
  for (const { cell, button } of cellButtons) {
    const filled = state.filled.has(cell.id);
    const patterns = cell.words.map(index => state.board.words[index].map(id => {
      const tile = state.board.cells.get(id);
      return tile.blank && !state.filled.has(id) ? "空" : tile.char;
    }).join(""));
    button.setAttribute("aria-label", `第 ${cell.row + 1} 行第 ${cell.col + 1} 列，${patterns.join("，")}`);
    button.setAttribute("aria-pressed", String(cell === selected));
    button.disabled = filled;
  }
  for (const { char, button } of glyphButtons) button.disabled = !game.available(char);

  if (modal) {
    const paused = state.phase === "paused";
    const won = state.phase === "victory";
    const final = state.level === BOARDS.length - 1;
    byId("result-seal").textContent = paused ? "歇" : won ? "胜" : "再";
    byId("result-title").textContent = paused ? "暂歇片刻" : won ? final ? "宗师试炼通过" : "闯关成功" : "再试一局";
    byId("result-copy").textContent = paused ? "棋局保留，随时回来继续。" : won
      ? `得分 ${state.score.toLocaleString("zh-CN")} · 称号 ${rankFor(Object.keys(best).length)}`
      : "本局容错已用完。交叉字可以同时补全两条成语。";
    continueButton.textContent = paused ? "继续闯关" : won && !final ? "下一关" : "重玩本关";
    continueButton.dataset.action = paused ? "resume" : won && !final ? "next_level" : "restart";
  }
}

function sendAction(action) {
  const input = typeof action === "string" ? { type: action } : action;
  if (!input || typeof input.type !== "string") return false;
  const previous = game.state;
  const { type } = input;
  let payload;
  if (type === "start" || type === "stage") {
    const level = input.level;
    if (level !== undefined && (!Number.isInteger(level) || level < 1 || level > BOARDS.length)) return false;
    payload = level === undefined ? previous.level : level - 1;
  }
  if (type === "select") payload = input.id ?? `${input.col},${input.row}`;
  if (type === "choose") payload = input.char;
  const event = game.act(type, payload);
  if (!event) return false;
  const state = game.state;
  if (event.type === "start" || type === "title") renderer.reset();
  else renderer.effect(event, state);
  audio.cue(event);
  if (state !== previous && state.phase === "playing") rebuild(state);
  feedback = event.type === "wrong" ? "这个字不合适，再试试" : event.hinted ? "锦囊已补上一个字" : "";
  if (state.phase === "victory" && state.score > (best[state.level] || 0)) {
    best[state.level] = state.score;
    persist();
  }
  update();
  if (state !== previous) layout();
  if (!overlay.hidden) continueButton.focus({ preventScroll: true });
  if (type === "resume" || event.type === "start") byId("pause").focus({ preventScroll: true });
  if (type === "title") byId("start").focus({ preventScroll: true });
  return true;
}

window.__omGame = { getState: snapshot, getStats: stats, sendAction, runSelfTests };

stage.replaceChildren(...BOARDS.map((board, index) =>
  new Option(`${String(index + 1).padStart(2, "0")} · ${board.name}`, index + 1)));
stage.addEventListener("change", () => sendAction({ type: "stage", level: Number(stage.value) }));
byId("start").addEventListener("click", () => sendAction("start"));
byId("pause").addEventListener("click", () => sendAction("pause"));
hint.addEventListener("click", () => sendAction("hint"));
continueButton.addEventListener("click", () => sendAction(continueButton.dataset.action));
byId("home").addEventListener("click", () => sendAction("title"));
sound.addEventListener("click", () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  persist();
  update();
});
controls.addEventListener("click", event => {
  if (event.target.dataset.cell) sendAction({ type: "select", id: event.target.dataset.cell });
});
bank.addEventListener("click", event => {
  if (event.target.dataset.char) sendAction({ type: "choose", char: event.target.dataset.char });
});
audio.setMuted(muted);
root.addEventListener("pointerdown", () => audio.unlock(), { passive: true });
root.addEventListener("keydown", event => {
  audio.unlock();
  if (event.key === "Escape") {
    if (game.state.phase === "playing") sendAction("pause");
    else if (game.state.phase === "paused") sendAction("resume");
  }
  if (event.key === "Tab" && !overlay.hidden) {
    const home = byId("home");
    if (event.shiftKey && document.activeElement === continueButton) {
      event.preventDefault();
      home.focus();
    } else if (!event.shiftKey && document.activeElement === home) {
      event.preventDefault();
      continueButton.focus();
    }
  }
});

function resize() {
  renderer.resize();
  layout();
}
window.addEventListener("resize", resize);
new ResizeObserver(layout).observe(byId("board"));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) sendAction("pause");
});
update();
resize();

let last = performance.now();
function frame(now) {
  const dt = Math.min(RULES.maxDelta, Math.max(0, (now - last) / 1000));
  last = now;
  game.step(dt);
  renderer.draw(game.state, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('idiom-hero-202');
