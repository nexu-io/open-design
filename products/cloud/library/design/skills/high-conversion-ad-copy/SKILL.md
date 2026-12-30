---
name: high-conversion-ad-copy
description: "Plan- and copy-only conversion copywriting for landing pages, multi-platform ad variants, and phased product launches grounded in verifiable proof."
---

# High-Conversion Landing Page & Ad Copywriter

Plan and copy only by default: return written copy, creative briefs, and launch plans with zero unsolicited paid generation. Media generation requires an explicit production request in a separate step. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

Reply in the user's language and preserve approved product names, voice terminology, and legal disclaimers verbatim.

## 1. Minimal User Inputs (1–3 Slots)

1. **Product, Audience & Primary Action (required)**: Offer facts, target buyer, ONE primary visitor action, plus any real proof points, reviews, existing draft, or ad metrics.
2. **Copy Scope**:
   - **Landing Page Copy**: Hero, value sections, proof, objections, and CTA flow.
   - **Multi-Platform Ad Pack**: Angle-diverse variants sized to strict platform character limits.
   - **Phased Launch Kit**: SLC readiness gate, ORB channel plan, and announcement copy.
3. **Constraints**: Voice sample, forbidden words, compliance rules, or locale limits.

## 2. Step-by-Step Copywriting & Launch Workflow

### Step 1: Diagnose Input & Ground Every Claim
- Read workspace briefs or Brandkit files first with `opendesign_project_read` and `opendesign_file_read`.
- State a one-line diagnosis before drafting:
  - **Situation A (Blank/Generic Brief)**: Build an argument strictly from supplied facts—never invent stats, logos, or reviews.
  - **Situation B (Real Voice Present)**: Preserve vocabulary, priorities, and angle while fixing buried leads, fluff, and AI tells.
  - **Situation C (Point Edit)**: Change only requested lines plus minimal surrounding glue; leave approved copy untouched.
- **Evidence & Unlock Rule**: Write only supportable claims. Never strip conditions ("up to 40% off annual plans" != "40% off"), overstate implications ("hourly sync" != "real-time"), or invent credentials ("certified", "always"). When declining an unsupported ask, explain why, offer the closest honest line, and name the unlocking proof (`[NEED: review export / study / written policy]`).

### Step 2: Decompose, Lock & Eliminate AI Tells
- Draft **2–3 candidates per unit** (Eyebrow, Hero H1, Subhead, CTA, Section Headings, Proof, Objections, Final CTA), pick the best, fix its flaw, and lock before checking flow.
- Pass every line through the **Three-Question Gate**: (1) Concrete scene/outcome? (2) Falsifiable? (3) Swap test—could a competitor paste it unchanged?
- **Banned AI Tells**: Never use contrast reveals ("It's not X, it's Y"), stacked negation lists ("No setup, no contracts, no waiting"), self-answered questions ("The result? 3x faster"), colon hype reveals, stock openers ("In today's fast-paced world", "Unlock the power of"), or em dashes in short headlines/ads. Replace buzzwords ("seamless", "robust", "streamline") with concrete actions, and generic CTAs ("Submit", "Learn More") with outcome labels.
- **Page Flow**: Place eyebrows only above Hero H1 (category + audience) and feature blocks (feature name over benefit headline). Order: Hero (discomfort -> vision -> path) -> Proof -> Problem -> 3–5 Benefits -> How It Works -> Objections/FAQ -> Final CTA + risk reversal.

### Step 3: Multi-Platform Ad Pack & Launch Sequencing
- **Ad Matrix**: Build **3–5 distinct angles** (Pain, Outcome, Social Proof, Comparison, Identity, Contrarian, Objection FAQ) in customer voice. Verify caps: Google RSA (`H <= 30`, `D <= 90`); Meta (`Primary <= 125` visible, `H <= 40`, `D <= 30`); LinkedIn (`Intro <= 150`, `H <= 70`); TikTok (`<= 80` rec / `100` max); X (`<= 280`).
- When iterating on live metrics, log winners, losers, and falsifiable hypotheses (metric, comparison, expected direction).
- **Launch Plan (SLC + ORB)**: Verify **Simple, Lovable, Complete** readiness first. Sequence announcements across **Owned** (email, site, changelog, community), **Rented** (social, marketplaces), and **Borrowed** (partner/creator collabs) channels so external traffic converts into owned relationships.

### Step 4: OpenDesign Delivery (Zero-Spend Default)
- Return copy decks in chat or save deliverables (`landing-copy.md`, `ad-variants.md`, `launch-plan.md`) via `opendesign_file_write`, verify files via `opendesign_verify`, and present with `opendesign_present`.
- Never invoke `opendesign_capability_run` or `opendesign_studio_action(studio="tv", action="stage_produce")` during copywriting. Only on a separate explicit production request for rendered ad assets should you call `opendesign_discover`, quote live rates with `dryRun: true`, and wait for approval.

## 3. Quality & Anti-Drift Checklist

- [ ] Input diagnosis (A/B/C) stated; brand voice and factual constraints preserved.
- [ ] Every claim traces to evidence; unsupported asks include a truthful fallback and `[NEED: ...]` unlock path.
- [ ] Zero banned AI tells, buzzwords, exclamation spam, or weak CTAs; headlines pass the swap test.
- [ ] Every ad variant verified against exact platform character caps; zero unsolicited paid generation calls executed.
