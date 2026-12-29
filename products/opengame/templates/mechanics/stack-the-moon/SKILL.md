---
name: stack-the-moon
description: "Time a drop → keep the overlap or recover width with perfect drops → aim higher."
metadata:
  title: "Stack the Moon"
  title-zh: "叠叠月"
  category: "Timing and overlap stacking"
  players: "1"
  input: "Tap, click, or press Space to drop the moving stone."
  core-loop: "Time a drop → keep the overlap or recover width with perfect drops → aim higher."
  core-loop-zh: "卡时机落石 → 保留重叠部分或靠完美落点恢复宽度 → 继续叠高。"
  end-condition: "Zero overlap ends the run. The height goal is a milestone and stacking continues."
  end-condition-zh: "没有重叠就结束；达到目标层数后仍可继续叠。"
  tunable: "speed, width, perfect, goal"
  events: "stonePlaced, heightReached, stackEnded"
  source-game: "stack-the-moon"
  config: "references/settings.json"
---

# Stack the Moon

Tap, click, or press Space to drop the moving stone. Zero overlap ends the run. The height goal is a milestone and stacking continues.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
