---
name: lantern-hop
description: "Read the next roof → time a jump or air jump → land and regain both jumps."
metadata:
  title: "Lantern Hop"
  title-zh: "灯笼跳跃"
  category: "Double-jump rooftop runner"
  players: "1"
  input: "Tap or press Space to jump, hold to rise longer, then jump again in the air."
  core-loop: "Read the next roof → time a jump or air jump → land and regain both jumps."
  core-loop-zh: "看下一段屋顶 → 选择起跳和二段跳时机 → 落地恢复两次跳跃。"
  end-condition: "The endless run ends when the fox falls below the scene."
  end-condition-zh: "狐狸掉出画面后结束无尽跑酷。"
  tunable: "speed, jump, gravity, gap"
  events: "foxJumped, roofLanded, lanternCollected"
  source-game: "lantern-hop"
  config: "references/settings.json"
---

# Lantern Hop

Tap or press Space to jump, hold to rise longer, then jump again in the air. The endless run ends when the fox falls below the scene.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
