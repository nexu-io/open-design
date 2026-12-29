---
name: tidebreaker
description: "Line up the next gate → pass it for extra time or jump a hazard → reach the last checkpoint."
metadata:
  title: "Tidebreaker"
  title-zh: "破潮者"
  category: "Timed checkpoint boating"
  players: "1"
  input: "Steer left or right, accelerate or brake, and press Space to jump."
  core-loop: "Line up the next gate → pass it for extra time or jump a hazard → reach the last checkpoint."
  core-loop-zh: "对准下一道门 → 过门加时间或跳过障碍 → 冲到最后一道检查点。"
  end-condition: "Reach the eighth gate with at least six passes. Hull or time can run out before the finish."
  end-condition-zh: "到第八道门时至少过六道；途中船体或时间耗尽会失败。"
  tunable: "time, speed, steer"
  events: "gateCrossed, hazardCrossed, courseEnded"
  source-game: "tidebreaker"
  config: "references/settings.json"
---

# Tidebreaker

Steer left or right, accelerate or brake, and press Space to jump. Reach the eighth gate with at least six passes. Hull or time can run out before the finish.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
