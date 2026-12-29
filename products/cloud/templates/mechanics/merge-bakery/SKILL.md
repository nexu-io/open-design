---
name: merge-bakery
description: "Bake dough → merge matching pastries → serve orders to reach your sales goal."
metadata:
  title: "Merge Bakery"
  title-zh: "合成小烘焙"
  category: "Order-driven merge"
  players: "1"
  input: "Tap the oven. Drag matching pastries together and serve the requested item."
  core-loop: "Bake dough → merge matching pastries → serve orders to reach your sales goal."
  core-loop-zh: "烤面团 → 合成相同点心 → 交订单赚到目标营业额"
  end-condition: "Reach the sales goal to win. The round ends when time runs out."
  end-condition-zh: "营业额达到目标即获胜；到时未达标即失败"
  tunable: "time, goal, cooldown"
  events: "pastryMerged, orderServed, roundEnded"
  source-game: "merge-bakery"
  config: "references/settings.json"
---

# Merge Bakery

Tap the oven. Drag matching pastries together and serve the requested item. Reach the sales goal to win. The round ends when time runs out.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.webp), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
