import { INVESTMENTS, RULES, STAGES } from "./config.js";

const taskOrders = [[2, 0, 1], [1, 2, 0], [0, 2, 1]];
const clampTrust = (trust) => Math.min(RULES.maxTrust, Math.max(0, trust));

export function createGame(onChange = () => {}) {
  const fresh = (level, phase) => ({
    phase, level, cash: level ? STAGES[level].cash : RULES.startingCash,
    trust: RULES.startingTrust, tick: 0, step: "decision",
    task: 0, mistakes: 0, combo: 0, bestCombo: 0, deals: 0,
    feedback: "", outcome: "", failure: "", gain: 0, earned: 0,
  });
  let selected = 0;
  let state = fresh(0, "title");

  function update(event = "refresh", amount = 0) {
    onChange(state, { event, amount });
    return true;
  }

  function lose(reason) {
    state.phase = "gameover";
    state.failure = reason;
    return update("loss");
  }

  function choose(index) {
    const choice = STAGES[state.level].choices[index];
    if (state.step !== "decision" || !Number.isInteger(index) || !choice) return false;
    const [, outcome, share, trust] = choice;
    state.outcome = outcome;
    state.earned = Math.round(STAGES[state.level].payout * share);
    state.trust = clampTrust(state.trust + trust);
    if (!state.trust) return lose("The board pulled its support. Your comeback ends here.");
    state.step = "task";
    return update(trust < 0 ? "setback" : "decision", trust);
  }

  function completeTask(index) {
    if (state.step !== "task" || !Number.isInteger(index) || index < 0 || index >= STAGES[state.level].tasks.length) return false;
    if (index < state.task) return false;
    if (index !== state.task) {
      state.mistakes++;
      state.combo = 0;
      state.trust = clampTrust(state.trust - RULES.mistakeCost);
      if (!state.trust) return lose("Repeated mistakes cost you the board’s trust.");
      state.feedback = "Out of order. Start with the highlighted step.";
      return update("setback", -RULES.mistakeCost);
    }
    state.task++;
    state.combo++;
    state.bestCombo = Math.max(state.combo, state.bestCombo);
    state.feedback = "";
    if (state.task === STAGES[state.level].tasks.length) {
      state.cash += state.earned;
      state.deals++;
      state.step = "invest";
      return update("deal", state.earned);
    }
    return update("task", state.combo);
  }

  function investments() {
    const market = STAGES[state.level].market;
    return INVESTMENTS.map((investment) => {
      const { id, stake } = investment;
      const rate = id === "venture"
        ? (state.mistakes === 0 && state.trust >= RULES.ventureTrust ? market : RULES.ventureLoss)
        : id === "fund" ? market * RULES.fundMarketShare : 0;
      return { ...investment, amount: Math.round(state.cash * stake), rate };
    });
  }

  function invest(id) {
    if (state.step !== "invest") return false;
    const option = investments().find((entry) => entry.id === id);
    if (!option) return false;
    state.gain = Math.round(option.amount * option.rate);
    state.cash += state.gain;
    state.step = "review";
    return update(state.gain < 0 ? "setback" : "invest", state.gain);
  }

  function advance() {
    if (state.step !== "review") return false;
    if (state.level === STAGES.length - 1) {
      if (state.cash < RULES.goal) return lose("You kept the chair. Your stake fell short of the $1B target.");
      state.phase = "victory";
      return update("win", state.cash);
    }
    state.level++;
    state.step = "decision";
    state.task = 0;
    state.mistakes = 0;
    state.gain = 0;
    state.earned = 0;
    state.feedback = "";
    state.outcome = "";
    return update("promote");
  }

  function sendAction(input) {
    const { type, index, id, level } = typeof input === "string" ? { type: input } : (input ?? {});
    switch (type) {
      case "select_stage":
        if (state.phase !== "title" || !Number.isInteger(level) || !STAGES[level - 1]) return false;
        selected = level - 1;
        state = fresh(selected, "title");
        return update();
      case "start":
        if (state.phase !== "title") return false;
        state = fresh(selected, "playing");
        return update("start");
      case "restart":
        state = fresh(selected, "playing");
        return update("start");
      case "title":
        state = fresh(selected, "title");
        return update();
      case "pause":
        if (state.phase !== "playing") return false;
        state.phase = "paused";
        return update();
      case "resume":
        if (state.phase !== "paused") return false;
        state.phase = "playing";
        return update();
    }
    if (state.phase !== "playing") return false;
    switch (type) {
      case "choose": return choose(index);
      case "task": return completeTask(index);
      case "invest": return invest(id);
      case "next_level": return advance();
      default: return false;
    }
  }

  function step(dt) {
    if (state.phase === "playing" && dt > 0) state.tick++;
  }

  function getState() {
    const phase = { title: "ready", victory: "win", gameover: "loss" }[state.phase] ?? state.phase;
    return {
      selfId: "player-1",
      players: { "player-1": { connected: true, x: 0, z: 0 } },
      phase, result: phase === "win" || phase === "loss" ? phase : null,
    };
  }

  function getStats() {
    return {
      score: state.cash, wealth: state.cash, level: state.level + 1, trust: state.trust,
      combo: state.combo, bestCombo: state.bestCombo, deals: state.deals, tick: state.tick,
    };
  }

  function taskOrder() {
    const { tasks } = STAGES[state.level];
    const pattern = taskOrders[state.level % taskOrders.length];
    return tasks.length === pattern.length ? pattern : tasks.map((_, index) => tasks.length - 1 - index);
  }

  return { sendAction, step, getState, getStats, investments, taskOrder, read: () => state };
}

export function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try { results[name] = { pass: Boolean(test(createGame())), detail }; }
    catch (error) { results[name] = { pass: false, detail: String(error) }; }
  };
  const playDeal = (game, investment = "venture", preferredShare = 1) => {
    const { level } = game.read();
    const index = STAGES[level].choices.findIndex((choice) => choice[2] === preferredShare);
    game.sendAction({ type: "choose", index: index < 0 ? 0 : index });
    STAGES[level].tasks.forEach((_, index) => game.sendAction({ type: "task", index }));
    game.sendAction({ type: "invest", id: investment });
  };
  check("bridge", "Ready phase, player identity and starting stats.", (g) => {
    const s = g.getState();
    return s.phase === "ready" && s.result === null && s.players[s.selfId].connected && g.getStats().level === 1;
  });
  check("clock", "Only playing simulation steps advance the tick.", (g) => {
    g.step(0.02);
    if (g.getStats().tick !== 0) return false;
    g.sendAction("start");
    g.step(0.02);
    g.sendAction("pause");
    g.step(0.02);
    const frozen = g.getStats().tick === 1;
    g.sendAction("resume");
    g.step(0.02);
    return frozen && g.getStats().tick === 2;
  });
  check("tasks", "An out-of-order task lowers trust, and a finished deal credits cash once.", (g) => {
    g.sendAction("start");
    g.sendAction({ type: "choose", index: 0 });
    g.sendAction({ type: "task", index: 2 });
    const skipped = g.read().task === 0 && g.getStats().trust === clampTrust(RULES.startingTrust + STAGES[0].choices[0][3] - RULES.mistakeCost);
    for (let index = 0; index < 3; index++) g.sendAction({ type: "task", index });
    return skipped && !g.sendAction({ type: "task", index: 2 }) &&
      g.getStats().wealth === RULES.startingCash + STAGES[0].payout;
  });
  check("investments", "A clean deal earns a venture return and a missed task reverses it.", (g) => {
    g.sendAction("start");
    playDeal(g);
    const profitable = g.read().gain > 0;
    g.sendAction("restart");
    g.sendAction({ type: "choose", index: 0 });
    g.sendAction({ type: "task", index: 1 });
    for (let index = 0; index < 3; index++) g.sendAction({ type: "task", index });
    g.sendAction({ type: "invest", id: "venture" });
    return profitable && g.read().gain < 0;
  });
  check("checkpoint", "A selected chapter starts and restarts with its assigned funding.", (g) => {
    g.sendAction({ type: "select_stage", level: 6 });
    g.sendAction("start");
    playDeal(g);
    g.sendAction("next_level");
    const advanced = g.getStats().level === 7;
    g.sendAction("restart");
    return advanced && g.getStats().level === 6 && g.getStats().wealth === STAGES[5].cash && g.getStats().tick === 0;
  });
  check("campaign", "Ten strong deals can reach billionaire status.", (g) => {
    g.sendAction("start");
    for (const stage of STAGES) {
      playDeal(g);
      if (g.read().earned !== stage.payout || !g.sendAction("next_level")) return false;
    }
    return g.getState().result === "win" && g.getStats().wealth >= RULES.goal;
  });
  check("loss", "A shortfall at the last board vote yields a loss.", (g) => {
    g.sendAction({ type: "select_stage", level: STAGES.length });
    g.sendAction("start");
    playDeal(g, "reserve");
    g.sendAction("next_level");
    return g.getState().result === "loss";
  });
  return results;
}
