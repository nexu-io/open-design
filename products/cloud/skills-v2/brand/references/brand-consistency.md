# Cross-Artifact Brand Consistency Playbook

Apply this guide when keeping visual identity, color tokens, typography, and voice unified across multi-artifact creation (e.g., `Game → Pitch PPT + Poster + Promo Video`, `Website → Launch Video + Logo + Voiceover`, or same-turn multi-deliverable bundles).

## 1. Establish a compact Brand Spec before producing downstream artifacts

Before creating the second or third artifact in a campaign, extract and lock a compact 6-field Brand Spec (in context or in the shared brand kit):

1. **Identity:** Official brand/product/game name (exact CJK & Latin spelling), tagline/slogan, and target audience.
2. **Color tokens (strict 3–5 roles):**
   - Primary brand accent (exact hex)
   - Dominant background / surface ground (light or dark hex)
   - Primary & secondary text colors (WCAG AA contrast ≥ 4.5:1)
   - Optional highlight / semantic accent
3. **Typography pairing:** Display/headline style (editorial serif, geometric sans, pixel/arcade display, monospace) + clean body font stack + numeric/tabular treatment.
4. **Visual motif & art direction:** 3 concrete cues (e.g., "warm paper grain + stark Swiss grid + crisp 1px rules" or "deep obsidian + electric cyan/magenta neon edge glow").
5. **Voice & tone:** 3 adjectives + explicit anti-patterns (e.g., "warm, energetic, concise; avoid corporate clichés or hype buzzwords").
6. **Canonical visual anchors:** Paths/references to the approved hero screenshot, logo/key-art PNG, or game summary highlights.

## 2. Adapting the same brand across different deliverable formats

Each deliverable shares the exact tokens above while respecting its native craft rules:

| Downstream deliverable | How to apply the Brand Spec | What to avoid |
| --- | --- | --- |
| **Playable Game** | Apply palette to environment lighting, UI HUD, and particle feedback; preserve gameplay readability over pure brand decoration. | Do not sacrifice figure-ground contrast just to match a pale background hex. |
| **Pitch / Launch PPT** | Map ground + accent + typography directly into CSS variables across all slides; feature real game/product screenshots as hero visuals. | Never mix conflicting template palettes or leave placeholder filler slides. |
| **Poster / Store Cover** | Translate palette and core visual motif into one bold focal composition with high-contrast brand title lockup. | Never screenshot a webpage/game UI and call it a standalone poster when an independent image was requested. |
| **Motion Promo Video** | Carry exact hex tokens, headline typography, and logo end-card into motion scenes; match audio mood to brand voice. | Never use mismatched stock fonts or discordant neon/pastel palettes. |
| **Audio / Voiceover** | Match speaker warmth, pacing, and musical timbre directly to the brand voice adjectives and visual pacing. | Never pair a calm editorial brand with loud arcade synth cues. |

## 3. Cross-artifact truth hierarchy

When deriving marketing materials from an existing Game or Prototype:
1. Read the source project's summary (highlights, verified screenshots, version) first.
2. If the summary is missing, stale, or lacks exact copy/controls/hex tokens, inspect the read-only mounted source files directly—never invent gameplay features, unsupported platforms, or fabricated pricing claims.
3. Never mutate the source project while producing downstream PPTs, posters, or videos unless the user explicitly asks to edit the source project too.
