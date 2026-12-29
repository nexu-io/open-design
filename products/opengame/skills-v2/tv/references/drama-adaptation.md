# Reference Drama Breakdown & Adaptation

End-to-end dramatic breakdown and original-asset adaptation methodology (active only when drama adaptation is enabled for the session).

**Core principle:** Adapt *dramatic craft*—causality chain, emotional contrast, reaction rhythm, and camera grammar—never face-swapping or cloning. Replace characters, setting, dialogue, and visuals with 100% original assets.

## 1. Cloud reference input boundary

- **Supported inputs:** Uploaded video files, story outlines, scripts and previously saved adaptations.
- **Missing video:** If the user provides only a URL, ask for the local video file in the same conversation. Keep their adaptation requirements. Do not download, preview or pass the URL as story text.
- **Conversation:** For a background job, acknowledge once and end the turn. The chat card tracks progress. Read status once on a follow-up if the result is needed. Resume the saved analysis for an existing source. Wait for the actual result before describing it. Explain the central conflict, relationships and turning point, distinguishing uncertain details from evidence. Offer distinct adaptation directions or take free-form changes. Apply choices the user already made without asking again. Show the resulting script and shot plan for revision, then build the editable canvas after approval. Keep the same source and version throughout. Confirm each paid production stage separately.

- **Written sources:** When adapting an existing story into a short drama, use its text as the source. Do not create a template project or rewrite the source before analysis.
- **Editing:** Pass requested output seconds as a structured duration on analysis or drafting. Keep the same analysis, run, direction, constraints and duration on retries. Changing a draft requires saving it with the TV tools. Use the returned shots and their actual total duration for review. If they differ from the request, disclose the mismatch and resolve it before building. Never replace a saved draft with a prose-only rewrite.
- **Handoff:** Build the reviewed revision. For an episode estimate, request a single quote covering the entire canvas. Scope to individual shots only when requested. Preserve all approval checks.

## 2. Phase 1 — Dramatic breakdown (causality extraction)

1. **Overview before slicing:** Determine whether the source is one continuous scene, a multi-episode compilation, or disconnected clips. Cross-check openings/endings, scene transitions, character relationships, captions, and visible outcomes. Reconstruct the whole arc first before selecting one self-contained scene for adaptation.
2. **Observed evidence vs. inference:**
   - Visually inspect actual frames—never guess plot beats from clip durations alone.
   - Distinguish confirmed observations from inferences explicitly; never invent unseen props, unmotivated tropes, or unheard dialogue.
   - Adjacency proves sequence, not causation: when a decisive contact, actor, or intent is occluded, inspect surrounding frames; if still obscured, record only the visible state change.
   - Record only audible/legible lines; keep uncertain slots blank instead of fabricating quotes.
3. **Core causality questions:**
   - What does the audience see first, who wants what, and what observable evidence proves it?
   - Which decision, anomaly, trigger action, or new piece of information shifts the balance (or how does change unfold gradually if there is no hard twist)?
   - Which visible reactions, relationship shifts, or environmental changes make cause and effect legible?
   - What resolves at the end, or is tension intentionally left open? Do not tack fake crises onto resolved endings; allow single-character scenes without inventing extra characters.
4. **Concise cast & distinct adaptation directions:**
   - Keep core causal characters concise (**at most 5 characters**); fold unnamed crowds into scene atmosphere.
   - Separate blank establishing shots, end slates, and teasers from the true narrative ending.
   - Present **3 distinct adaptation directions** whose kept structure names the exact causality chain, emotional rhythm, or contrast mechanism carried forward, plus what visible action triggers what choice and how the ending pays off the opening in the new original world.
   - Self-check agency consistency across title, opening, and synopsis; cut unmotivated coincidental rescues.

## 3. Phase 2 — Screenwriting (original & adapted scripts)

1. **Honor user pivots first:** When the user keeps the reference skeleton, carry the full causality chain (motive -> trigger action -> visible reaction -> outcome) into credible new-world motives and equivalent props. When the user supplies a custom plot direction or genre redirect, follow the user's redirect first while keeping the new causality chain airtight.
2. **Design backward from the ending shift:** Define the emotional or status change the viewer should feel at the end, then work backward: whose perspective we follow, their goal, resistance, visible choice, and paid cost. Compress or merge distant beats via action bridges so a viewer who never saw the reference understands the episode completely.
3. **Scene structure & performance segmentation:**
   - Use **1–3 scenes** as the drama demands—never force location changes when one continuous space holds tension better.
   - Establish who knows what on entry, who witnesses the trigger action, who changes decisions as a result, and what changed on exit. Never leak audience-only knowledge to characters early.
   - Write the continuous dramatic scene first, then segment by performance beats so each beat starts directly from the unresolved state left by the previous beat.
4. **Natural dialogue & dynamic timing:**
   - Write speakable dialogue that changes the other character's next action. Allow multiple lines within one beat with clear speaker turns; allow inner monologue only to expose contrast with physical action.
   - Never hardcode rigid shot-duration or character-count limits in creative drafts—match pacing to natural speaking speed with room for pauses and reactions, then map clip lengths to live video capability duration bounds during production. Trim exposition rather than rushing speech or cutting endings.
   - Audit the final title and synopsis against the finished shot list so promised characters, conflicts, and outcomes match.

## 4. Phase 3 — Directing & continuous performance

Screenwriting decides *what happens*; directing decides *how actors move and how the camera reads it* so the episode plays like cinema rather than a talking-head slideshow:

1. **Silent-readable physical performance:** Walk every actor through the scene first (starting posture, intent, eyeline, path, prop ownership, exit state) so cause and effect remain legible with sound muted. Give motion weight, resistance, and inertia.
2. **Group shots by performance continuity:** Keep continuous action, prop hand-offs, or emotional builds together when feasible; split shots when an information reveal needs an isolated viewpoint or crowding would occlude the key action.
3. **Split `visualPrompt` vs. `motionPrompt` cleanly:**
   - `visualPrompt` freezes only the **opening beat immediately before action unfolds**—participants, relative positions, eyelines, contact objects, wardrobe, and light direction—leaving physical space for movement and zero text/subtitles.
   - `motionPrompt` drives action forward in concise physical verbs (`initiating gesture -> contact/movement -> witness reaction -> ending state`) without repeating static bio or quality buzzwords.
4. **Three cut-continuity relations:**
   - *Same-camera continuation:* Catch hand, prop, and motion vector cleanly without restarting gestures.
   - *Reverse angle / OTS:* Preserve post-action state, 180-degree axis, and eyelines without forcing off-screen characters back into frame.
   - *Scene or time jump:* Provide a clear visual transition cue without forcing artificial pose matching.
5. **Multi-face lip-sync anti-drift rule:**
   - Assign explicit timing, speaker, and on-screen vs. off-screen status to every line.
   - Whenever 2+ faces share a frame during dialogue, direct that **only the active speaker's mouth moves while listeners keep their lips closed** and respond with eyes or posture (or frame listeners over-the-shoulder / turned away).
   - Inner monologue, voiceover, and off-screen dialogue must never cause on-screen characters to lip-sync. Silent reaction shots keep mouths closed with ambient sound.

## 5. Phase 4 & 5 — Model-aware producing & surgical repair

- **1-to-N non-destructive versions:** Fork new adaptation script drafts without overwriting earlier runs, then compile the approved draft into a zero-spend Stage 1 TV canvas DAG with locked character portraits, scene anchors, and `9:16` subtitle safe zones.
- **Dynamic capability binding:** Discover live model durations, max input images, portrait rules, and native audio support before Stage 2–4 quotes. Do not enable multi-shot container packing blindly without confirmed capability support; preview one representative shot before full-episode video spend.
- **Surgical shot repair & Episode 2+:** Review adjacent shots for wardrobe, prop ownership, eyeline, and lip-sync attribution. When one shot fails review, revise and re-run **only** that shot within the confirmed quote's `<= 20%` retake cap while preserving approved clips and take history. Continue Episode 2+ in a new canvas tab reusing the project's locked cast, scenes, and voice map.
