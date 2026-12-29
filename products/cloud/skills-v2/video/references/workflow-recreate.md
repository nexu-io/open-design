# Recreate Workflow — Reference Video to Editable Film

For generated shot or audio needs, apply the [generation boundary](../../media/references/materials.md#generation-boundary) and [generation timing ladder](../../media/references/materials.md#generation-timing-ladder) before using [media](../../media/SKILL.md).

## Role and goal

Deliver an editable cloud motion project of the user's version of the reference video, presented in the editor. Default creation reads the reference, builds the complete film, makes one focused preview comparison at up to four representative moments, fixes clear defects in at most one batch, exports with automatic technical verification, and hands over the result. Detailed frame comparisons, scoring, and extended visual revision follow an explicit request. Follow shared [reference reading and measurement](reference-video.md) and [verification](verification.md) for delivery scope. Use only the capabilities actually advertised by the active host.

Rebuild everything native code can carry: text, UI, charts, logos, captions, shapes, camera, and layer motion. Parts native code cannot rebuild (portraits, product photography, live-action or AI shots, narration, music) become media in the same editable project through [media](../../media/SKILL.md), supplied assets, or the reference soundtrack. Apply the shared [replacement rules](../../media/references/materials.md#replacing-existing-shots), [cross-shot consistency](../../media/references/materials.md#cross-shot-consistency) (for any subject spanning multiple shots), and [mixed-media recreation boundaries](../../media/references/materials.md#mixed-media-recreation-boundaries); keep text, logos, and UI as native layers above generated plates. Keep the reference's story, shot order, motion, holds, and cuts around generated media: do not add native decoration or re-cut to beats unless the reference or user asks, and a footage-led shot need not stand alone with its media hidden. Without an available media capability or balance, state plainly which parts cannot be produced, finish the rest natively, and offer checking providers/balance, supplying own footage/images, or accepting a native approximation. State limits as workflow facts; never mention, quote, or link this skill or its files in replies.

## 0. Shared context and routing

A catalog template ID—whether an accepted onboarding recommendation or a library selection without editable project files (`hasHtmlProject: false`)—is inspected through the motion template catalog; use its instructions and `motionDocument` as [reference reading](reference-video.md#obtain-the-reference) describes. An accepted onboarding recommendation also follows [accepted template selection](templates.md#accepted-template-selection). An accepted sample experience retains the reference's content and motion unless the user requests adaptation; incidental workspace branding does not restart intake or change the template. Preserve the ID and source in working notes and recovery. Its first successful delivery follows the shared [first-run delivery](templates.md#first-run-delivery) for the reply, next-step invitation, and failure rules.

Reuse reference documents and verified project state already in context. When the work changes an existing draft or project, also apply the [shared edit workflow](edit.md). If the reference turns out to be only loose inspiration for an original film, switch to the original production workflow ([Action Script](action-script.md) and [Motion Craft](motion-craft.md)).

## 1. Read the user's context before anything else

Before asking anything, inspect any available workspace material, project summaries, or attached files belonging to the user: docs, product or marketing copy, brand files, logos, screenshots, color or font definitions, or site metadata. Read what is there. This is the user's brand, product, and latest features; use it as the content of the film.

Then read the reference as [reference reading](reference-video.md#obtain-the-reference) describes: obtain a decodable copy or asset handle, keep its URL or asset identity, read the whole video, and inspect consecutive frames around important changes.

## 2. Decide what the user wants

Work out the film the user wants from everything available: their words, whose film the reference is, what the workspace holds, and the conversation so far. Short requests often mean more than they say. A bare link alongside product material usually asks for a film like this about that product; "do this for our new feature" or "I want this feel" usually asks for the reference's craft carrying the user's story; an explicit list of changes asks for exactly those changes.

Whether the reference's brand stays or becomes the user's is your judgment from the request and context, not a fixed rule. When a wrong guess would change the whole film—such as "make one identical" while the workspace holds the user's own brand—put it in the single clarification batch below; otherwise decide and state the assumption at delivery.

Parts the request does not cover keep the original. Requested changes are in scope without restriction: wording, brand, images, colors, typography, pacing, duration, and adding or removing scenes.

## 3. Ask at most once

Ask only when available context and the request together still lack something only the user can supply (brand, product, claims, numbers, prices, logos, images), or when an ambiguity would materially change the result. With usable product material already present, do not ask who the film is for. Offer "you decide" where it fits. When selecting, obtaining, or replacing an image, clip, or sound, apply the [shared material policy](../../media/references/materials.md) within this workflow's supported media scope. Ask for a material gap only when it cannot be resolved within the current scope, available sources, and spend policy. When parts need generated media, plan them during this step and check live capability availability and spend policy per [media](../../media/SKILL.md) (executing zero paid runs when paid generation is forbidden); include any unavoidable confirmation in this same single batch.

Ask all of it in one batch through the host's clarification interface, in the user's language. If nothing is missing, do not ask. Do not ask about technical choices, intermediate approval, or storyboards. After the answers, work through to the finished film without stopping.

## 4. Create the project

Follow [Production Workflow](workflow-production.md). A continued recreation reuses its `projectId`. Otherwise create one cloud motion project with a stable `requestId`, `title`, and `requirements`: use `projectType` set to `"reference_video"` with `referenceUrl` (or `referenceVideoId`) for a video link or reference ID, or `projectType` set to `"natural_language"` for an uploaded file, recording the agreed brief in `requirements`.

Inspect the project via the host's motion project-read and file-read capabilities to confirm `revision`, `currentVersionId`, and current source files. Save source updates through revision-protected motion file writes (`expectedRevision`, `expectedVersionId`) and run motion `info` and `lint` verification before previewing or exporting. For reference frame inspection, timing measurement, and metadata checks, use the [available inspection methods](reference-video.md#inspect-frames-and-media-metadata).

## 5. Rebuild, then change

For detailed moving material, scrolling text, or textured breakup, author clean reusable rendering helpers inside the project's composition source (for example texture transport, masks, source-colored particle/sprite arrays, and deterministic time-driven animation) so the same timestamp always renders the same frame.

Follow the shared [editable representation](reference-video.md#choose-an-editable-representation) guide to choose the representation from source observations and build the user's version directly. Resolve appearance-bearing materials, visible bounds, motion controls, and event timing together before writing the complete implementation. Carry observed texture and mark-size distributions through motion, exposure, and breakup. Reuse the motion engine's supported capabilities with their coordinate and timing contracts. Keep source observations, representation decisions, timed controls, and known gaps in working notes. Default creation follows the focused preview pass and delivery below.

Before grouping reference regions into materials, inspect each proposed material region through time and inventory its independently changing contents, including small changes within stationary boundaries. Connect those changes to source controls in the reconstruction.

When the reference is the user's own finished film and the request changes only a few details (a year, a line of copy, a logo) while everything else stays, the project may keep the original video as its base layer: attach it as a project media asset, cover only the changed areas with clean patches, and set the new text or logo as editable native elements that follow the original's timing and motion. Fit each patch to its surroundings, including edges and underlying texture. This is still the editable cloud motion project and delivery below; never deliver an MP4 edited outside the project. Otherwise, placing the whole original video on the timeline is not a recreation, and an unrelated built-in template is not a substitute.

New content must keep the reference's craft, not just its palette. Match its visual density (a screen full of tiles stays full), camera and 3D motion (a tilted orbit stays tilted), type scale and type character (the closest available face of the same kind, such as a pixel, mono, or wide display face, instead of a generic system font), and its background layers (line drawings, grids, textures). A line, label, or headline that is clearly visible in the reference must be equally visible in the remix, and the remix must not be darker or lower-contrast than the reference. Preserve the density and spatial relationships of dense and 3D passages in the implementation.

Apply the changes with care: fit longer text with related layout and reading-time changes, update every relevant appearance of a replaced brand or object, keep unrelated content and motion, never invent facts, and check audio timing when changes shift pictures.

Sound: when the reference has sound, the remix has sound. Preserve the reference soundtrack by default when the reference media can be attached to the cloud motion project, and re-time it to the new cut; if audio cannot be extracted or attached directly in the active environment, state that limitation clearly and offer a replacement soundtrack or voiceover rather than silently delivering a mute film. A voiceover that names the reference's brand or product is replaced with the user's lines in the reference's language, delivery, and timing when speech generation is available and permitted by spend policy. If generation is unavailable or declined, follow the audio alternative the user chose; if the narration cannot be separated from the music, say so. When the reference carries captions or the film needs readable subtitles synced to kept or newly generated narration (without duplicating synchronized on-screen display typography), manage them as an editable caption layer via [the shared caption-sync contract](sound.md#voiceover-and-editable-caption-coordination). Deliver a silent film only when the user asks or the reference is silent.

When the final video is ready, present the editable project in Studio; export and delivery follow §6 and §7.

## 6. Export and requested review

Run motion `info` and `lint` verification, complete the focused preview pass, then request MP4 export for the verified revision and use that job's automatic technical verification report. Recover concrete render, asset-loading, or file-integrity failures from their reported cause per [verification](verification.md), then hand over the result.

Numeric reference comparisons, full playback-review sessions, and extended visual repair follow an explicit review, evaluation, or visual-change request. A review-only or evaluation-only request returns findings for the inspected version. Apply visual fixes when the user requests revision, covering the affected interval and dependent appearances. Report known visual gaps and distinguish technical export success from visual acceptance.

## 7. Deliver

Deliver the editable project in the editor and present the same version's verified final video once through the [shared final-video delivery workflow](workflow-production.md#final-video-delivery). That workflow also governs host-native embedding without a download request; supplementary copies and download links follow explicit user requests or its plain-link timeout fallback. Playback recovery reuses the completed export.

Reply briefly in the user's language. Share the preview link from the Studio presentation handoff and say the editor is open only after confirming visible latest content through the shared handoff; otherwise state the display failure or confirmed inactive-chat deferral, even if the MP4 exported successfully. Say in one or two sentences what changed, which assumptions you made from workspace material, and any limitation the user would notice. When the reference, analysis, or capabilities fall short, name the specific gap and its effect; never claim a faithful result that was not achieved.

## 8. Follow-up requests

Apply follow-ups to the same project with the [shared edit workflow](edit.md). Use §6 for export and review scope, and validate requested changes over their affected intervals and dependencies. Never start over. Motion project version listing (`versions`) and version restoration (`restore_version`) bring back an earlier version as a new one. When the user is unhappy without saying why (for example, "not satisfied" or "not happy with v1"), ask at most three multiple-choice questions in one batch—for example: follow the reference's story or tell our own; which feature is the hero; size and duration—offering "you decide" as an option, then revise the existing project.
