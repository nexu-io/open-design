# Commerce dialogue in Studio

The director Skill asks the planner to check its storyboard before returning it and to separate shared continuity from each shot's visible state. Studio owns the source timing, the accepted estimate and media submission.

## Production path

* The API runs `bridge.py` with isolated Python and JSON on stdin. The bridge prepares the Pilot request and compiles its response. Authentication, billing, media uploads, task ownership and recovery remain in Studio.
* Every new structured Chinese dialogue, including the unchanged example, sends the original script and its preview timeline to the director. The request includes the original wording and numbered speech slots. Local timing labels stay out of the director's cast and shot prompts. The director uses the script to identify the actual participants, who is speaking and where each action happens. A joint utterance occupies one place in the timeline. Other languages and free-form briefs use the general planner.
* Use the same Pilot turn for the cast, speaker assignments and camera directions. Each voice refers to a slot ID so repeated lines and reordered replies keep their original words and timecodes. A missing or duplicate ID affects only that slot. Older responses without IDs must match every slot in order. A direction requires a unique, intact source row, including its label. Unusable readings leave the original slot schedule in place. Resume replays stored readings and verifies the source text and timing before paid calls.
* Keep creative decisions in the director Skill and video guide. Text examples and approved shots belong in tests or the sample picker. Never require a particular label to occur verbatim in the generated prose. If Pilot is unavailable, stop new planning before submitting any media.
* The preview and worker share `shared/drama-ad-template.ts`. The worker rechecks an adapted quote against the selected model before planning. It checks the compiled line text and start times against the accepted timeline before submitting images. Python consumes that timeline directly. Each shot retains its delivery guide for individual retries.
* A user-selected total takes precedence over valid script timings. Untimed Chinese dialogue uses the shared speech estimate, including prices, punctuation, speaker changes and a short staging allowance. Use the live model catalog to fit cuts after estimating the duration. The `commerce-dialogue/feed` identifier pins this behavior for replay. The old 45-second minimum and five-shot minimum apply only when verifying a previously purchased `commerce-dialogue` timeline.
* When resuming a saved `commerce-dialogue/yam-v1` job, the worker verifies its original text and historical timecodes. The preview never assigns this ID to new jobs.
* A product photo can guide the turnaround. Video takes the approved sheet as a reference. AMR models must preserve the shot duration and selected output geometry. Portrait (9:16) remains the default. Landscape (16:9) uses the same independent 3:2 cast sheet, native wide composition, and a landscape subtitle canvas. The worker requires a compatible catalog entry before generating and refuses clips that do not match the chosen frame. The worker checks all delivered clips and returns failed indices for explicit retry.
* The media worker runs `finish_adapter.py` in a fresh directory with local files and CJK fonts. Hand-timed captions, alternate voices and picture edits belong to the recordings they were reviewed against. Never attach the demo edit lists to new video.
* The director supplies literal keywords for each plan. Caption wrapping protects these terms and numeric amounts when they fit on a line. The same terms drive burned-in highlights. A missing keyword list leaves only numeric highlighting enabled.
* Both finishing paths use `drama_caption_sync.py` on each shot's normalized audio before music. Subtitle boundaries follow sustained speech-band activity with room for consonants and gaps for longer pauses. Estimated timecodes provide a fallback for quiet, noisy or ambiguous tracks. Acoustic alignment leaves the source audio and video speed unchanged.

## Fixed settings and clip revisions

* Each script can pin one uploaded or separately generated location image. Generating a new image requires an explicit charge confirmation. A pending receipt can be checked again without another submission.
* Use the requested medium and reference roles first, then the story. The 3:2 layout organizes identities and props without prescribing a photographic style. An adjustment starts with the exact displayed image and the current change request. A fresh generation uses the latest full brief and original inputs. Reference generation uses the new references. The product photo stays authoritative for the product alone.
* Each revision stores its own visual direction. Restore the direction with its asset. Keep image-order instructions and local reference numbers out of videos. Apply standalone notes only within their cast or location scope. Preserve the same approved references, dialogue, blocking and timing when retrying clips.
* Keep the cast sheet as the first video reference. The template incorporates any product into the sheet. The general planner may also pass a standalone product reference. The location is always last. Check asset permissions, model capacity and framing before billing.
* A single clip can be revised in its reroll confirmation. Preserve the original timing, words, voices, references and delivery guide. Replace only the reviewed camera block. Historical prompts that cannot be separated safely retain their original retry action.

## Validation

Run `node --experimental-strip-types --test tests/cloud/workflow-apps*.test.ts` with Python, NumPy, FFmpeg, ffprobe and libass installed for full coverage. Check aligned SRT and burned text against audible speech in each clip.

The historical six-shot cut lives in `tests/cloud/fixtures/commerce-dialogue-authored.json` and `tests/cloud/fixtures/commerce-dialogue-cast.txt`. Its test reconstructs the approved prompts using the original cue timings from `shared/drama-ad-example.json`. The golden digest covers a compact UTF-8 JSON array of the cast followed by six prompts. Keep these fixtures independent of the production planner. The sample script submitted in Studio receives fresh direction through Pilot.

## Acknowledgements

The reference fixtures come from the approved OpenTV-script-to-ad-multirole.zip. The archived director.py has SHA-256 `82b2e310feca51b1af8f1e64c7a299e597d28d7e106c720aa9e55dc17a139ba5`.
