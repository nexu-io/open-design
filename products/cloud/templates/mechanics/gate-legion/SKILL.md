---
name: gate-legion
description: "Read two arithmetic gates → pick a side → carry the updated squad into the next gate."
metadata:
  title: "Arithmetic Gate Legion"
  title-zh: "算术门扩编"
  category: "Arithmetic route strategy"
  players: "1"
  input: "Drag left or right as each gate reaches the squad."
  core-loop: "Read two arithmetic gates → pick a side → carry the updated squad into the next gate."
  core-loop-zh: "看两道算式选边 → 带着新人数进下一门 → 终点拼兵力"
  end-condition: "Lose immediately at zero soldiers. Win if the squad outnumbers the enemy camp."
  end-condition-zh: "人数归零立刻失败；终点对撞有余兵获胜"
  tunable: "speed, army, foe"
  events: "gatePassed, clashEnded"
  source-game: "gate-legion"
  config: "references/settings.json"
---

# Arithmetic Gate Legion

Drag left or right as each gate reaches the squad. Lose immediately at zero soldiers. Win if the squad outnumbers the enemy camp.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.webp), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
