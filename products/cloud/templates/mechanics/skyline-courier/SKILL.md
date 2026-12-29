---
name: skyline-courier
description: "Read the next roof → jump or wall kick → collect parcels and keep the delivery checkpoint."
metadata:
  title: "Skyline Courier"
  title-zh: "天际快递员"
  category: "Timed rooftop platforming"
  players: "1"
  input: "Move with A/D or arrows. Jump with Space and kick off walls."
  core-loop: "Read the next roof → jump or wall kick → collect parcels and keep the delivery checkpoint."
  core-loop-zh: "看下一段屋顶 → 起跳或蹬墙 → 取件并保留已送达的进度。"
  end-condition: "Deliver three parcels before the shift ends. A fall costs seven seconds and respawns the courier."
  end-condition-zh: "下班前送达三件包裹；坠落扣七秒并回到检查点。"
  tunable: "time, run, jump, gravity"
  events: "courierJumped, parcelDelivered, courierRespawned"
  source-game: "skyline-courier"
  config: "references/settings.json"
---

# Skyline Courier

Move with A/D or arrows. Jump with Space and kick off walls. Deliver three parcels before the shift ends. A fall costs seven seconds and respawns the courier.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
