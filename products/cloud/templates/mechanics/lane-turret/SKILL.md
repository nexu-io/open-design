---
name: lane-turret
description: "Aim at incoming lanes → catch upgrade cards → strengthen the turret for the next wave."
metadata:
  title: "Three-Lane Turret Defense"
  title-zh: "三线炮台防守"
  category: "Lane defense"
  players: "1"
  input: "Drag horizontally to aim. Catch a card and tap one of three upgrades."
  core-loop: "Aim at incoming lanes → catch upgrade cards → strengthen the turret for the next wave."
  core-loop-zh: "瞄准来敌 → 接住升级卡 → 带着强化炮台守下一波"
  end-condition: "Win after clearing wave ten. Lose when the last life is gone."
  end-condition-zh: "守完十波获胜；生命归零立即失败"
  tunable: "lives, fire, enemy, spawn"
  events: "waveCleared, upgradeChosen, defenseEnded"
  source-game: "lane-turret"
  config: "references/settings.json"
---

# Three-Lane Turret Defense

Drag horizontally to aim. Catch a card and tap one of three upgrades. Win after clearing wave ten. Lose when the last life is gone.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.webp), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
