---
name: publish
description: >-
  Prepare, adapt, validate, and hand off playable games or web projects for external distribution channels: WeChat
  Minigame, Xiaohongshu Mini Tool, TapTap H5, CrazyGames, Playgama, SUD OpenPaaS Runtime 3, or public web publishing.
  Use ONLY when the user explicitly requests channel porting, store packaging, submission readiness, or public web
  publishing. Do NOT trigger during normal game/design creation unless publishing is requested.
---

# Cross-Channel Game & Web Publishing

Prepare channel-compliant ports, packaging checks, and submission handoffs while keeping the original playable browser build intact and keeping manual platform-console steps honestly with the user.

## 1. Non-negotiable publishing guardrails

1. **Explicit consent before public publication:** Never publish a game or web project to a public URL, workspace market, or external store unless the user explicitly requested publishing.
2. **Preserve the browser build:** Channel porting (such as WeChat Minigame or SUD OpenPaaS adapters) must never corrupt the working browser `index.html` build. Keep platform adapters cleanly isolated in their target output directory unless the channel explicitly consumes the shared web bundle.
3. **Honest handoff boundaries:** Clearly separate what was verified locally/in sandbox from manual portal steps the user must perform (signing, developer console upload, real-device QA, moderation submission). Never claim a portal check passed if the environment could not execute it.
4. **No unsolicited spend:** Channel prep (offline bundling, ES2017 checks, SDK wiring, submission checklist) requires zero paid generation unless the user explicitly requests new store artwork (route dedicated store covers through the `poster` skill).

## 2. Core workflow (80% path)

1. **Identify exact target channel(s):** Confirm which platform the user is targeting and read that channel's mandatory Tier-3 guide below before modifying any file.
2. **Inspect & verify the source build first:** Confirm the current game/web project runs cleanly, has zero external unverified CDN dependencies (critical for offline channels like WeChat & Xiaohongshu), and adheres to single-player/offline constraints where required.
3. **Apply channel-specific packaging & compliance checks:** Implement required adapter files, manifest/config fields, SDK hooks (only when requested), and asset/size limits strictly per the channel guide.
4. **Deliver actionable submission checklist:** Hand back the verified export/package status, any exact remaining manual steps (upload path, device QA, review notes), and any checks the current environment could not run.

## 3. Hard pre-read triggers for Tier-3 channel references (mandatory per target)

Read the exact matching channel guide **before modifying any files**:

| Target platform | Mandatory channel guide to read first |
| --- | --- |
| WeChat Minigame offline export, adapter & review checklist | [WeChat Minigame Port](references/wechat-minigame.md) |
| Xiaohongshu Mini Tool offline ES2017 build & Builder Hub | [Xiaohongshu Mini Tool](references/xiaohongshu-minitool.md) |
| TapTap H5 game packaging, store visuals & portal QA | [TapTap H5 Publish](references/taptap-h5.md) |
| CrazyGames Basic Launch or SDK v3 web portal submission | [CrazyGames Publish](references/crazygames.md) |
| Playgama Bridge v2 ZIP packaging & QA Tool handoff | [Playgama Publish](references/playgama.md) |
| SUD OpenPaaS Runtime 3 port (`openpaas-minigame/`) & PinK signing handoff | [SUD OpenPaaS Runtime 3](references/openpaas-runtime3.md) |
