---
name: slime-swell
description: "Choose food small enough to eat → increase volume → unlock bigger food and race rivals."
metadata:
  title: "Slime Swell"
  title-zh: "史莱姆膨胀城"
  category: "Timed growth race"
  players: "1"
  input: "Drag from the center to steer toward edible objects."
  core-loop: "Choose food small enough to eat → increase volume → unlock bigger food and race rivals."
  core-loop-zh: "挑吃得下的食物 → 增加体积 → 解锁更大的食物并比拼排名。"
  end-condition: "Finish first when time expires. Equal volume shares first place."
  end-condition-zh: "时间到时排名第一即胜，相同体积并列第一。"
  tunable: "time, speed, rival"
  events: "foodEaten, roundEnded"
  source-game: "slime-swell"
  config: "references/settings.json"
---

# Slime Swell

Drag from the center to steer toward edible objects. Finish first when time expires. Equal volume shares first place.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
