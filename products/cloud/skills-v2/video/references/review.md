# Motion Review: Verify by Intent, Not Effect Count

## Evidence and Review Scope

Confirm the active revision, viewing specs, rendered video or preview, and any known placeholder assets first. Watch the affected segments at normal playback speed; use slow motion and frame extraction when needed to pinpoint issues. Still frames can verify state, composition, and cut points, but cannot by themselves prove natural pacing, audio sync, or smooth playback.

Full-film delivery requires watching the current build end to end; for scoped edits, inspect the modified interval and adjacent transitions without repeatedly re-reviewing unaffected sections. If playback viewing is unavailable, state clearly that only technical or frame-level inspection was completed—never claim full motion review.

## Core Criteria

| Dimension | What to Observe | Typical Failures | Not a Failure on Its Own |
| --- | --- | --- | --- |
| Expression & accuracy | Whether motion, editing, or stillness supports the message or mood; product behavior is factual | Flashy animation that fails to substantiate the claim; fabricated product flows | No feature walkthrough; no causal UI trigger |
| Visual appeal | Whether material craft, color area/value contrast, typographic weight, and composition deliver the punch and memorability the brief requires | Concept product looks like placeholder clip art; bright colors with broken hierarchy; noisy wireframes overpowering the subject | 2D style, restrained palette, dark theme, or minimalism itself |
| Motion choreography | Whether time holds intentional progression, contrast, performance, or accents | Uniform entrance for everything followed by waiting for the next slide | Long shots, calm framing, text-led piece |
| Attention & composition | Whether key changes are easy to spot and follow; comparisons read clearly | Competing focal points, lost subject, reading interrupted by motion | Two equally important subjects; locked camera |
| Pacing & readability | Whether information density, motion, sound, and pauses match one another | Dead waits, monotonous single beat across the whole film, results disappearing before readable | Slow pace, sequential beats, not hitting musical beats |
| Shot relationships | Whether chosen continuity or deliberate breaks hold up, with no accidental pops at cuts | Same object jumping position unexpectedly, clashing motion vectors, confusing pivots | Hard cuts, dissolves, non-seamless transitions |
| Motion execution | Whether paths, acceleration/deceleration, contact, and deformation match the film's physical logic | Unintended mechanical linear motion, floatiness, cheap bounce, jitter | Linear motion, elasticity, or exaggeration when intentional |
| Audio-visual relationship | When audio is present, whether it supports rhythm, comprehension, or mood | Misaligned SFX, music masking voiceover, visuals contradicting narration | Silent piece; not adding SFX to every movement |
| Technical & delivery | Whether assets, crops, fonts, frame boundaries, audio, and export are accurate | Black frames, missing media, font fallback, preview-vs-export mismatch | Passing technical checks does not mean creative criteria passed |

Evaluate visual appeal and motion choreography separately: attractive frames do not prove kinetic quality, and a moving subject does not guarantee strong aesthetics. If the primary motion comes only from decorative accents, check whether the core content, space, or performance still carries enough viewing value; worthwhile character performance and locked compositions can stay. Record user playback feedback separately from frame-by-frame notes—still-frame critique must not override real-time viewing feedback.

Rate each item as **Pass / Needs Revision / Unverified** backed by concrete evidence. Without a real grading rubric, do not invent composite scores or automatic pass thresholds.

Check against the user's requested motion intensity and references first: when the user asks for strong motion, do not pass a piece lacking choreography by arguing "stillness can be intentional"; when the user asks for calm restraint, do not pile on effects for "too little motion." In either case, articulate the actual viewing payoff delivered by the timing structure.

When the brief emphasizes bold impact and a memorable hook, identify the single most watchable visual event in the cut and explain what separates it from an ordinary content showcase. Then check whether the rest of the film builds toward, develops, or contrasts with that moment—or if only one moment shines while the rest reverts to slide-waiting. If the middle or late sections carry the hook through subject performance, prototypes should cover that performance and its landing; if they handle reading or closure, verify their contrasting role in the whole arc. Do not assume later sections pass just because the opening works, and do not force a separate climax into every beat. If the "memorable hook" reduces to "smooth, lots of particles, has 3D," revisit the concept and materials; sections do not need uniform intensity, and quality is not scored by event count.

## Typography complaints

For a font or typesetting complaint, follow [Typography](typography.md#diagnose-a-typography-complaint): resource → hierarchy/reading → content fit. Check the affected frame and its actual reading window. Name the observed impact and compare the relevant correction in the existing issue record.

## Diagnosing a "Slide-Deck / PPT" Feel

When a piece feels like flipping static slides, diagnose at the most likely layer without mechanically walking every step:

1. **Expression:** Is it just a static bullet list of selling points? Can real interaction, relationship shifts, typographic rhythm, editing, or visual performance carry the key message instead? Change the unit of expression first.
2. **Structure:** Does every beat repeat the same cycle of full layout -> uniform entrance -> freeze -> clear? Check whether that repetition comes from the content or from template/scene convenience.
3. **Attention & continuity:** Does every cut force the viewer to hunt for the subject all over again? Did something fail to carry over when continuity was needed—or fail to break cleanly when contrast was needed?
4. **Timing:** Are transitions too slow, reading windows too short, or shot durations and energy levels lacking contrast? Never fix this with a blanket speed-up.
5. **Polish:** Once structure holds up, refine motion paths, easing, stagger, blur, sound, and secondary motion.

Draw a clear line between **presentation movement** and **expressive progression**: zooming into a screenshot can highlight a region, but if it reveals no readable new detail, no relationship shift, and establishes no rhythm or mood, camera movement alone does not make motion storytelling pass. Fewer cards, carried-over objects, and fewer cuts are not standalone quality metrics either.

For product claims, verify that the visible motion provides enough evidence to support the copy—"a parameter changed" and "the result changed because of it" are distinct claims. When real screen-recording assets are unavailable, use an accurate, clearly framed conceptual demo rather than pretending it is live footage. For brand or typographic films, inspect how perception, anticipation, and accents evolve rather than forcing feature demos.

"If only the key stills remained, would expression be lost?" is a diagnostic prompt, not a pass/fail gate. Even if factual information stays intact, rhythm, mood, and visual musicality can be the primary value—never use that question to dismiss typographic or brand pieces.

## Symptoms to Fixes

| Visible Symptom | Diagnostic Check | Candidate Fixes |
| --- | --- | --- |
| Every shot feels like the same slide with swapped copy | Check whether layout, hero move, and timing cadence all repeat | Re-choose framing, expressive unit, or editing pattern per content beat; keep deliberate series repetition if intended |
| Lots of animation, yet hard to understand | At normal speed, point out what the viewer should look at and read | Cut competing motions, preserve a stable anchor, or clarify side-by-side comparisons |
| Feels "too slow" | Time three parts separately: motion travel, reading time, and dead waits | Trim dead holds or sluggish travel while preserving comprehension windows; do not speed up the entire film |
| Subject unfolds, yet feels like the whole group just scaled or rotated | Check screen scale, occlusion, and camera speed while the key detail transforms | Open a readable window first, then tune camera framing or local handoffs—do not merely increase stagger delay |
| Readable copy gets clipped by unrelated elements | Check whether text paths and exiting foreground layers compete for the same space | Clear the path before the next line lands, or reorder text movement; preserve planned reveals rather than blindly raising text z-index |
| Jarring jump across a cut | Inspect actual states on both sides of the cut and the intended handoff mechanism | Align geometry for continuous objects; verify velocity for motion-matched cuts; for intentional jump cuts, check if intent reads clearly |
| Looks like a cheap template | Check for unmotivated bounce, floating drift, or uniform slide-ins | Rewrite motion behavior around the subject and brand rather than swapping to another preset pack |
| Looks lively but lacks product proof | Separate conceptual visuals from factual product behavior | Add real product evidence or narrow the copy claim—never mask factual gaps with effects |

## Audio-Visual Alignment Audit

Follow the approved sound roles and verify against [Sound Execution and Audio-Visual Verification](sound.md): does audio build section relationships, reinforce key changes, and leave breathing room for comprehension—or just loop one flat music bed with identical pings on every movement? Repetition and continuity are not flaws by themselves; judge whether they fit this film. Watch for loudness bias during comparisons, and choose with-sound, muted, or stem-solo checks according to the question at hand.

When music or SFX is present, audit the audio anchors assigned a role in the script: confirm that real track events, final-render timestamps, and the perceived focal point of the visual event actually align (judge intentional off-beat placement by its purpose). Watch and listen to the full surrounding phrase rather than isolating a single coincident frame.

If no anchors exist and key pivots feel disconnected from the score, determine whether the music is intentionally providing continuous atmosphere or whether rhythmic design was overlooked. When the user explicitly asks for beat-synced edits, present concrete alignment evidence—matching audio files, a known BPM, or "plays fine" are not substitutes. Never sacrifice copy readability or fabricate fake musical accents to chase beat sync, and do not quantize every animation start to the same beat.

### Checking Whether Picture and Sound Carry Across Cuts Together

Play the active render at full speed across the live states on both sides of each key cut. Verify whether viewers stay locked onto the continuing subject or immediately grasp the new focal point. For pieces with audio, listen simultaneously to confirm whether beats, phrases, voiceover, or ambience carry across or break intentionally as scripted. If the old focal point disappears, the next one lags behind, and sound drops out at the same time, flag that dead gap. When picture and sound issues are hard to separate, watch muted first or solo the music track to spot restarts, clipped tails, and gaps, then return to the combined mix. Log adjacent-frame checks, audio timing data, and real-time audiovisual review evidence separately. When listening is not possible, mark perceptual audio quality as Unverified.

## Anti-Homogenization Check

Compare within this film as well as against the user's existing series or references (when available):

- If the product name were stripped out, could this exact sequence be dropped onto any unrelated product unchanged? If so, does that actually match a series-template requirement from the user?
- Are shot count, ordering, duration, and dramatic arc driven by the content, or copied straight from an example?
- Was a fake click invented just to populate `trigger`, a forced bridge object shoehorned in to fill `handoff`, or a synthetic climax added to satisfy an energy curve? Delete meaningless fields and moves.
- Are unrelated briefs all being pushed into a "chaos -> convergence -> UI reveal" template? That arc is not this skill's default narrative.
- When unifying brand language intentionally, does motion still assign distinct roles to distinct content? Brand consistency itself is not a flaw.
- If a previously effective move was altered purely "to be different from the last video," revert changes that add no real value.

There is no mandatory quota for variation count, animation coverage, transition variety, or shot-length distribution.

## Issue Log and Fix Loop

Log only actionable issues. Each entry should cover these items (format is flexible):

```text
Location / Revision:
Observation: What actually occurs in picture or sound.
Impact: Why it harms expression, viewing clarity, or delivery.
Candidate Causes: Keep separate from observation; note the minimal discriminating check if needed.
Fix: Which specific object, event, shot, or timing relationship to change.
Verification: Which interval to re-check and what to look for; status = Pass / Still Failing / Unverified.
```

Prioritize in order: factual/comprehension errors and playback/delivery blockers first; major choreography and pacing issues second; optional polish last. Fixes may span both code and the script—do not assume appending more prompt instructions will resolve them.

Address a small set of highest-impact issues per pass and verify before deciding whether another pass is needed. When the same issue recurs with no new evidence, stop tweaking parameters blindly—re-examine your assumptions or tool constraints and report the exact gap. Stop once the brief is met and required checks pass.

## Benchmarking Against Strong-Motion References

Compare against strong-motion references across content progression, timing curves of hero moves, attention handoffs, section contrast, and visual finish. Cards or hard cuts in a reference do not automatically make it weak, nor do cardless layouts or seamless transitions automatically make this cut pass. Judge against the brief and target specs, log both gains and regressions, and never infer a reproducible workflow from an author's "one-shot generation" claim.

Verify cross-shot issues using a window that spans live states before and after the cut. Clearing a frame early when overlap was intended is a concrete defect; deliberate empty beats are judged on expressive effect. Quality statements must distinguish frame inspection, normal-speed playback review, audio timing verification, and perceptual listening—explicitly leave unverified sensory dimensions blank or marked Unverified.
