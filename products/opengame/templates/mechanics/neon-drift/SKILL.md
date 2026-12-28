---
name: neon-drift
description: "Read traffic → steer into a gap or graze a car → spend recovered boost on distance."
metadata:
  title: "Neon Drift"
  title-zh: "霓虹漂移"
  category: "Traffic dodging and boost"
  players: "1"
  input: "Steer with Left and Right or A and D. Hold Up, W, or Space to boost."
  core-loop: "Read traffic → steer into a gap or graze a car → spend recovered boost on distance."
  core-loop-zh: "看车流 → 绕开或擦过来车 → 用回收的氮气多跑一段。"
  end-condition: "A vehicle collision ends the distance run."
  end-condition-zh: "撞车结束本次里程挑战。"
  tunable: "speed, traffic, steer, recharge"
  events: "trafficPassed, runEnded"
  source-game: "neon-drift"
  config: "references/settings.json"
---

# Neon Drift

Steer with Left and Right or A and D. Hold Up, W, or Space to boost. A vehicle collision ends the distance run.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
