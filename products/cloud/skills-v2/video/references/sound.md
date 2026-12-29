# Sound Execution and Audio-Visual Verification

Use to execute approved sound decisions, adjust project audio tracks, and verify actual audio-visual timing. Respect the active workflow, picture lock, and established creative intent—do not restart sound narrative design just because you opened this guide.

## Production and Constrained Edits

- Select, compose, arrange, record, synthesize, or edit using real available tools—never treat "having a generator" as completed sound design. When generative audio models cannot guarantee exact timing, generate the audio first, then cut and arrange it to timing.
- When adding audio feedback to key outcomes, never imply unproven operation success, processing speed, or authentic product chimes that the visuals do not establish. Never present designed conceptual SFX as native product audio.
- When audio revisions must preserve picture lock, lock the video revision, duration, and timestamps; achieve alignment through audio editing, arrangement, timbre, layering, and mixing. Never silently shift shots or motion just to hit beats. Copy the video stream losslessly where applicable and verify packet/decoded frame counts and timestamps.
- When further editing is expected, preserve the necessary stems actually in use (music, SFX, etc.) and their timing relationships—do not artificially split out unused stems just for delivery. Document audio gain, offsets, and tail handling so project preview and exported output match.
- Resolve sound role and arrangement before EQ, dynamics, spatial effects, and overall loudness. Technical processing cannot rescue narratively irrelevant material, and more stems or louder levels are not automatically better.

## Cross-Shot Music Continuity

When a single music piece drives multiple shots, default to placing one continuous span from the same source track across the film timeline, trimming only head/tail and applying fades as needed. Keep source time, beat grid, and tails unbroken across picture cuts. Place SFX independently on actions with expressive purpose.

You may splice mid-track for chapter turns, deliberate hard stops, or track-length compression. Pick edit points on actual musical phrases, preserve tails that should ring out, or leave intentional silence where expressive. Audition every splice at full speed in the final mix. Re-triggering the same track per shot, fading in/out repeatedly, or resetting ambience on every cut must be audited against the film's overall sound role.

## Listening and Comparison

Comparing with-sound and muted playback clarifies what audio adds; soloing music or SFX temporarily helps isolate defects. Choose whichever mode answers the current question—do not mechanically run every mode on every pass.

When A/B comparing versions, roughly match perceived loudness and keep picture and playhead position identical so the louder version does not win unfairly. Keep the original untouched; if you render a loudness-matched copy, label the adjustment clearly without overwriting original evidence. Never play two audio versions simultaneously to judge them.

Evaluate section progression, semantic feedback, and attention focus first; then inspect anchors, timbre, mix balance, and heads/tails. Check whether audio masks reading or speech, makes delicate movements feel heavy, creates implausible space, fires constant cues without hierarchy, or abruptly clips tails. Clipping, channel layout, loudness, and waveform checks are technical evidence—not perceptual listening evaluation.

State explicitly what was verified: real-time audiovisual review, technical measurements, code/timing inspection, or Unverified. Without reliable audio perception, deliver auditionable comparisons and state the limitation—never claim "more emotional," "more natural," or "improved listening experience" from RMS peaks, stem counts, or design intent.

## Audio-Visual Anchors: Use When Sound Carries a Role

During planning, start with anticipated motion phases and musical structure. Once a rough cut exists, identify the primary visual changes that need sound support directly from actual playback, then pair them with real track starts, accents/transients, phrase turns, and rests—do not merely hunt down matching cuts from the original cue sheet while missing the dominant on-screen action. Waveforms can assist locating events, but never rely solely on filenames, BPM, or an even grid to identify accents; start offsets, fade-ins, and export offsets all shift perceived timing. Also inspect prominent pre-existing accents just before or after the target phase: do they telegraph a competing landing point or overpower the current action's feedback? Adjust the prior accent's intensity, timing, or rationale intentionally—layering a new synced SFX on top does not erase the misdirection caused by an existing accent.

| Sound Event & Source | Audio / Timeline Time | Visible Event, Phase & Evidence Location | Intent & Verification |
| --- | --- | --- | --- |
| Real accent, phrase shift, SFX, or intentional rest | Note offset and project frame | Specify chosen perceived phase; once built, cite output frame/range or clip location | Explain why it is emphasized; watch/listen to the interval and record whether alignment holds |

- Select a small set of content-meaningful anchors rather than snapping every element or transition to the beat; intentional anticipation, lag, and cross-beat placement are valid when explained.
- Specify whether feedback binds to initiation, peak visual clarity, contact, or completion—for one action these moments can lie far apart, and code start/end timestamps cannot substitute for that choice.
- Bind to the exact audio version, trim/offset, and video revision in use. Sharing a timing constant in code proves only identical scheduling, not perceived alignment; hand off the chosen relationship, evidence location, and revision to engineering edits.
- You may cut picture to audio, or lock key visuals and edit audio tracks you have rights to modify; protect content, readability, and natural pacing first rather than time-stretching media to force alignment.
- When existing music lacks a suitable accent, re-select/re-arrange within license scope or add restrained SFX. Music and SFX carry distinct roles; SFX are optional, and not every movement needs a whoosh.
- In delivery notes, record "timing alignment verified" and "normal-speed audiovisual experience audited" separately. If the latter was not performed, mark it Unverified rather than substituting track presence or waveform alignment.

## Voiceover and Editable Caption Coordination

Generate a caption layer only when the user explicitly requests captions, provides audio or copy to align captions against, supplies a subtitled reference film, or uses spoken narration without on-screen text carrying the lines. For pure motion graphics, music-only pieces, explicit no-caption requests, or scenes where large kinetic typography already displays the same spoken lines synchronously, do not stack an extra bottom caption bar that collides with on-screen copy.

Never guess split timestamps by heuristics for an unsegmented audio clip. Derive caption timing strictly from one of these four real sources:

1. **Speech generation returns timing metadata:** When a completed speech-generation job returns character-level `alignment` or sentence/word-level timing spans in its job or asset metadata (inspected through the host's job-read or asset-read capability), filter out duplicate or empty-word entries, verify text and ordering against `startTime`/`endTime` (or `alignment`), and—when `ffprobe` and `ffmpeg -af silencedetect` are available on the audio file—cross-check leading and trailing active speech boundaries (in mixed-language speech such as Chinese-English, some models shift English word start times, so calibrate start/end against real silence detection) before converting into sentence or word spans.
2. **Timestamp-free speech generation or newly generated per-sentence voiceover:** When the active speech model omits timestamps, do not synthesize an entire long script into one unsegmented audio file. Generate speech per sentence or per beat instead, measure each clip's duration and active speech bounds (via asset/job metadata or `ffprobe` and `ffmpeg -af silencedetect` when available), and assemble caption spans from real container durations and active-speech start/end bounds to prevent clipped words or premature disappearance.
3. **Silent video + user text only (no voiceover):** Do not synthesize dummy voiceover or attempt transcription; plan each cue's start and end directly from short-line breaks and comfortable reading duration, then author the editable caption cues directly in the composition.
4. **Existing voiceover recording + plain script (missing timestamps) or audio without script:** When you already have a long audio file without timestamps, do not regenerate TTS just to obtain timestamps. Import or parse an existing SRT/VTT file if supplied, or use a speech-transcription capability only when one is advertised by the active host. Never base64-encode audio to force-feed a text or vision model, and never download or install local ASR model weights. If no speech-transcription service is available in the active host and no SRT/VTT is supplied, tell the user clearly that automatic speech transcription is unavailable in this environment, ask them to supply the script or SRT/VTT file, and align cues against active speech boundaries (`ffmpeg -af silencedetect` when a decodable audio copy is available).

Keep captions as an editable, structured layer in the motion project—never bake captions into generated video pixels or leave stray duplicate text elements colliding with existing captions:

- **Respect timeline locks and existing caption layers:** When updating copy, styling, or timing in a project that already has captions, update the existing editable caption cues or styles in place (and unlock any `data-timeline-locked` caption track before editing rather than piling loose text nodes on top). Never append a second caption layer blindly and leave old and new cues overlapping.
- **Aggregate timing cleanly in absolute timeline time:** Whenever voiceover uses an in-point trim, playback-rate change (`playbackRate != 1`), or spliced multi-segment TTS clips, compute and aggregate every cue's start and end into absolute timeline time before writing them into a single unified caption track or composition cue array—never double-offset timestamps and never fragment per-sentence voiceover into separate overlapping caption tracks.
- **Sentence vs. word pacing:** Default to sentence- or clause-level caption cues. Use word-by-word highlighting only when explicitly requested and backed by strictly matched, ordered word-level timestamps for the final copy on a single continuous audio source.
- **Use advertised host caption capabilities or native composition source:** If the active host advertises dedicated caption-management actions, use them with the current project revision locks (`expectedRevision`, `expectedVersionId`) and a stable `requestId`. Otherwise, author and update a clean, editable data-driven caption layer directly in the motion project's HTML/CSS/JS composition source via revision-protected motion file writes so future copy, style, and timing edits remain straightforward.

Break lines on natural pauses and short clauses while limiting visible lines per screen. Pick a clean visual treatment (`bar`, `clean`, `outline`, `yellow`, `card`, or `cinema` style) matched to background contrast and film tone, and tune placement (`bottom` / `center` / `top`) and scale around the visual subject, UI details, on-screen headlines, bottom presenter/avatar safe zones, and closing CTA. Before delivery, confirm via motion project inspection/lint and preview or exported frames that an editable, populated caption layer exists (rather than baked pixels or colliding generic title cards), cue copy and sync match the audio timing evidence, and margins stay clean with zero occlusion of key visuals.
