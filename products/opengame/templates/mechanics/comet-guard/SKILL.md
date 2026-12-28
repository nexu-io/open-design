---
name: comet-guard
description: "Intercept comets → protect the station and ship → recover one shield after the wave."
metadata:
  title: "Comet Guard"
  title-zh: "彗星守卫"
  category: "Orbital defense"
  players: "1"
  input: "Move with WASD or arrows. Hold Space to auto-aim and fire."
  core-loop: "Intercept comets → protect the station and ship → recover one shield after the wave."
  core-loop-zh: "拦截彗星 → 保护空间站和飞船 → 清空一波恢复一格护盾。"
  end-condition: "The run ends when the shared shield reaches zero."
  end-condition-zh: "共用护盾归零时结束。"
  tunable: "ship, fire, comet, spawn"
  events: "cometResolved, waveStarted"
  source-game: "comet-guard"
  config: "references/settings.json"
---

# Comet Guard

Move with WASD or arrows. Hold Space to auto-aim and fire. The run ends when the shared shield reaches zero.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
