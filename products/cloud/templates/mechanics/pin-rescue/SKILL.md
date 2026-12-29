---
name: pin-rescue
description: "Pull water and lava pins → cool the lava → release all ten coins."
metadata:
  title: "Pin Rescue"
  title-zh: "熔金拔针"
  category: "Pin-order physics puzzle"
  players: "1"
  input: "Tap or click pins to release water, lava, and gold."
  core-loop: "Pull water and lava pins → cool the lava → release all ten coins."
  core-loop-zh: "拔出水针和熔岩针 → 冷却熔岩 → 送下全部十枚金币。"
  end-condition: "Deliver all ten coins in each of five vaults. Timeout or a burned coin loses."
  end-condition-zh: "五关都要送达十枚金币；超时或烧毁金币即失败。"
  tunable: "time, fall, lava"
  events: "lavaCooled, coinDelivered, vaultEnded"
  source-game: "pin-rescue"
  config: "references/settings.json"
---

# Pin Rescue

Tap or click pins to release water, lava, and gold. Deliver all ten coins in each of five vaults. Timeout or a burned coin loses.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
