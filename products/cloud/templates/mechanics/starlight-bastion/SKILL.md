---
name: starlight-bastion
description: "Intercept enemies → clear a wave → spend the break on an upgrade for the next wave."
metadata:
  title: "Starlight Bastion"
  title-zh: "星辉堡垒"
  category: "Wave defense with upgrades"
  players: "1"
  input: "Move with WASD or arrows. Hold Space to auto-fire and choose upgrades between waves."
  core-loop: "Intercept enemies → clear a wave → spend the break on an upgrade for the next wave."
  core-loop-zh: "拦截敌人 → 清完一波 → 趁间歇升级，再迎下一波。"
  end-condition: "Repel five waves. Losing the player or the crystal ends the run early."
  end-condition-zh: "守住五波即可获胜，玩家或水晶血量归零则失败。"
  tunable: "move, fire, enemy, spawn"
  events: "upgradeChosen, crystalHit, defenseEnded"
  source-game: "starlight-bastion"
  config: "references/settings.json"
---

# Starlight Bastion

Move with WASD or arrows. Hold Space to auto-fire and choose upgrades between waves. Repel five waves. Losing the player or the crystal ends the run early.

Apply a [difficulty preset or edit individual numbers](references/settings.json). “Give me more room for mistakes” maps to the Chill preset. Use the [state, rules and event payloads](references/rules.json) to connect the mechanic to your game. The event names describe integration points for the host.

See the [source walkthrough](references/playthrough.md), [original template cover](assets/original.png), and [reuse notice](RIGHTS.md). Run `node scripts/resolve.mjs` to verify the [recorded cases](references/replays.json) using the [standalone resolver](scripts/resolve.mjs).
