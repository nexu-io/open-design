# Action Script: Decision Record and On-Demand Expansion

## Reading Guide

- Standard creation: read "Minimum Record" and "Timing Conventions".
- Complex motion or handoff needed: read only the relevant "Expansion Modules".
- Ready-to-edit format needed: use the "Copyable Worksheet" and delete irrelevant sections.
- To gauge granularity: see the two filled examples at the end; for more expressive approaches, see [Examples](examples.md).

## Scope of the Template

A script should reduce execution ambiguity, not replace directorial judgment. What is required is answering the relevant decision questions, not filling out fixed fields. A simple shot can be a few sentences; complex segments can use a timeline table, object state table, or YAML. Do not output blank tables, and do not record frame by frame.

Decide the content and expressive approach before choosing fields. Do not invent clicks, cursors, flying objects, or seamless transitions simply because fields like "trigger" or "handoff object" exist. Multi-shot, single-shot, locked-camera, and nonlinear narratives are all compatible.

## Minimum Record: Answer These Questions for Each Distinct Segment

| Decision | What to Clarify | Acceptable Shorthand |
| --- | --- | --- |
| Intent and evidence | What the viewer should understand, feel, or notice; if stating facts, what supports them | "Feels quiet and precise; makes no performance claim" |
| Visible / audible expression | What actually happens; how the change develops understanding, anticipation, or emotion rather than merely animating elements in | "A glint sweeps across the shell, revealing the seam; camera stays locked" |
| Time structure | Rough duration or event anchors, sequencing, overlaps, pauses; what must be read clearly | "Model name appears only after the seam is revealed and holds until readable" |
| Context relationship | How this connects to or breaks from neighboring segments; omit for standalone segments | "Hard cut right after a shape echo; do not fake a shared space" |
| Verification | Which stretch to watch and what to observe to confirm the design works | "Material shift reads at normal speed; light sweep does not obscure the text" |

Check the logic of key moments using "what the viewer sees/expects first -> what actually happens -> what they understand/feel as a result"; this is a logic check, not a mandatory three-beat structure. For product features, note whether the motion demonstrates real product behavior or a conceptual illustration. Do not turn this check into a rigid chaos-to-order, click-to-result, or before/after formula.

Add object identity, exact coordinates, and easing only where ambiguity exists. Record film-wide rules once; note only exceptions per shot.

For high-craft motion, specify key events clearly enough to distinguish two different viewing outcomes: what is visible at the start, which relationship the subject changes, when that change is clearest, and how it settles or exits. When phrases like "opens up", "expands in sequence", or "camera pulls back" remain ambiguous, specify the pivot and exit direction, the split between true occlusion and independent clipping, or the ordering of subject action vs. camera movement. Expand only decisions that affect implementation and viewer experience; do not force every action into the same phase table or parameter sheet.

## Film-Level Record

When visual language is selected or changed, record the subject-specific materials and consequential text roles, faces/weights and mixed-language treatment in the existing creative record. Reuse confirmed brand/template decisions; scenes record exceptions only.

Record the items relevant to the current task in short prose or a table:

- Brief: audience, information priority, duration/aspect ratio, brand, sound, factual basis, and asset constraints.
- Creative spine: why this motion expression fits and how it relates to the source material.
- Temporal structure: segment purposes, expected time ranges or events, information density, and energy shifts. Energy can stay steady, break sharply, loop, or build—do not force a climax curve.
- Motion language: character of movement and why it was chosen, how primary attention is distributed, and what remains stable. Parameter ranges can be finalized after prototyping.
- Assets and risks: real UI, conceptual visuals, placeholders, and technical capabilities still requiring verification.

Segments in the film overview do not need equal length; "Hook — Pain Point — Feature — Result — CTA" is one possible structure, not a default header.

## Timing Conventions

1. State clearly within a record whether times use global film time or segment-local time. When mixing both, specify the offset. Event anchors also work, such as `when narration says "found"`.
2. During planning, use ranges, relative relationships, or anchors; bind actual assets, timelines, and frame rates during implementation. Do not use falsely precise milliseconds upfront to mask undecided choices.
3. Distinguish action duration, reading time, and intentional stillness; finishing a text entrance does not mean the viewer has read it. Verify against language, type size, screen size, and viewing context rather than applying a fixed reading formula.
4. Use `with / after / before / overlap / at` or plain language to express key relationships. Both sequential and overlapping timing can work; when the viewer must follow cause and effect clearly, do not over-overlap just to feel "smoother".
5. When multiple actions occur simultaneously, specify how attention is distributed. Parallel comparisons may genuinely need two equally weighted subjects; do not mechanically force a single hero element.
6. When using musical beats, map directly from the original beat index to frames to avoid cumulative rounding drift. Not every action must land on a beat; content and comprehension can take priority.

## Expansion Modules: Pick Only What You Need

### A. Objects, States, and Space

Use for grouping, disassembly, morphing, product interactions, diagrams, or cross-shot tracking.

| Object ID | Information Role / Source | Key States | Space or Layering | Must Preserve |
| --- | --- | --- | --- | --- |
| Custom | Subject, contrast, background, etc. | Initial / intermediate / end as needed | Local or frame coordinates, occlusion relationships | Identity, content, proportions, etc. |

Before layout is locked, use normalized coordinates or relative relationships; fill in exact values once layout settles. When morphing, specify correspondence points, container vs. content responsibilities, masks, and non-deformable parts. Clarify what may be exaggerated and what must remain accurate; brand-mark deformation follows the current creative authorization, and real product copy or data must never be altered into false meaning.

### B. Motion Events

Use for multi-action choreography, recurring rhythms, or precise product demos. Let the actions determine the number of rows.

| Range / Trigger | Object & Change | Path or Manner of Change | Relation to Other Actions | Gaze / Sound | Observation Point |
| --- | --- | --- | --- | --- | --- |
| Custom | From what to what | Specify only when needed | Sequence, overlap, sync, etc. | Attract, hold, or shift attention | Visible success condition |

Add phases such as anticipation, acceleration, contact, rebound/settle, or hold only as needed; not every move requires a full physical performance. Use sound to support causality or mood—do not attach SFX to every single movement.

### C. Camera and Composition

Use for push-ins/pull-outs, pans/tracks, shot-scale shifts, parallax, 3D, or reframing.

- What the camera moves vs. what the subject moves, and what that motion reveals.
- Start and end shot scale, focus, and eye-line landing points; add paths and perspective when needed.
- What stays stable for reading, and what intentionally exits frame or gets occluded.
- Do not invent camera moves for a locked shot; when emphasizing before/after comparison, holding the framing can be more effective.

### D. Shot Handoffs

Reuse the "Context relationship" record and add only one or two clarifying sentences at important junctions: what held attention at the end of the outgoing segment, what the incoming segment must establish first, whether the two continue, contrast, or break cleanly, and how the viewer tracks the shift. Important junctions include major focus shifts, spots where object identity could blur, or places where a problem has already surfaced; record repeating patterns once for the whole film and expand only exceptions rather than inventing another mandatory table. Keep the identity of real vs. conceptual footage clear—never use seamless effects to suggest fake continuous operation.

For cuts that affect comprehension or pacing, record in the same entry the last valid state of the outgoing shot, the first followable state of the incoming shot, and which audio layer bridges the cut or why sound stops there. Example: the score stays in place while the background switches first, then the left-side figure updates, and the music continues along the same phrase. Silent pieces only need the visual handoff.

Define the content relationship first, then select the mechanism. The options below are illustrative, not exhaustive:

| Chosen Mechanism | What to Record | Do Not Force |
| --- | --- | --- |
| Same-object continuity / container expansion | Object identity, junction bounds, content and mask, layering, whether it is the same instance | Film-wide seamlessness, always cutting on motion |
| Match on action | Cut point, visible direction, speed/phase relationship, attention landing point | Same axis and direction across every shot |
| Compositional or shape match | Which visual relationships echo, which content is replaced | Fabricated physical continuity |
| Hard cut / jump cut | Reason for the turn, cut point, outgoing vs. incoming focus, whether comprehension breaks | Bridging objects, travel paths, or tween animations |
| Fade / dissolve | Time or emotional relationship expressed, overlap zone, legibility of text and subject | Mechanical bans on fades |
| Sound bridge | Audio source, cross-boundary span, visual cut point, information conflict check | Requiring a simultaneous visual transition |
| Continuous single-shot evolution | How internal state progresses, where refocusing happens | Splitting artificial shot boundaries for a template |

If choosing same-object continuity, record pre- and post-cut geometry and appearance; if choosing match on action, record velocity too. Do not apply numeric continuity constraints to intentional jump cuts.

When using a mask, wipe, or expanding object intended to cover the outgoing scene, inspect what actually renders in the uncovered region: does the outgoing scene end too early, or does the incoming scene's background layer prematurely block it? When old content exits is determined by the chosen handoff intent, not a component's default end time. Hard cuts, fade-out/fade-ins, and intentional empty beats are exempt from this constraint; a hard cut can land directly on a clear next composition.

### E. Text, Data, and Sound

- Text: exact copy, semantic emphasis, split units, final reading state; text itself can serve as the primary performer.
- Data: values and sources, comparison baseline, axes/units, and whether deformation could mislead; dynamic reveals must never distort proportional meaning.
- Sound: use real available tracks, temp rhythm, or silence; evaluate narration and captions separately, and avoid stacking redundant captions over large kinetic typography already performing the same line in sync. When captions are enabled, bind real timestamps and preset styles per [Voiceover and Editable Caption Coordination](sound.md#voiceover-and-editable-caption-coordination); re-verify affected timing after swapping to final audio.
- Do not force narration, captions, music, or SFX just to fill out fields when the user did not request them.

When sound needs to carry narrative weight or be redesigned, establish segment relationships, action feedback, hierarchy, and silence using [Sound Narrative](sound-narrative.md) first, then fill in the timing anchors below. An alignment table does not replace a sound plan.

#### Audiovisual Anchors (When Sound Has a Role)

Apply [shared sound execution and actual time anchors](sound.md#audio-visual-anchors-use-when-sound-carries-a-role) and record only the chosen relationships in this script—do not duplicate the anchor specification.

### F. Implementation Handoff

Record engine, project version, aspect ratio/frame rate, asset locations, targetable object names, and local-to-global time conversions. Describe only APIs actually used.

When multiple actions and audio cues need to change duration together, reuse host event tags or shared timing data to reduce duplicated time constants; simple events do not need extra files.

Complex junctions may use local object mapping or shared containers without prescribing code architecture in advance. If technical limits block the original plan, compare the lowest-impact alternatives and document any meaningful differences.

## Copyable Worksheet

This is an editing starting point, not a strict schema. Delete irrelevant items or substitute short prose.

```yaml
segment: Custom name
intent: What the viewer understands or feels
evidence: Supporting basis for factual claims; note if conceptual
time: Global range / local duration / event anchor, plus time base
expression: Actual change and the understanding/feeling it creates—not just entrance style
timing: Key ordering, overlaps, pauses, and reading holds
context: Relationship to neighboring content; omit when standalone
observe: Phenomena to verify during actual playback

# Include only the modules below that apply; do not keep empty fields
objects: Object identity, key states, spatial placement, and invariants
events: Key motion events—do not list frame by frame
camera: Camera / shot-scale shifts and their purpose
handoff: States and timing required by the chosen connection mechanism
text_audio: Exact copy, sound events & times, paired visual events & phases; rationale for intentional offset
implementation: Asset & tool constraints, parameters still to be finalized
```

## Example 1: Product Behavior (Using Motion and Handoff Modules)

Intent: Help the viewer understand grouping logic; this is a conceptual animation, while real functionality is proven in the live product UI that follows.
Time: Local 0–6s (initial draft pending verification).
Objects: `files` preserve identity; `groups` are category containers; `selected_group` persists into the next segment.

| Local Time | Visible Change | Relationships & Observation Points |
| --- | --- | --- |
| 0–0.7s | Grouping criteria appear; scattered files begin sorting | Establish the rule first so motion does not read like random snapping |
| 0.5–2.6s | Multiple file batches move into their target containers | Paths and start times can differ—no need to move all at once or strictly one by one |
| 2.3–3.2s | Completed groups compact while the final group finishes settling | Focus shifts with completion state; do not add an extra uniform bounce |
| 3.2–4.6s | Result stabilizes; short copy explains the grouping logic | Confirm legibility at normal speed; adjust hold duration as needed |
| 4.6–6s | Selected folder expands to hand off into the live product UI | Continuous bounds; no ghosting between outgoing and incoming containers |

Handoff: Carry forward the visual identity of `selected_group`. At the junction, record its exact bounds, color, corner radius, and mask; the inner UI reveal must not cover copy that still needs to be read. No film-wide motion direction needs to be dictated here.
Review: Is the grouping logic clear? Does the result hold long enough to read? Is the junction free of jumps? These moves fit this specific task—do not treat them as a generic event table.

## Example 2: Contemplative Brand Film (Without Object Handoff Module)

Intent: Convey the precision and quiet of headphone hardware without claiming unverified acoustic metrics.
Expression: Locked close-up; a grazing light slowly crosses real shell footage to reveal the seam while camera and model label stay stable. If only flat photographs exist, verify first whether believable lighting shift is achievable rather than faking 3D structure.
Timing: Reveal the model label once the seam is clearly visible, then hold long enough for reading. Audio is optional per the brief.
Connection: Hard cut directly from the material detail to the full silhouette, using scale contrast to create release—do not add flying objects or container expansions.
Observation: Does stillness make material detail the center of attention? Does the light shift feel natural? Is the same product immediately recognizable after the hard cut?

This is a complete action script; it is not deficient for lacking a timeline table, click trigger, or velocity-matched cut.
