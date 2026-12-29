# Short Drama & Motion Comic Playbook

Production discipline for vertical `9:16` short dramas, 3-second retention hooks, native-audio-first & anti-TTS narration workflows, dual-track shot planning, pre-spend story/continuity contracts, stylized motion comics, and capability-aware audio/edit orchestration.

## 1. Vertical 9:16 short-drama story engine & pacing discipline

1. **Cold-open conflict & known-premise reframing (0–3s):**
   - Start *in media res* on a high-stakes visual contradiction paired with one razor-sharp opening line (up to 14 Mandarin characters or 9 English words) and an active audio hook (spoken voice, impact hit, or musical motif—cut silent intros and "three years ago..." exposition).
   - For familiar folklore, classics, or well-known tropes, anchor a fresh POV, concrete information gap, or early status reversal so viewers cannot predict the entire arc by second 3.
   - When diagnosing a weak opening (zero spend), deliver:
     - **Diagnosis:** Why seconds 0–3 lose scroll attention.
     - **Three hook variants** (Suspense Reveal, Status Reversal, Emotional Confrontation), each specifying opening visual, spoken line, and SFX cue.
     - **Polished 4–6 shot beat sheet** preserving all mandatory plot points and character names.
2. **Adaptable dramatic rhythm (acquisition hooks vs. serialized episodes):**
   - Match cutting rhythm to episode purpose and live legal video durations rather than forcing one mechanical tempo across every episode:
     - *Cold-open / acquisition openings:* Escalate beats every 5–8 seconds so every cut flips status, reveals a clue/prop, or raises stakes; split explosive impacts across 2–3 sub-beats (*anticipation -> peak impact -> reaction*).
     - *Serialized mid-season episodes:* Give emotional confrontations and multi-line exchanges fuller breathing room inside continuous multi-beat takes to avoid hyper-cut fatigue.
   - When a crisp beat runs shorter than the model's shortest legal integer duration, generate at the shortest legal integer and mark ~0.5–1s head/tail trim handles in the edit plan.
3. **Show-don't-tell, grounded motives & consistent antagonist arcs:**
   - Convert narrative exposition into physical acting, sharp dialogue confrontation, and listener reaction cuts—keep narration to the bare minimum needed for time/space transitions or interior tension.
   - Give the protagonist concrete stakes/backstory and sustain an escalating antagonist pressure arc across scenes and episodes.
4. **Native-audio-first & anti-TTS narration hierarchy:**
   - **On-camera dialogue (primary):** Enable `generateAudio: true` whenever live discovery confirms native audio on the selected video model. Embed each speaker's locked vocal timbre, verbatim dialogue line, emotional cadence, and affirmative acoustic guardrails (*"spoken dialogue, natural room tone, and diegetic foley only — zero score or background music"*) directly in the video prompt so vocal acting and lip movement stay organically synced without cloud lipsync dependencies.
   - **Single-shot narration & closed-mouth inner monologue (OS):** Also prefer **native audio-video (`generateAudio: true`)** over standalone TTS to avoid mechanical announcer timbre. Direct framing and delivery affirmatively: *"character lips remain completely closed, intimate low-volume inner voice / off-screen narration, natural breath cadence, subtle room tone only, zero background music."* If an otherwise cinema-grade native OS take shows slight lip movement, decouple its native audio over a clean silent take during editing rather than reverting to flat TTS.
   - **External TTS `voiceover` (strict fallback / cross-shot bridge only):** Use standalone TTS nodes **only** for: (a) continuous narration bridging across multiple visual cuts, (b) video models that lack native audio in live discovery, or (c) explicit user-requested standalone voiceover/lipsync pipelines. Select native-language voices matching the script from live discovery (never foreign-accented cross-engine presets for Chinese/local-language dramas), keep spoken text strictly pure, and stamp **explicit `startSec`** aligned to the target silent/bridge shot on hybrid timelines.
   - Maintain one unified dialogue register across the drama (avoid mixing archaic prose, modern slang, and slogan commentary). Keep every spoken line clear by ear; for rare, archaic, or polyphonic characters/terms, write **dual-track copy**: phonetically clear wording for speech alongside authentic orthography for display subtitles.
5. **Dual distribution vertical safe zones (top + right + bottom):**
   - Frame faces, eyes, and hero props inside the middle-upper-left safe band:
     - **Top ~10–15%** clear for title/episode badges.
     - **Right ~20%** clear for vertical platform interactive controls (likes, avatar, share rail).
     - **Bottom ~15–18%** (in-app serialized player) or **~28–30%** (short-video feed acquisition) clear for two-line synced subtitles and platform captions.
6. **Cliffhanger exit beat (episodic cuts):**
   - End non-final episodes mid-revelation or on a decisive turning point (a door swinging open, a masked face turning, a completed transformation) with a controlled dolly-in hold—avoid closing Episode 1 with a moralizing summary. Keep standalone stories cleanly resolved when requested.

## 2. Four pre-spend planning contracts, tiered assets & dual-track shot planning

When breaking down a script, synopsis, or novel excerpt (zero spend until the user confirms canvas materialization or paid stages), produce auditable pre-spend contracts covering four locks:

1. **Contract 1 — Global Bible, Hook/Reversal Map & S/A/B Tiered Asset Roster (Table 1):**
   - Aspect ratio (`9:16`, `16:9`, or `1:1`), target duration (seconds), locked visual style/palette, unified dialogue register, single-drama era/world rules (kept separate from general workflow rules), and per-episode **0–3s hook / mid-turn escalation / cliffhanger exit beat**.
   - **S/A/B tiered asset roster** (allocate upfront anchor budget strictly by screen weight):
     - **S-tier (Protagonists & primary antagonist):** Generate one clean single-subject portrait anchor (`role: "character"`) wired directly to participating keyframes or `reference-to-video` clips (avoid feeding stitched multi-view grids directly into video models where they cause split-screen drift; generate a `16:9` multi-view turnaround only when the user explicitly requests casting review or 2D animation turnarounds). Lock a concise vocal-timbre cue (gender, age, resonance, cadence) reused verbatim across every speaking shot.
     - **A-tier (Recurring supporting roles & primary interior/exterior sets):** Generate one clean single-subject or clean empty-set anchor (`role: "character"` / `role: "scene"`).
     - **B-tier (One-off extras, crowds, passing corridors):** Zero upfront anchor generation—describe inline inside the shot prompt.
   - **Cross-scene net-state ledger:** Track only deltas carried from the previous scene (wardrobe tears, blood/rain wetness, drawn/dropped props, injuries) instead of repeating static bios. Preserve user-specified dialogue, models, or references and flag conflicts openly.
2. **Contract 2 — Act Rhythm & Runtime Audit (Table 2):**
   - Group beats into dramatic arcs (`Hook`, `Escalation`, `Turn`, `Climax`, `Cliffhanger`), showing native dialogue vs. bridge narration share and aligning every clip duration to live legal integer video durations.
   - Compute `sum(durationSec)` per act and across the primary cut, **excluding A/B sibling branches**. Verify `computedTotalSec` against `targetDurationSec` (rebalance if `|delta| > 2s`, noting trim handles where beats run shorter than the shortest legal clip duration).
3. **Contract 3 — Dual-Track Shot Script & Inter-Shot Continuity Matrix (Table 3):**
   - Choose the video production track per beat based on **narrative continuity, visual controllability, and live model reference/duration capacity**:
     - **Multi-shot `reference-to-video` primary track (when live discovery confirms Ref2V + native audio):** Group continuous dialogue exchanges or multi-beat confrontations into longer single-take sequences referencing participating clean `ref_image` anchors (strictly within live `maxInputImages`, prioritizing participating actor anchors first). This preserves natural vocal timbre, room acoustics, and shot-reverse-shot spatial memory while cutting per-episode node count and cost.
     - **Single-shot auxiliary track (`image-to-video` / `first-last-frame`):** Anchor precision hero reveals, stylized keyframes, action impact peaks, VFX turns, or models without Ref2V through `image-to-image` opening keyframes -> `first_frame` (and `last_frame` only for tight spatial match-cuts).
   - Columns: `Shot #`, `Track & Mode`, `Beat`, `Duration (s)`, `Scale & Camera`, `Anchors (`ref_image`)`, `Keyframe / Visual Prompt`, `Motion & Native Audio Prompt`, `Cut Continuity & Transition`, `Exact Dialogue / OS / Bridge VO`, `SFX / BGM Cue`.
   - Tag every shot with all participating character, antagonist, scene, and prop anchors (e.g. `[char-lead]`, `[char-rival]`, `[scene-hall]`) so pre-spend audits confirm complete reference coverage.
   - **Mandatory `Cut Continuity & Transition` per adjacent shot pair:**
     - *Exit state -> Entry pose:* Pair prior exit posture, motion vector, and lighting with the next shot's **opening anticipation pose** (freeze only the beat before motion starts; never pre-bake finished outcomes or two timestamps into one still, and advance forward without replaying the prior shot's finished beat).
     - *180-degree screen-direction axis:* Lock consistent left/right travel and confrontation geography across consecutive cuts.
     - *Prop & wardrobe state:* Carry forward net-state deltas across cuts (dropped, thrown, or damaged props stay absent/altered downstream; specify empty hands or unobstructed mouth when needed).
     - *Transition & J/L-Cut audio bridge:* Declare cut grammar per seam (hard cut for kinetic action, dissolve/fade-black for time/space jumps or emotional drop, flash-white for sudden bursts) plus 0.5–1s audio lead-in (J-Cut) or carry-over (L-Cut).
4. **Contract 4 — Cross-Episode Continuity & Callback Plan (2+ episodes):**
   - Lock **2–3 unmistakable recurring visual invariants** on the lead across episodes (vital across time jumps, wardrobe shifts, or transformations) and confirm them within the next episode's opening 3s.
   - Keep art-style baseline, antagonist visual identity, vocal timbre description, shared musical motif (`leitmotif`), and loudness consistency unified across episodes.
   - Plan cross-episode flashback/callback cuts explicitly (wiring a brief `0.8–1.5s` earlier-episode clip/keyframe into a later episode's emotional climax).
5. **Multi-episode canvas & batching hygiene:**
   - Organize multi-episode series across a shared **World & Cast Bible** canvas plus per-episode canvases (or bounded per-episode/per-act quote waves) rather than pushing dozens of multi-episode video and audio nodes into one mega-batch.

### Genre-paced speaking estimation (no upfront TTS timing pass on native audio)

- Size native-audio clip durations directly from genre cadence with breath room instead of pre-generating throwaway TTS tracks solely to measure timing:
  - **Intimate / historical / suspense Mandarin:** ~3.0–3.8 chars/s (18 chars >= 5–6s with pause).
  - **Fast confrontation / modern Mandarin:** ~4.0–4.8 chars/s (22 chars >= 5s).
  - **English:** ~2.0–2.8 words/s (12–14 words >= 5s). Trim exposition instead of rushing speech or clipping endings.

## 3. Stylized anime & motion-comic direction

Apply these rules for illustrated 2D anime, guofeng cyber, or webtoon motion comics (`9:16` or `16:9`):

1. **Lock art direction up front:** Create clean character and scene anchors (`role: "character"`, `role: "scene"`), wire participating anchors into `image-to-image` comic panels via `ref_image` edges alongside one consistent art-style/palette prompt anchor, and organize multi-chapter series into a **World & Cast Bible** canvas plus per-chapter **Episode Storyboard** canvases.
2. **Draft economically, upscale hero panels:** Use live discovery to pick a fast low-cost image option for rough layout drafts, generate hero panels with a high-detail stylized capability referencing locked anchors, and upscale detailed hero close-ups before video generation.
3. **Anti-photorealism & layered 2.5D motion:** Anchor stylized video prompts explicitly (*"preserve crisp 2D cel-shaded anime ink linework and painterly shading, zero photorealistic morphing"*), direct layered atmospheric motion (hair/cloak wind, embers, rain parallax, dolly-in/orbit), and add sibling A/B motion branches only on explicit user request.

## 4. Native-first audio hierarchy, 3-tier QA arbitration & capability-aware post-edit SOP

### Audio hierarchy & clean hybrid soundtrack mix

- **Native audio-video primary (`generateAudio: true`):** Speaking shots, closed-mouth inner monologue, and single-shot narration carry `generateAudio: true` with affirmative acoustic cues (*"spoken dialogue, natural room tone, and diegetic foley only — zero score or background music"*). Cloud stitching preserves per-clip native speech audio and ducks `bgm` underneath it automatically while keeping legacy silent/MV mixes safe.
- **Silent / fallback shots (`generateAudio: false`):** Set `generateAudio: false` explicitly on pure BGM/SFX montages, silent establishing B-roll sitting beneath a cross-shot `voiceover` bridge, or when the chosen video model lacks native audio in live discovery.
- **External `voiceover` bridge hygiene (only when needed):** Split cross-shot bridges or non-native dialogue turns into **one audio node per shot or dialogue turn**, carrying strictly pure speakable text (zero speaker tags or acting directions), a native-language voice from live discovery matching the script language, and **explicit `startSec`** aligned to the target shot on hybrid timelines so bridges never collide with shot-1 native speech.
- **BGM, SFX & optional lip-sync:** Keep `bgm` active from `0–3s`, share a cohesive motif across episodes, duck cleanly under both native speech and `voiceover`, and apply smooth ending fade-out to the BGM bus without attenuating final dialogue; offset `sfx` hits to physical impacts when available; chain close-up video + external speech into `lipsync` **only** when live discovery confirms a lipsync capability exists.

### Short-drama staged audiovisual QA & 3-tier defect arbitration

Run live read-only media inspection at each gate when readable canvas outputs are returned (or list exact node IDs for user spot-check when canvas media inspection is unavailable in the active runtime):
- **Gate 1 (Anchors):** Clean single-subject portrait or unobstructed set framing, zero stray captions/watermarks, and zero transient single-shot props baked into core anchors.
- **Gate 2 (Keyframes & Bridge VO):** Exact canvas aspect ratio, unobstructed top ~10–15%, right ~20%, and bottom safe zones, anticipation-only opening pose, prop and 180-degree axis continuity; any cross-shot bridge `voiceover` carries pure native-language speech and accurate rare-character pronunciation.
- **Gate 3 (Video & Cut — 3-tier arbitration):**
  - **P0 (Mandatory fix — halt delivery until resolved):** Broken physics/anatomy, unintended mid-clip jump cuts (distinct from planned multi-shot continuity cuts inside a multi-beat sequence), severe identity/prop continuity break, speech mispronunciation/missing audio, or safe-zone text clipping. Fix via targeted retake within remaining confirmed retake allowance (`<= 20%` cap) or pause for a fresh human-confirmed retake quote card when remaining allowance cannot cover the retake.
  - **P1 (Polish — max 2 rounds pick-best, prefer in-place edit):** Mild expression stiffness, slight lighting drift, dead head/tail frames, or slight lip movement on a closed-mouth OS shot -> prefer zero/low-cost in-place trim or decoupling great native OS audio onto a clean silent visual take before spending on full regeneration.
  - **P2 (Minor — accept immediately):** Subtle background shimmer or micro-texture noise -> ship without burning retake loops.

### Capability-aware post-edit & packaging SOP

- **Active auto-stitch preparation (populate before final batch):** Wire primary video clips in exact shot order (`shotIndex` / left-to-right), connect separated `bgm`/`sfx` (plus any explicit-`startSec` `voiceover` bridges), and populate aligned bottom-safe-zone structured subtitles on the `editor` node **before** dispatching the final confirmed media batch so cloud auto-stitch enqueues at zero extra credits.
- **Capability-gated packaging & re-render:** When live editor contracts expose structured timeline controls (clip trims, hard-cut/dissolve/fade-black/flash-white transitions, per-clip audio keep/mute controls, speech-keyed BGM ducking, broadcast loudness mastering at `-14 LUFS` / `TP <= -1.5 dBTP`, genre title/episode overlays, per-speaker subtitle styles, cliffhanger/credits end cards) or direct zero-credit re-rendering, orchestrate and verify them before delivery.
- **Honest delivery boundary:** Report only effects rendered by the active editor engine and direct any remaining styling (such as separate clean vs. packaged variants) transparently to the Studio timeline workbench.
