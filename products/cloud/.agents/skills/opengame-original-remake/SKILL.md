---
name: opengame-original-remake
description: >-
  Thin entry router for OpenGame Clean-Room Original Remake: transforms a built-in template copy or reference genre into a detached, scratch-authored, store-ready original game backed by provenance.json and server-side compliance verification (`openmotion_game_compliance_audit` / `opendesign_verify(studio="game", verifier="compliance")`). Trigger when the user explicitly requests original remake, de-templating, IP/copyright audit, or commercial store submission on a built-in template copy. Do NOT trigger for casual non-commercial remixes, brand-new 0->1 scratch games, cover-only updates, or legal advice requests.
---

# OpenGame Clean-Room Original Remake (`opengame-original-remake`)

This Skill is a thin standalone entry point. The **single authoritative specification** lives at:
- Repository reference: [`skills/openmotion-game/references/game-original-remake.md`](../../../skills/openmotion-game/references/game-original-remake.md)
- MCP workflow resource: `openmotion://workflow/game/remake` (or `opendesign://workflow/game/remake` under Kernel v2)

## Routing & Execution Rules

1. **Read the canonical spec first:** Load `openmotion://workflow/game/remake` (or `skills/openmotion-game/references/game-original-remake.md`) before planning or writing code. Do not rely on memory or duplicate rules here.
2. **Respect trigger boundaries:**
   - Keep read-only copyright/risk Q&A read-only (optionally call read-only `openmotion_game_compliance_audit(id, triage=true)` / `opendesign_verify(studio="game", verifier="compliance", params={ triage: true })`).
   - Do not hijack casual non-commercial remixes or brand-new 0→1 scratch games.
   - On existing scratch games, run triage first: **Green** skips rewrite, **Yellow** patches store compliance surgically in place and calls `set_status("ready")`, **Red** warns with concrete reasons and detaches into a new project via `openmotion_game_create` / `opendesign_project_write(action="create", studio="game")`.
3. **Complete all 5 stages end-to-end inside Studio:** Use server-side `openmotion_game_compliance_audit` (Kernel v2: `opendesign_verify(studio="game", verifier="compliance")`) for audit + `fileDigests` + `COMMERCIAL_AUDIT.md`, write files via `openmotion_game_write_files` / `opendesign_file_write`, verify with `validate` + `playtest` + `capture_cover`, mark `ready`, and present the finished game.
4. **Honest framing:** Always present as **Clean-Room Original Remake (`原创商业重制`)** — never "copyright laundering / 洗版权" — and state clearly that automated checks are technical pre-submission aids, not legal advice.
