# Turning Directorial Judgment into Materials, Timing, and State

Use this guide for tasks involving material-to-motion pairing, screenshots, cross-segment object recurrence, multi-segment high-craft motion, or fixing slide-deck feel and state regressions. Reuse the existing action script and review notes instead of adding new mandatory tables. This enforces alignment between judgment and execution without dictating style, shot count, pace, or specific transitions.

## Make Materials Support Actual Motion

Asset source priority, acquisition methods, and availability checks are governed by [Shared Material Standards](../../media/references/materials.md); this page covers pairing materials with motion, timing, and state.

Select materials and implementation together around the key motion segments: confirm which objects, states, angles, and occlusions the assets actually let you control, build the key transformation with real assets first, and only then expand the remaining assets. Subject consistency means consistent design identity, not reusing the same pose across every shot; derived states must still be checked for identity and structure. True structural motion requires matching layers/models, states, or continuous video; when an asset cannot support the move, change the expression and adjust surrounding choreography and timing.

Validate the representation at the chosen extreme angles and maximum scale first: glyphs or structural parts meant to flip or unfold sideways must keep continuous front outlines, cutouts, and thick edges—stacked flat slices that look clean head-on do not automatically hold up from the side. When spikes, internal faces, or broken cutouts appear, inspect contour fills, side boundaries, and projection instead of tweaking easing alone. Fix the representation within the current medium first; switch to controllable assets or another expression when needed, without making true 3D a requirement for every task.

## Asset Role Determines How It Occupies Time

Before using an asset, clarify its current role: factual evidence, relational diagram, primary performance, reading material, or atmosphere. An asset can change roles, provided the new role holds up on screen.

A screenshot proves an interface exists, and cropping can surface a previously hidden focal point; cutting between two screenshots displays two states. To claim "being edited" or "results update with interaction", the picture also needs traceable evidence of change. When only static screenshots are available, choose an accurate partial reconstruction, a clearly labeled conceptual diagram, real interaction capture, or a narrower claim—based on available tools and authorization. Real evidence does not have to monopolize an entire feature chapter.

In the rough cut, inspect what happens between the moment a screenshot's focal point is recognized and the next meaningful change. If that stretch adds neither readable information nor intentional anticipation, emotion, or rhythm, shorten it, rework the context, or swap the expressive material. Do not slow-zoom a static image for seven seconds just because a feature beat was budgeted seven seconds. Seven seconds here is a failure example, not a duration threshold—complex reading tasks may legitimately require more time.

"Not showing screenshots" is not a goal on its own. Removing a screenshot only to leave a title, arbitrary dots, or decorative drift still fails to solve the expression.

## Resolve Content, Motion, and Duration Conflicts Before Implementation

Even detailed prompts can pack more reading, interactions, and transitions than the runtime can carry. Distinguish claims the viewer must read clearly, brief evidentiary visuals, and atmospheric details not meant to be parsed individually; reserve time for core claims and key visual events first. Pushing in the next line before the viewer finishes reading the current one does not become readable just because every item animates; showing multiple text blocks simultaneously does not automatically reduce comprehension time either.

Check actual competition inside the existing script: when text settles, whether the eye is still following the subject, and when results become legible. If the user gives a reading-speed formula, test against it; for general creation, judge by language, type size, and viewing context rather than turning one English reading formula into a universal threshold. When hard requirements conflict, raise the exact conflict and minimum trade-off first; where you have discretion, cut redundant phrasing, trim secondary lists, or simplify choreography rather than accelerating the entire film. A BPM grid organizes motion accents—it must not crowd out necessary reading or replace real musical phrasing.

## Recurring Objects Must Show Their Current Version, Not Just the Same Name

When the same object reappears in an edit, comparison, recap, or delivery shot, specify which state it references. Record only properties that affect comprehension—such as content, relative layout, key values, active selection, form, or changed motion duration, sequence, and audiovisual ties; do not copy all CSS into a table.

In programmatic production, prefer deriving these semantic properties from one shared data/component/state definition, then placing it into different framings or layouts. Example:

```text
object.initial = initial content and layout
object.revised = apply demonstrated edits onto initial
resultView.render(object.revised, framing)
```

Depending on the engine, use a shared object, render function, component props, precomp, or the same instance—no single architecture is enforced. Different shots may change framing, overall scale, and environment, but rewriting a thumbnail must never unintentionally revert an earlier edit. If an undo, version switch, or flashback is intended, provide an understandable cue.

Compare the actual "edit settled" frame against the "later recurrence" frame; align the object locally and factor out global scaling when needed to confirm semantic state persisted. Seamless adjacent handoffs do not prove state stayed intact ten seconds later, and matching source parameters cannot replace inspecting the rendered frames.

Match the verification method to the modified property. Layout and color can be checked with frame pairs; temporal states such as duration, pacing, and motion sequence require real motion clips or targetable event regressions. Static thumbnails work for delivery displays, but they cannot alone prove dynamic edits carried forward. Multiple playback views representing the same work should reference the same current content and temporal state rather than sharing only font size/color while running a separate legacy animation. You do not need to replay every action in the final film—choose the recurrence that fits the viewing purpose and keep output evidence sufficient to verify key changes.

## Check Time Allocation Across the Full Rough Cut, Not Just the Hero Moments

A rough cut can reuse the current engine to present the full runtime with low-cost materials and minimal detail; express major actions and junctions in real time instead of substituting static storyboards showing only end states. The goal is to make structural revisions cheap, not to invent an extra delivery ceremony.

Focus inspection on long, repetitive, or flagged-as-flat stretches: when the main message is established, which subsequent change advances viewing, and whether the gap carries real reading, anticipation, mood, or another job. If the main action ended early and the shot is merely waiting for chapter time to expire, adjust that segment and its neighbors rather than speeding up the whole film or keeping every object perpetually moving.

Keep diverse organizational approaches within the same piece: continuous object performance, montage editing, typographic rhythm, evolving relationships inside a locked frame, and live interactions are all valid. Judge whether shifts in space, scale, and time arise from content rather than forcing a distinct gimmick onto every segment.

## Trace Review Failures Back to Concrete Implementation

Record only the few issues that most affect the goal, advancing through the existing "observation -> candidate causes -> fix -> verification" log. If the script promises "state continuity" but state reverts on screen, inspect the recurring object's creation code and state source; if the goal is "avoid slide-deck feel" but long static screenshots remain, revisit the expressive role assigned to them and the rough-cut time allocation. Fix the representation or choreography behind the cause, then inspect actual output.

Spend revision budget on this round's core quality issues first. Fixing font sizes, overlaps, encoding, and tool warnings is necessary engineering work, but it does not prove subject development, full-film pacing, or audiovisual storytelling passed. Do not relabel unresolved flaws as "restraint", "reading time", or "intentional offset" to evade evidence; those choices are valid only when they deliver real viewing value aligned with the brief.

When comparing versions, keep what worked instead of rebuilding everything from scratch to look novel. Retain genuine gains; when the same failure repeats without new evidence, check logs, representation, or tool capabilities rather than blindly cycling easing values. Cap iterations by the user's request or task budget—do not set a fixed round count as the default for all creation.

## Scale From an Approved Prototype to the Full Film

Preserve the approved version's actual files, local-to-global time mapping, and key motion states; when expanding to the full film, build directly on the working implementation and add neighboring context and required holds instead of regenerating a similar animation from a prose description. When overall film needs, clear defects, or changed user intent require adjusting an approved move, document what changed and re-check the affected span. Source/timing consistency prevents regressions but does not replace full-film playback; verify music bridges, tails, and new mixes separately—prototype audio approval does not automatically cover newly added audio.

## Share Key Events Between Picture and Sound

When precise synchronization is needed, have linked motion and SFX reference the same event timestamp or generate from the same event table so two independent numbers do not drift apart during revisions. Point events at the visual perceptual focal moment, and separately verify any attack offset inside the audio file itself. Music, anticipatory cues, and cross-segment tails do not need to lock to motion starts, and not every change needs to hit a beat.

Judge intentional offsets by actually watching and listening—never rationalize arbitrary delay as "intentional" from compositing code alone. When current capabilities cannot audition audio, complete all feasible timing and technical checks while marking auditory feel as unverified.

## Sources and Scope Boundaries

Using a full rough cut to check timing, pacing, and composition early references [School of Motion's production workflow](https://schoolofmotion.com/blog/guide-completing-motion-design-project). Organizing coupled actions on a timeline can use existing engine features such as [GSAP Timeline](https://gsap.com/docs/v3/GSAP/Timeline/). The state-continuity and failure-diagnosis advice above is general implementation guidance distilled from real defects, not evidence from those sources that this Skill guarantees quality—always verify against actual output.
