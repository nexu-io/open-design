---
name: sky-runner
description: "Read an upcoming obstacle → switch lanes → collect bonuses and keep a shield until time runs out."
metadata:
  title: "Sky Runner"
  title-zh: "霓虹天际跑者"
  category: "Three-lane survival runner"
  players: "1"
  input: "Drag or touch left and right to change lanes."
  core-loop: "Read an upcoming obstacle → switch lanes → collect bonuses and keep a shield until time runs out."
  core-loop-zh: "看前方障碍 → 换车道 → 收集奖励并带着护盾跑到计时结束。"
  end-condition: "Survive until the timer expires. Spending the last shield takes priority over finishing."
  end-condition-zh: "撑到计时结束即可获胜；同一刻耗尽护盾则失败。"
  tunable: "time, speed, lives, spawn"
  events: "itemResolved, runEnded"
  source-game: "sky-runner"
  config: "references/settings.json"
---

# Sky Runner

Drag or touch left and right to change lanes. Survive until the timer expires. Spending the last shield takes priority over finishing.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
