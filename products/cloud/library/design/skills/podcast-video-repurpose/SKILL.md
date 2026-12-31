---
name: podcast-video-repurpose
description: "Repurpose podcast or interview transcripts into reader-first summaries, verified quote cards, and short-form viral clip scripts with gated optional rendering."
---

# Podcast & Long Interview Clip Repurposer

**Default Mode Is 100% Text-Only (Zero Paid Spend).** By default, deliver a reader-first objective summary, traceable quote-card copy specs, and timed viral short-clip scripts directly as text or workspace Markdown. Visual or video rendering runs **only** on an explicit user request — and before any paid run, discover models, obtain a live Studio / `dryRun: true` quote for exact asset count and duration, show the total, and wait for explicit confirmation. Requote any scope change.

## 1. User Inputs (1–3 Slots)

Write directly in the user's preferred language from the original transcript without line-by-line pre-translation:

1. **Source Transcript or Media (Required)**: Pasted transcript, subtitle/text file (`.txt`, `.md`, `.srt`, `.vtt`), or workspace media (`opendesign_file_read` / `opendesign_asset_read`). Never summarize from memory or thin show notes alone — ask for the transcript if missing.
2. **Deliverable Scope (Default: Full 3-Part Pack)**: Reader-First Summary + 3–5 Verbatim Quote Card Specs + 2–3 Viral Short-Clip Scripts (30–60 s).
3. **Optional Focus**: Target reader (default: curious educated outsider), priority angle, or output language.

## 2. Editorial & Repurposing Craft

### A. Speaker & Evidence Discipline
- **Read in Full**: Read long transcripts completely in slices (`opendesign_file_read`); never summarize from a partial read.
- **Two-Signal Speaker Confirmation**: Use a speaker's name only when at least two signals agree (metadata + conversation turns, or transcript cues + verified context). Check for mid-file diarization label swaps. If uncertain, use role labels (*"the host"*, *"one of the guests"*).
- **Objective Retelling Only**: Use neutral reporting verbs (*"said"*, *"argued"*, *"noted"* — never *"admitted"* or *"confessed"*). Add zero personal views, zero *"My take"* section, and zero recap ending. State unanswered gaps neutrally without guessing on the guest's behalf.

### B. Value-First Structure (Never a Chronological Log)
- **Select 2–4 Real Highlights**: Keep counterintuitive judgments, first-hand operational details, actionable methods, and concrete numbers. Drop pleasantries and filler regardless of airtime.
- **Anti-Formula Opening (~150–220 words)**: Start immediately with a concrete scene, sharp tension, or surprising figure from *this* episode and show why it matters to the reader's own work or choices. Never open with *"In this episode..."* or a guest résumé. Test: if swapping names fits another episode, rewrite it.
- **Outsider Readability**: Drop unnecessary tool jargon; restate minor technical terms plainly; explain essential terms in one concrete sentence on first use.
- **Conclusion-Titled Sections**: Order by value (highest first), merging scattered points. Use bold conclusion lines (e.g., **Code review, not generation, became the shipping bottleneck**), ordinary prose paragraphs, and stop cleanly after the final section (optionally 3–4 closing sentences for minor points).

### C. Repurposing Pack Contract

| Deliverable | Required Contents |
| --- | --- |
| **1. Reader-First Summary** | Date anchor (if known), anti-formula opening, 2–4 value-ordered sections, inline credentials where relevant, optional 1-line unverified-name/attribution disclosure |
| **2. Quote Card Specs (3–5)** | Verbatim short quote (`<= 25` words, faithful translation if cross-language), confirmed speaker + role, 1-line context, `16:9` or `3:4` type hierarchy note |
| **3. Viral Short-Clip Scripts (2–3)** | Source timestamps (if present), `0–3s` hook, tight `30–60s` verbatim cut script, on-screen caption beats leaving bottom `22%` safe on `9:16` |

## 3. OpenDesign Kernel v2 Workflow

1. **Ingest Full Source**: Read complete transcript slices (`opendesign_file_read`) or inspect attached assets (`opendesign_asset_read`).
2. **Deliver Text Pack First**: Return the complete summary, quote card specs, and clip scripts directly (and save `repurpose-pack.md` via `opendesign_file_write` when inside a workspace project).
3. **Optional Rendering (Only on Explicit Request)**:
   - *Editable Static Quote Cards (Zero Media Spend)*: Build `16:9` / `3:4` HTML/CSS cards via `opendesign_project_write` and `opendesign_file_write`, check with `opendesign_verify`, deliver via `opendesign_present`.
   - *Paid Visual / Video Highlight Assembly*: Prepare the storyboard via `opendesign_studio_action(studio="tv", action="canvas_author")` or discover models (`opendesign_discover`), present a live `dryRun: true` quote, wait for approval, run `opendesign_capability_run` or `opendesign_studio_action(studio="tv", action="stage_produce")`, track with `opendesign_job_read`, and deliver via `opendesign_present`.

## 4. Guardrails & QA Checklist

- [ ] Entire transcript read; zero fabricated quotes, metrics, bios, or summarizer commentary.
- [ ] Host and guest claims stay clearly separated; unconfirmed spellings disclosed in one line.
- [ ] Opening passes the episode-specificity test and reads cleanly for an intelligent outsider.
- [ ] Zero paid media runs invoked without an explicit rendering request and approved live quote.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
