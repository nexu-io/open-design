---
name: style-verify
description: |
  Verify a generated UI artifact against the active design system (DESIGN.md + tokens.css)
  and universal craft rules before shipping. Produces a severity-ranked finding table with
  file/line evidence, rule source, and a concrete fix. Does not redesign the artifact.
triggers:
  - "verify style"
  - "style audit"
  - "design system check"
  - "token drift"
  - "check against design system"
  - "设计系统校验"
  - "样式检查"
od:
  mode: utility
  surface: web
  scenario: qa
  category: quality
  preview:
    type: markdown
  design_system:
    requires: true
  craft:
    requires:
      - color
      - typography
      - anti-ai-slop
      - accessibility-baseline
  critique:
    policy: opt-out
  example_prompt: "Verify index.html against the active design system and craft rules, and list every violation with its fix."
  example_prompt_i18n:
    zh-CN: "对照当前设计系统和通用工艺规则校验 index.html，列出每一条违规和修复方式。"
---

# Style Verify

Static verification pass over a generated artifact. The goal is an evidence-backed list of
findings, not a rewrite. Run this after generation and before handoff.

## Inputs

1. The active design system, already injected in the system prompt: `DESIGN.md` + `tokens.css`.
   If either is missing, state that the active design system could not be verified and stop.
2. The target file(s) named by the user. If not named, ask once or default to the project's
   artifact entry file.
3. Universal craft rules injected above this skill body (`color`, `typography`,
   `anti-ai-slop`, `accessibility-baseline`).

## Workflow

1. **Collect the token contract.**
   - List CSS custom properties defined in `tokens.css` (and re-declared in the artifact's
     `:root`). Note palette, spacing, radius, shadow, and type-scale variables.
   - Record font families defined by the design system.

2. **Scan the artifact** (HTML/CSS/JSX) and check, in this order:
   - **Token drift (P0):** raw hex/rgb/hsl colors, pixel values for spacing/radius, or font
     stacks that are not defined in `tokens.css`; `var(--x)` referencing an undefined variable.
   - **Anti-AI-slop P0 list:** accent color colliding with the design system's accent or the
     generic indigo default (`#6366f1`), two-stop purple/pink hero gradient, emoji used as
     UI icons, lorem ipsum, invented statistics, placeholder hero boxes.
   - **Typography:** display font vs body font roles, ALL CAPS without `letter-spacing >= 0.06em`,
     more than 3 font sizes doing the same hierarchy job, line-height below 1.3 on body copy.
   - **Color and contrast:** text/background pairs below WCAG AA (4.5:1 body, 3:1 large text)
     when colors are statically resolvable; accent overuse (more than 2 accent surfaces per
     screen without a clear primary action).
   - **State coverage:** interactive controls missing hover/focus-visible/disabled/empty/error
     states that the brief or component implies.
   - **Accessibility baseline:** missing labels on inputs, missing alt text, non-semantic
     clickable `div`, no visible focus ring.

3. **Produce the finding table** with one row per violation. Do not merge unrelated findings.

   | ID | Severity | File:line | Evidence | Rule source | Fix |
   | --- | --- | --- | --- | --- | --- |

   - Severity: `P0` blocks handoff, `P1` should fix, `P2` polish.
   - `Rule source` cites the design-system token path or the craft rule (for example
     `tokens.css --color-primary`, `anti-ai-slop: no emoji as icons`).
   - If a check cannot be evaluated statically (for example contrast on a computed gradient),
     mark it `inconclusive` and say what was not checked.

4. **Do not edit files by default.** If the user asks to fix, fix only P0 findings first,
   re-run this workflow, and report which findings are now cleared.

5. **End with a verdict line:** `PASS` (0 P0), `PASS WITH NOTES` (0 P0, >0 P1/P2), or
   `FAIL` (>0 P0), plus counts per severity.

## Rules

- Never invent a token value or a line number. If a selector or token is not found in the
  files read, report that it was not found.
- Keep fixes minimal and local to the failing line; do not regenerate the artifact.
- Follow `references/checklist.md` for the P0 gate list when the user asks for a quick gate.
