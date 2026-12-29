---
name: glyph-garden
description: "Swap neighbors → clear matching lines → refill and score cascades."
metadata:
  title: "Glyph Garden"
  title-zh: "符花庭园"
  category: "Move-limited match three"
  players: "1"
  input: "Select two adjacent glyphs by touch, pointer, or keyboard."
  core-loop: "Swap neighbors → clear matching lines → refill and score cascades."
  core-loop-zh: "交换相邻符花 → 消除连线 → 补花并结算连锁。"
  end-condition: "Reach the target after cascades settle or lose when valid moves run out."
  end-condition-zh: "连锁结算后达标获胜，步数耗尽且未达标则失败。"
  tunable: "moves, target, points"
  events: "swapResolved, cascadeScored, gardenEnded"
  source-game: "glyph-garden"
  config: "references/settings.json"
---

# Glyph Garden

Select two adjacent glyphs by touch, pointer, or keyboard. Reach the target after cascades settle or lose when valid moves run out.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
