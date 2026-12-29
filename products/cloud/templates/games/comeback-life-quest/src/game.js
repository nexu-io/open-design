import { RULES, STAGES, TASKS } from "./config.js";

const PID = "player-1";
const PHASE_NAMES = { title: "ready", victory: "win", gameover: "loss" };

export function createGame(emit = () => {}) {
  let state;
  let tick = 0;

  function reset(chapter, phase) {
    const stage = STAGES[chapter];
    state = {
      chapter, phase, cash: stage.seedCash, seconds: stage.seconds, rep: 0,
      served: 0, streak: 0, skill: 0, mistakes: 0, decision: null,
      choosing: false, rush: 0, x: 0,
    };
  }
  reset(0, "title");

  function view() {
    const stage = STAGES[state.chapter];
    return {
      ...state, stage, order: stage.queue[state.served % stage.queue.length],
      upgradeCost: stage.skillCost * (state.skill + 1),
      lookingGood: state.skill > 0 || state.streak >= RULES.streakBonusEvery,
    };
  }

  function finishIfReady() {
    const { stage, cash, rep, decision } = view();
    if (cash >= stage.cashGoal && rep >= stage.repGoal && decision) {
      state.phase = "victory";
      emit({ kind: "win" });
    }
  }

  function update(dt) {
    if (state.phase !== "playing" || state.choosing || !Number.isFinite(dt) || dt <= 0) return;
    tick += 1;
    const elapsed = Math.min(dt, RULES.maxDelta);
    state.seconds = Math.max(0, state.seconds - elapsed);
    state.rush = Math.max(0, state.rush - elapsed);
    if (state.seconds === 0) lose();
  }

  function lose() {
    state.phase = "gameover";
    emit({ kind: "loss" });
  }

  function work(task) {
    const lane = TASKS.findIndex(({ id }) => id === task);
    if (lane === -1) return false;
    state.x = lane - 1;
    const { stage, order } = view();
    if (lane !== order) {
      state.mistakes += 1;
      state.streak = 0;
      state.seconds = Math.max(0, state.seconds - RULES.mistakeSeconds);
      emit({ kind: "miss", lane, label: "Wrong order · −2 sec" });
      if (state.seconds === 0) lose();
      return true;
    }
    const rushed = state.rush > 0;
    state.served += 1;
    state.streak += 1;
    state.rush = stage.rush && state.served % stage.rush.every === 0 ? stage.rush.seconds : 0;
    const combo = state.streak % RULES.streakBonusEvery === 0;
    const earned = stage.pay + state.skill * RULES.skillBonus +
      (combo ? Math.ceil(stage.pay / 2) : 0) + (rushed ? Math.ceil(stage.pay * RULES.rushBonus) : 0);
    state.cash += earned;
    state.rep += 1 + (combo ? RULES.streakReputation : 0);
    emit({ kind: combo ? "combo" : "serve", lane, label: (rushed ? "RUSH " : "") + "+$" + earned, streak: state.streak });
    finishIfReady();
    return true;
  }

  function choose(action) {
    if (action === "cancel_decision") {
      state.choosing = false;
      return true;
    }
    const { stage, lookingGood } = view();
    let earned;
    if (action === "side_hustle") {
      earned = Math.ceil(stage.bonus / 3);
      state.rep += 3;
    } else if (action === "invest" && state.cash >= stage.stake) {
      earned = lookingGood ? stage.bonus : -Math.ceil(stage.stake / 3);
      state.rep += lookingGood ? 6 : 2;
    } else {
      return false;
    }
    state.choosing = false;
    state.decision = action;
    state.cash += earned;
    emit({ kind: earned > 0 ? "deal" : "miss", label: earned > 0 ? "+$" + earned : "−$" + -earned });
    finishIfReady();
    return true;
  }

  function sendAction(action) {
    const type = typeof action === "string" ? action : action?.type;
    if (typeof type !== "string") return false;
    const { chapter, phase, stage, choosing, upgradeCost } = view();
    switch (type) {
      case "start":
        if (phase !== "title") return false;
        reset(chapter, "playing");
        emit({ kind: "start" });
        return true;
      case "restart":
        reset(chapter, "playing");
        emit({ kind: "start" });
        return true;
      case "next_level":
        if (phase !== "victory" || chapter === STAGES.length - 1) return false;
        reset(chapter + 1, "playing");
        emit({ kind: "start" });
        return true;
      case "select_stage":
        if (phase !== "title" || !Number.isInteger(action?.chapter) || !STAGES[action.chapter - 1]) return false;
        reset(action.chapter - 1, "title");
        return true;
      case "title":
        reset(chapter, "title");
        return true;
      case "pause":
        if (phase !== "playing" || choosing) return false;
        state.phase = "paused";
        return true;
      case "resume":
        if (phase !== "paused") return false;
        state.phase = "playing";
        return true;
      default:
        if (phase !== "playing") return false;
    }

    if (choosing) return choose(type);
    if (type === "work") return work(action?.task);
    if (type?.startsWith("serve_")) return work(type.slice(6));
    if (type === "upgrade" && state.skill < RULES.skillLimit && state.cash >= upgradeCost) {
      state.skill += 1;
      state.cash -= upgradeCost;
      emit({ kind: "upgrade", label: "Skill " + state.skill });
      return true;
    }
    if (type === "decision" && !state.decision && state.served >= stage.unlockAt) {
      state.choosing = true;
      return true;
    }
    return false;
  }

  function getState() {
    const phase = PHASE_NAMES[state.phase] ?? state.phase;
    return {
      selfId: PID,
      players: { [PID]: { connected: true, x: state.x, z: 0 } },
      phase,
      result: phase === "win" || phase === "loss" ? phase : null,
    };
  }

  function getStats() {
    return {
      score: state.cash + state.rep * 10, level: state.chapter + 1, tick,
      cash: state.cash, reputation: state.rep, served: state.served, streak: state.streak,
      skill: state.skill, mistakes: state.mistakes, seconds: state.seconds, rush: state.rush, order: view().order,
    };
  }

  return { getState, getStats, sendAction, update, view };
}

export function runSelfTests() {
  const checks = {};
  const check = (name, detail, test) => {
    try { checks[name] = { pass: Boolean(test(createGame())), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  };
  const serve = (game) => game.sendAction({ type: "work", task: TASKS[game.view().order].id });

  check("readyContract", "A fresh game exposes one connected player and a ready phase.", (game) => {
    const { selfId, players, phase, result } = game.getState();
    return selfId === PID && players[PID].connected && phase === "ready" && result === null;
  });
  check("simulationTick", "Stats reads and paused frames leave tick untouched.", (game) => {
    game.update(.02);
    game.sendAction("start");
    game.update(.02);
    game.sendAction("pause");
    game.update(.02);
    const { tick } = game.getStats();
    return tick === 1 && game.getStats().tick === tick && game.sendAction("resume");
  });
  check("ordersAndCombo", "Matching orders pay out and build a streak; a mistake breaks it.", (game) => {
    game.sendAction("start");
    for (let i = 0; i < 3; i++) serve(game);
    const { reputation, cash, streak } = game.getStats();
    game.sendAction("serve_tea");
    return reputation === 4 && cash === 37 && streak === 3 && game.getStats().mistakes === 1 && game.getStats().streak === 0;
  });
  check("investment", "The first skill upgrade improves pay and makes the investment turn a profit.", (game) => {
    game.sendAction("start");
    for (let i = 0; i < 4; i++) serve(game);
    const upgraded = game.sendAction("upgrade");
    const beforeOrder = game.getStats().cash;
    serve(game);
    const improved = game.getStats().cash === beforeOrder + game.view().stage.pay + RULES.skillBonus;
    const opened = game.sendAction("decision");
    const before = game.getStats().cash;
    const invested = game.sendAction("invest");
    return upgraded && improved && opened && invested && game.getStats().cash === before + game.view().stage.bonus;
  });
  check("campaign", "All ten chapters can be cleared in sequence through the side-hustle path.", (game) => {
    game.sendAction("start");
    for (let i = 0; i < STAGES.length; i++) {
      for (let n = 0; n < game.view().stage.unlockAt; n++) serve(game);
      if (!game.sendAction("decision") || !game.sendAction("side_hustle")) return false;
      for (let n = 0; n < 35 && game.getState().phase === "playing"; n++) {
        serve(game);
        game.update(.05);
      }
      if (game.getState().result !== "win") return false;
      if (i < STAGES.length - 1 && !game.sendAction("next_level")) return false;
    }
    return game.getStats().level === STAGES.length && !game.sendAction("next_level");
  });
  check("rushBonus", "Rush orders pay extra before expiry and remain regular orders afterwards.", (game) => {
    game.sendAction({ type: "select_stage", chapter: 10 });
    game.sendAction("start");
    const { stage } = game.view();
    for (let i = 0; i < stage.rush.every; i++) serve(game);
    const before = game.getStats();
    serve(game);
    const rushed = game.getStats().cash - before.cash;
    for (let i = 1; i < stage.rush.every; i++) serve(game);
    for (let i = 0; i < 60; i++) game.update(.05);
    const expired = game.getStats();
    serve(game);
    return before.rush > 0 && rushed === stage.pay + Math.ceil(stage.pay * RULES.rushBonus) &&
      expired.rush === 0 && game.getStats().cash - expired.cash === stage.pay;
  });
  check("timeoutAndRestart", "Running out of time loses the shift and restart restores its opening values.", (game) => {
    game.sendAction({ type: "select_stage", chapter: 10 });
    game.sendAction("start");
    for (let i = 0; i < 900; i++) game.update(.05);
    const lost = game.getState().result === "loss" && !serve(game);
    game.sendAction("restart");
    return lost && game.getState().phase === "playing" && game.getStats().level === 10 && game.getStats().seconds === STAGES[9].seconds;
  });
  return checks;
}
