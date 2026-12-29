# Commercials, Music MVs & Game PV Trailers

Specialized multi-shot canvas workflows for 15-second vertical commerce/UGC performance ads, studio product hero showcases, BPM-locked music videos, and game PV trailers built from user-uploaded captures.

## 1. 15-second vertical 9:16 commerce & UGC performance ad

Combine real user-uploaded product photography, presenter lip-sync, upbeat voiceover, and subtitle-safe conversion framing:

### Four-beat 15s conversion architecture

| Beat | Duration | Visual structure | Audio & copy role |
| --- | --- | --- | --- |
| Beat 1 · Pain Hook | `3s` | Relatable frustration close-up (`text-to-image` -> `image-to-video`) | Punchy question hook arresting scroll |
| Beat 2 · Hero Product Reveal | `4s` | Uploaded product photo -> `image-to-image` -> `reference-to-video` | Core differentiator + crisp SFX punctuation |
| Beat 3 · Presenter Testimonial | `5s` | Talking-head clip with native `generateAudio: true` (or clip + TTS -> `lipsync` only when live discovery confirms lipsync) | Authentic UGC testimonial line |
| Beat 4 · CTA End Card | `3s` | Clean studio composition -> subtle `image-to-video` push | Offer reminder with unobstructed bottom safe zone for SRT and CTA |

### Compliance & stitch checks

- Never fabricate discounts, medical claims, certifications, or unprovided product specifications—preserve exact user-supplied SKU facts only.
- Wire `voiceover`, upbeat `bgm` (ducked at `0.25`), `sfx`, and timed `.srt` subtitles into the `editor` node, verifying `9:16` parity across all beats before staged quote confirmation.

## 2. Studio product hero & multi-angle showcase

Turn uploaded product photos (or a detailed SKU brief) into luxury commercial stills and stabilized motion shots without warping logos or packaging geometry:

1. **Preserve exact SKU geometry:**
   - Wire the uploaded source product image directly into every `image-to-image` and `reference-to-video` node (never overwrite the original uploaded asset).
   - Anchor every prompt explicitly: *"keep exact product silhouette, label typography, proportions, and surface finish from reference image."*
2. **Three canonical commercial angles:**
   - **Hero 3/4 studio shot:** Softbox rim highlight, matte stone or slate podium, generous negative space for brand lockup.
   - **100mm macro material detail:** Tight focus on brushed metal, condensation droplets, glass refraction, or woven texture.
   - **Lifestyle context shot:** Product resting naturally in sunlit marble, desk, or studio setting matching target brand mood.
3. **Upscale & stabilized motion:**
   - Chain an image upscale step before hero export or video animation when detail sharpness is critical.
   - Use slow, stabilized trajectories (*"slow 30-degree orbital pan"*, *"gentle linear dolly push"*) and select a live video capability suited for clean glass/liquid reflections via live discovery.

## 3. BPM music MV beat storyboard

Lock visual cuts and energy escalation tightly to musical phrasing (`Intro -> Verse -> Pre-Chorus -> Chorus / Drop -> Outro`):

1. **Master audio first:**
   - If the user uploads a song file, inspect its exact duration and section timings before wiring shots.
   - If generating an original track, plan a music generation node via live capability discovery and confirm the beat map before Stage 4 spend.
   - Verify `sum(shot.durationSec)` matches the target segment length (within `<= 2s` tolerance).
2. **Musical energy to visual grammar:**
   - **Verse:** Contained 50mm medium/close-up framing, restrained palette, slower internal tension.
   - **Pre-Chorus:** Rising momentum—slow dolly-in close-up, faster environmental motion, pulsing practical light.
   - **Chorus / Drop:** Kinetic release—hero orbit or crane reveal, high-contrast rim lighting, energetic cutting rhythm.
3. **Optional vocal performance lip-sync:**
   - For chorus singing cuts, chain the singer clip + vocal audio stem into a `lipsync` video node **only** when live capability discovery confirms a lipsync capability is available; otherwise frame stylized performance/cutaways synced to the master music stem.
4. **Beat-synced assembly:** Wire the master track as the primary `bgm`/music stem, align lyrics as optional `.srt` captions, and verify audio/video duration parity after stitching.

## 4. Game gameplay & concept PV trailer (from uploaded captures)

Blend real studio gameplay footage and splash art with AI world-building cutaways, narration, SFX, and epic BGM into a `16:9` (widescreen storefront) or `9:16` (mobile UA) trailer:

> **Cloud asset boundary (no cross-studio auto-mount):** TV Studio does not automatically mount or read files from another Studio's project directory. Always build Game PV trailers exclusively from **user-uploaded gameplay captures, splash art, character sheets, and logos**. If the user has not attached gameplay captures yet, ask them to upload their clips/images (or offer a Stage 1 storyboard plan + missing-asset list until uploads arrive).

### 30-second four-beat PV structure

1. **World Hook (`0–5s`):** Atmospheric establishing AI cutaway (crane reveal) paired with dramatic narration.
2. **Hero Character Reveal (`5–10s`):** User-uploaded splash art wired into controlled `image-to-image` or `reference-to-video` hero orbit.
3. **Gameplay Montage Intercut (`10–22s`):** Interleave real user-uploaded gameplay captures (**zero AI morphing, zero AI generation spend**) with 1–2 short AI impact/transition cutaways and crisp SFX hits.
4. **Boss Climax & Title Slate (`22–30s`):** High-contrast silhouette climax into clean title lockup card and epic BGM swell.

### Transparency & parity rules

- In the staged quote breakdown, explicitly distinguish **real uploaded gameplay clips (zero generation credits)** from **AI cutaway / VO / SFX / BGM nodes (quoted credits)**.
- Enforce uniform aspect ratio (`16:9` or `9:16`) across uploaded captures and AI cutaways before stitching with timed narration subtitles.
