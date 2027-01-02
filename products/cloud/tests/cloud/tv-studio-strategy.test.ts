import { tvInteractiveHandoff, parseTvInteractiveSelection } from '../../shared/tv-interactive-handoff.ts';
import { OPENDESIGN_KERNEL_TOOLS } from '../../shared/opendesign-kernel-tools.ts';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildBusinessInstructions,
  buildCloudHostEnvironment,
  buildPilotInstructions,
  BUSINESS_INSTRUCTIONS_MAX_CHARS,
  PILOT_INSTRUCTIONS_MAX_BYTES,
  PILOT_INSTRUCTIONS_VERSION,
} from '../../gateway/cloud/pilot/instructions.ts';
import {
  formatTvCanvasSummary,
  formatTvCanvasTurnContext,
  TV_CANVAS_CONTEXT_TAG,
  TV_CANVAS_SUMMARY_MAX_BYTES,
} from '../../gateway/cloud/pilot/tv-canvas-summary.ts';
import { checkSkillsV2, EXPECTED_SKILLS_V2 } from '../../scripts/check-skills-v2.ts';
import { CLOUD_SKILLS, frontMatterValue } from '../../scripts/upload-cloud-skills.ts';
import { adaptationTurnGuidance } from '../../gateway/cloud/pilot/tv-adaptation.ts';
import type { SuperAgentMessage } from '../../shared/super-agent.ts';
import { RuntimeEnv } from '../../shared/runtime-env.ts';
import {
  resolveTvAdvancedCapabilities,
  TV_ADVANCED_ACTION_IDS,
  TV_ADVANCED_ACTIONS_ENV,
} from '../../shared/tv-capabilities.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

describe('TV Studio SuperAgent Strategy (L1 / L2 / L3 / L4)', () => {
  it('L1 raises char cap +10% (3600 -> 3960), preserves existing rules verbatim, and adds TV Studio identity + spend discipline', () => {
    assert.equal(BUSINESS_INSTRUCTIONS_MAX_CHARS, 3960);
    const l1 = buildBusinessInstructions();
    assert.ok(l1.length <= BUSINESS_INSTRUCTIONS_MAX_CHARS, `L1 length ${l1.length} > ${BUSINESS_INSTRUCTIONS_MAX_CHARS}`);
    assert.ok(Buffer.byteLength(l1, 'utf8') < 4096, `L1 UTF-8 bytes ${Buffer.byteLength(l1, 'utf8')} >= 4096`);

    // Existing Game/Design/Motion rules preserved
    assert.match(l1, /playable browser games, 16:9 slide decks \(PPT\/slides\), documents, interactive prototypes, posters and store covers, editable Motion videos/);
    assert.match(l1, /Single-player games only/);
    assert.match(l1, /draw in code \+ Web Audio and state coded vs\. generated \(Game\/Design\/Motion\)/);

    // Incremental TV Studio identity + decline fallback + Stage 1 zero-spend / staged quote confirmation
    assert.match(l1, /TV Studio narrative AI video canvases \(short dramas, motion comics, commercial films, music MVs, interactive stories\)/);
    assert.match(l1, /for TV Studio deliver a complete script\/storyboard plan and missing-asset list instead of code-drawn video/);
    assert.match(l1, /TV Studio builds Stage 1 canvases at zero spend and requires human confirmation on staged credit quote cards for paid runs/);

    // No static skill-name routing entry or legacy tool leaks (only `<opendesign_*>` L4 XML tags are allowed in L1)
    assert.equal(l1.includes('`tv`'), false, 'L1 must not hardcode a static routing entry for `tv`');
    assert.doesNotMatch(l1, /\b(?:tv|opentv|openmotion)_[a-z0-9_]+\b/i);
    assert.doesNotMatch(l1, /(?<!<)opendesign_(?:discover|project_|file_|asset_|catalog|studio_action|verify|capability_run|job_|present|publish)/i);
  });

  it('L2 raises combined byte cap +10% (16384 -> 18022), defers version bump, and stays Prism-clean positive and env-agnostic', () => {
    assert.equal(PILOT_INSTRUCTIONS_MAX_BYTES, 18022);
    assert.ok(PILOT_INSTRUCTIONS_VERSION >= 39, 'PILOT_INSTRUCTIONS_VERSION must be at least 39');

    const full = buildPilotInstructions();
    const l2 = buildCloudHostEnvironment();

    assert.ok(Buffer.byteLength(full, 'utf8') < PILOT_INSTRUCTIONS_MAX_BYTES);

    // Positive-declarative TV cloud host guidance
    assert.match(l2, /TV Studio(?: projects)? \(`studio="tv"`\) (?:is|are) cloud-managed/);
    assert.match(l2, /1-hop node/);
    assert.match(l2, /action="canvas_author"/);
    assert.match(l2, /verifier="canvas_audit"\s*\|\s*"interactive_audit"/);
    assert.match(l2, /stage_produce/);
    assert.match(l2, /Paid TV (?:media )?generation.*(?:explicit )?human confirmation/i);
    assert.match(l2, /never (?:bypassed by auto-allow|auto-allowed)/i);
    assert.match(l2, /<= 20%.*retake cap/i);
    assert.match(l2, /run independent read-only lookups.*in parallel/i);
    assert.match(l2, /action="bind_node_asset".*uploadId/i);
    assert.match(l2, /adapt_drama.*analyze first.*uploadId for an attached video.*local video upload/i);
    assert.match(l2, /background=true.*without polling.*relationships.*draft_script.*approval build_workflow.*analysisId\/runId/i);
    assert.doesNotMatch(l2, /direct public MP4 URLs|videoUrl for platform links/);
    assert.match(l2, /Advanced TV actions \(`adapt_drama`, `sculta_3d`, `interactive_story`\) follow live capability discovery and runtime readiness/);

    // Prism-clean: no dynamic negative patches and zero env var or legacy tool leaks
    assert.equal(l2.includes('Disabled advanced TV actions'), false);
    assert.equal(full.includes(TV_ADVANCED_ACTIONS_ENV), false);
    assert.doesNotMatch(full, /\b(?:tv|opentv|openmotion)_[a-z0-9_]+\b/i);
  });

  it('SSOT env flag APP_TV_ADVANCED_ACTIONS aligns default readiness with cloudFeatures (Sculta3D=false) and stays decoupled from Prism L2', () => {
    assert.equal(TV_ADVANCED_ACTIONS_ENV, 'APP_TV_ADVANCED_ACTIONS');
    assert.equal(TV_ADVANCED_ACTIONS_ENV, RuntimeEnv.nameOf('tvAdvancedActions'));
    assert.deepEqual([...TV_ADVANCED_ACTION_IDS], ['adapt_drama', 'sculta_3d', 'interactive_story']);

    // Default when unset or blank: matches cloudFeatures (Sculta3D: false)
    for (const env of [{}, { [TV_ADVANCED_ACTIONS_ENV]: '' }, { [TV_ADVANCED_ACTIONS_ENV]: '   ' }]) {
      const resolved = resolveTvAdvancedCapabilities(env);
      assert.deepEqual(resolved.flags, {
        adapt_drama: true,
        sculta_3d: false,
        interactive_story: true,
      });
      assert.equal(resolved.allEnabled, false);
      assert.deepEqual(resolved.enabled, ['adapt_drama', 'interactive_story']);
      assert.deepEqual(resolved.disabled, ['sculta_3d']);
    }

    // Explicit all-on values enable all 3 (including sculta_3d)
    for (const raw of ['1', 'true', 'YES', 'on', 'all']) {
      assert.deepEqual(resolveTvAdvancedCapabilities({ [TV_ADVANCED_ACTIONS_ENV]: raw }).flags, {
        adapt_drama: true,
        sculta_3d: true,
        interactive_story: true,
      });
    }

    // All-off values disable all 3
    for (const raw of ['0', 'false', 'NO', 'off', 'none']) {
      assert.deepEqual(resolveTvAdvancedCapabilities({ [TV_ADVANCED_ACTIONS_ENV]: raw }).flags, {
        adapt_drama: false,
        sculta_3d: false,
        interactive_story: false,
      });
    }

    // Selective CSV subset & unknown tokens fail closed
    assert.deepEqual(resolveTvAdvancedCapabilities({ [TV_ADVANCED_ACTIONS_ENV]: 'adapt_drama, sculta_3d' }).flags, {
      adapt_drama: true,
      sculta_3d: true,
      interactive_story: false,
    });
    assert.deepEqual(resolveTvAdvancedCapabilities({ [TV_ADVANCED_ACTIONS_ENV]: 'unknown_flag' }).flags, {
      adapt_drama: false,
      sculta_3d: false,
      interactive_story: false,
    });

    // Prism-baked L2 output is identical regardless of runtime APP_TV_ADVANCED_ACTIONS env value
    const baselineL2 = buildCloudHostEnvironment();
    const prior = process.env[TV_ADVANCED_ACTIONS_ENV];
    try {
      process.env[TV_ADVANCED_ACTIONS_ENV] = 'false';
      assert.equal(buildCloudHostEnvironment(), baselineL2);
      process.env[TV_ADVANCED_ACTIONS_ENV] = 'all';
      assert.equal(buildCloudHostEnvironment(), baselineL2);
    } finally {
      if (prior === undefined) delete process.env[TV_ADVANCED_ACTIONS_ENV];
      else process.env[TV_ADVANCED_ACTIONS_ENV] = prior;
    }
  });

  it('L4 compact TV canvas summary stays strictly <= 250 UTF-8 bytes and fails open when absent', () => {
    assert.equal(TV_CANVAS_SUMMARY_MAX_BYTES, 250);

    // Fail-open when no TV canvas is attached or input is empty/invalid
    assert.equal(formatTvCanvasSummary(undefined), undefined);
    assert.equal(formatTvCanvasSummary(null), undefined);
    assert.equal(formatTvCanvasSummary('   '), undefined);
    assert.equal(formatTvCanvasSummary({ projectId: '  ' }), undefined);
    assert.equal(formatTvCanvasTurnContext(undefined), undefined);
    assert.equal(formatTvCanvasTurnContext(null), undefined);

    // Standard compact TV canvas summary matches canonical fields
    const sample = {
      projectId: 'tv-proj-42',
      canvasId: 'canvas-ep1',
      revision: 7,
      aspectRatio: '9:16',
      stage: 'keyframes',
      nodeCount: 14,
      readyCount: 6,
      edgeCount: 18,
      pendingQuoteId: 'q-901',
      activeJobs: 2,
    };
    const summary = formatTvCanvasSummary(sample);
    assert.equal(
      summary,
      'TV project=tv-proj-42 canvas=canvas-ep1 rev=7 9:16 stage=keyframes nodes=14(ready=6) edges=18 quote=q-901 jobs=2',
    );
    assert.ok(Buffer.byteLength(summary!, 'utf8') <= TV_CANVAS_SUMMARY_MAX_BYTES);

    const wrapped = formatTvCanvasTurnContext(sample)!;
    assert.ok(wrapped.startsWith(`<${TV_CANVAS_CONTEXT_TAG}>`));
    assert.ok(wrapped.endsWith(`</${TV_CANVAS_CONTEXT_TAG}>`));
    assert.ok(Buffer.byteLength(wrapped, 'utf8') <= TV_CANVAS_SUMMARY_MAX_BYTES);
    assert.equal(
      wrapped,
      `<${TV_CANVAS_CONTEXT_TAG}>TV project=tv-proj-42 canvas=canvas-ep1 rev=7 9:16 stage=keyframes nodes=14(ready=6) edges=18 quote=q-901 jobs=2</${TV_CANVAS_CONTEXT_TAG}>`,
    );

    // Adversarial long multi-byte CJK, XML chars, NULs, and newlines stay valid UTF-8 and <= 250 bytes
    const adversarial = formatTvCanvasTurnContext({
      projectId: '短剧<&>"\0\n' + '剧'.repeat(120),
      canvasId: '画布-' + '镜'.repeat(80),
      revision: 'rev-99999999999999999999',
      aspectRatio: '9:16',
      stage: 'video_audio_stitch',
      nodeCount: 99,
      readyCount: 42,
      edgeCount: 140,
      pendingQuoteId: 'quote-' + 'q'.repeat(60),
      activeJobs: 5,
    })!;
    assert.ok(Buffer.byteLength(adversarial, 'utf8') <= TV_CANVAS_SUMMARY_MAX_BYTES);
    assert.ok(adversarial.startsWith(`<${TV_CANVAS_CONTEXT_TAG}>`));
    assert.ok(adversarial.endsWith(`</${TV_CANVAS_CONTEXT_TAG}>`));
    assert.equal(adversarial.includes('\0'), false);
    assert.equal(adversarial.includes('\n'), false);
    assert.equal(adversarial.includes('\uFFFD'), false);
    assert.match(adversarial, /&lt;&amp;&gt;/);

    // Heavily XML-escaped inputs must NEVER collapse to undefined and must stay <= 250 UTF-8 bytes
    const manyAmps = formatTvCanvasTurnContext('&'.repeat(100));
    assert.ok(manyAmps, 'formatTvCanvasTurnContext("&".repeat(100)) must not collapse to undefined');
    assert.ok(manyAmps.startsWith(`<${TV_CANVAS_CONTEXT_TAG}>&amp;`));
    assert.ok(manyAmps.endsWith(`&amp;</${TV_CANVAS_CONTEXT_TAG}>`));
    assert.ok(Buffer.byteLength(manyAmps, 'utf8') <= TV_CANVAS_SUMMARY_MAX_BYTES);

    const ampProject = formatTvCanvasTurnContext({ projectId: '&'.repeat(64) });
    assert.ok(ampProject, 'formatTvCanvasTurnContext({ projectId: "&".repeat(64) }) must not collapse to undefined');
    assert.ok(ampProject.startsWith(`<${TV_CANVAS_CONTEXT_TAG}>TV project=&amp;`));
    assert.ok(ampProject.endsWith(`&amp;</${TV_CANVAS_CONTEXT_TAG}>`));
    assert.ok(Buffer.byteLength(ampProject, 'utf8') <= TV_CANVAS_SUMMARY_MAX_BYTES);

    const mixedEscapes = formatTvCanvasTurnContext('<>&'.repeat(80));
    assert.ok(mixedEscapes, 'heavily escaped mixed XML chars must stay defined');
    assert.ok(Buffer.byteLength(mixedEscapes, 'utf8') <= TV_CANVAS_SUMMARY_MAX_BYTES);
    assert.equal(mixedEscapes.includes('&am</'), false, 'must never split XML entities');
  });

  it('L3 registers 9 skills and separates video deliverables within the 450-character budget', async () => {
    assert.equal(EXPECTED_SKILLS_V2.length, 9);
    assert.deepEqual([...CLOUD_SKILLS], [...EXPECTED_SKILLS_V2]);
    assert.ok((EXPECTED_SKILLS_V2 as readonly string[]).includes('tv'));

    const [mediaMd, videoMd, tvMd] = await Promise.all([
      readFile(path.join(REPO_ROOT, 'skills-v2/media/SKILL.md'), 'utf8'),
      readFile(path.join(REPO_ROOT, 'skills-v2/video/SKILL.md'), 'utf8'),
      readFile(path.join(REPO_ROOT, 'skills-v2/tv/SKILL.md'), 'utf8'),
    ]);

    const mediaDesc = frontMatterValue(mediaMd, 'description');
    const videoDesc = frontMatterValue(videoMd, 'description');
    const tvDesc = frontMatterValue(tvMd, 'description');

    for (const [name, desc] of [['media', mediaDesc], ['video', videoDesc], ['tv', tvDesc]] as const) {
      assert.ok(desc.length > 0 && desc.length <= 450, `${name} description ${desc.length} chars > 450`);
    }

    const [media, mediaExclusions] = mediaDesc.split(/Do NOT trigger for/i);
    const [video, videoExclusions] = videoDesc.split(/Do NOT trigger for/i);
    const [tv, tvExclusions] = tvDesc.split(/Do NOT trigger for/i);

    const standalone = /standalone [^,()]*clips \(media\)/i;
    const narrative = /multi-shot narrative [^,()]*\(tv\)/i;
    const motion = /code-rendered motion [^,()]*\(video\)/i;
    assert.match(media, /standalone AI video clips/i);
    assert.match(media, /subject or visual style/i);
    assert.match(mediaExclusions, narrative);
    assert.match(mediaExclusions, motion);

    assert.match(video, /code-rendered editable motion graphics/i);
    for (const category of [/kinetic typography/i, /data explainers/i, /UI demos/i, /motion templates/i]) {
      assert.match(video, category);
    }
    assert.match(videoExclusions, narrative);
    assert.match(videoExclusions, standalone);
    assert.doesNotMatch(videoDesc, /\b(?:anime|manga|stylized|style|HTML|GSAP)\b/i);

    assert.match(tv, /multi-shot narrative AI video/i);
    for (const category of [
      /short dramas/i, /stylized anime/i, /motion comics/i, /commercial/i, /music MVs/i,
      /uploaded game captures/i, /drama adaptation/i, /3D white-box spatial blocking/i, /interactive/i,
    ]) {
      assert.match(tv, category);
    }
    assert.match(tvExclusions, standalone);
    assert.match(tvExclusions, motion);
  });

  it('L3 skills-v2/tv includes 1 entry + 6 pure-semantic manuals with zero tool/model/desktop leaks and strict spend/asset boundaries', async () => {
    const tvDir = path.join(REPO_ROOT, 'skills-v2/tv');
    const refsDir = path.join(tvDir, 'references');
    const expectedRefs = [
      'casting-and-cinematography.md',
      'commercial-mv-trailer.md',
      'drama-adaptation.md',
      'interactive-drama.md',
      'short-and-comic-drama.md',
      'spatial-3d-blocking.md',
    ];
    const actualRefs = (await readdir(refsDir)).filter(name => !name.startsWith('.')).sort();
    assert.deepEqual(actualRefs, expectedRefs);

    const entry = await readFile(path.join(tvDir, 'SKILL.md'), 'utf8');
    for (const ref of expectedRefs) {
      assert.ok(entry.includes(`(references/${ref})`), `skills-v2/tv/SKILL.md must link references/${ref}`);
    }

    // 4-stage creator spend discipline in entry SKILL.md
    assert.match(entry, /Stage 1 — Direct Canvas & Blueprint Build \(Zero Spend\)/);
    assert.match(entry, /Stage 2 — Checkpoint A: Character Casting & Reference Anchors \(Confirmed Quote Card\)/);
    assert.match(entry, /Stage 3 — Checkpoint B: Shot Keyframes \/ Comic Panels \(Confirmed Quote Card\)/);
    assert.match(entry, /Stage 4 — Checkpoint C: Video Clips, Audio Stems & Final Stitch \(Confirmed Quote Card\)/);
    assert.match(entry, /<= 20%.*retake budget cap/i);

    // Pure-semantic cloud-first purity audit across all 7 markdown files
    const forbiddenLeakRe = /\b(?:opendesign|openmotion|opentv|tv)_[a-z0-9_]+\b|nano-banana|seedream|happywan|magi-2|minimax\/h3|flux-3|kling|seedance|gpt-image|deepseek|qwen|elevenlabs|veed\/lipsync|atlascloud|\bbyok\b|electron|yt-dlp|sculta-3d|sculta-mcp|ScultaStudioModal|fs\.watch|OpenTVProjects|\$[0-9]/i;
    for (const rel of ['SKILL.md', ...expectedRefs.map(r => `references/${r}`)]) {
      const content = await readFile(path.join(tvDir, rel), 'utf8');
      assert.doesNotMatch(content, forbiddenLeakRe, `skills-v2/tv/${rel} leaked forbidden tool/model/desktop token`);
    }

    // Game PV trailer manual explicitly forbids cross-studio auto-mount and relies on uploaded captures
    const commercialMd = await readFile(path.join(refsDir, 'commercial-mv-trailer.md'), 'utf8');
    const castingMd = await readFile(path.join(refsDir, 'casting-and-cinematography.md'), 'utf8');
    const spatialMd = await readFile(path.join(refsDir, 'spatial-3d-blocking.md'), 'utf8');
    assert.match(commercialMd, /no cross-studio auto-mount/i);
    assert.match(commercialMd, /user-uploaded gameplay captures/i);

    // Canonical OpenTV runtime handles & image modes (no stale end_frame or image-edit mode references)
    assert.equal(castingMd.includes('`end_frame`'), false);
    assert.equal(spatialMd.includes('`end_frame`'), false);
    assert.equal(commercialMd.includes('`image-edit`'), false);
    assert.equal(spatialMd.includes('image-edit'), false);
    assert.equal(castingMd.includes('image-edit'), false);
    assert.match(castingMd, /`last_frame`/);
    assert.match(spatialMd, /`last_frame`/);
    assert.match(commercialMd, /`image-to-image`/);
    assert.match(spatialMd, /`image-to-image`/);

    // Explicit turnaround -> keyframe ref_image wiring guidance (no reliance on implicit consistency-lock alone)
    const shortComicMd = await readFile(path.join(refsDir, 'short-and-comic-drama.md'), 'utf8');
    assert.match(entry, /`ref_image`/);
    assert.match(castingMd, /Explicit turnaround-to-keyframe wiring/i);
    assert.match(castingMd, /`ref_image`/);
    assert.match(shortComicMd, /`ref_image`/);

    // OPEND-8749 / OPEND-8750 / OPEND-8869 / OPEND-8870: lean entry budget, zero single-case IP overfit, and structural strategy invariants
    const entryBytes = Buffer.byteLength(entry, 'utf8');
    assert.ok(entryBytes <= 11000, `skills-v2/tv/SKILL.md size ${entryBytes} bytes exceeds 11000-byte budget`);

    const singleCaseIpLeakRe = /精卫|女娃|山海经|东海|西山|海神|byteplus|辛弃疾|李白|青史孤影|红果/i;
    for (const rel of ['SKILL.md', ...expectedRefs.map(r => `references/${r}`)]) {
      const content = await readFile(path.join(tvDir, rel), 'utf8');
      assert.doesNotMatch(content, singleCaseIpLeakRe, `skills-v2/tv/${rel} must stay genre-general without single-case IP or provider leaks`);
    }

    // Core cross-domain TV invariants in SKILL.md (anchor isolation, native-audio-first + anti-TTS narration, dual-track, 3 QA gates, factual stop-loss)
    assert.match(entry, /generateAudio:\s*true/);
    assert.match(entry, /generateAudio:\s*false/);
    assert.match(entry, /closed-mouth inner monologue/i);
    assert.match(entry, /Gate 1/i);
    assert.match(entry, /Gate 2/i);
    assert.match(entry, /Gate 3/i);
    assert.match(entry, /one audio node per shot or dialogue turn/i);

    // Core short-drama contracts & native-audio-first SOP in Tier-3 short-and-comic-drama.md
    assert.match(shortComicMd, /Contract 1/i);
    assert.match(shortComicMd, /Contract 2/i);
    assert.match(shortComicMd, /Contract 3/i);
    assert.match(shortComicMd, /Contract 4/i);
    assert.match(shortComicMd, /180-degree/i);
    assert.match(shortComicMd, /dual-track/i);
    assert.match(shortComicMd, /generateAudio:\s*true/);
    assert.match(shortComicMd, /generateAudio:\s*false/);
    assert.match(shortComicMd, /lips remain completely closed/i);
    assert.match(shortComicMd, /Right ~20%/i);
    assert.match(shortComicMd, /Capability-gated packaging/i);

    // Core anchor purity, motivation-driven acting & opening-beat keyframe contracts in casting-and-cinematography.md
    assert.match(castingMd, /Anchor isolation/i);
    assert.match(castingMd, /opening anticipation beat/i);
    assert.match(castingMd, /Psychological motivation/i);
    assert.match(castingMd, /clean single-subject portrait/i);

    // Cross-studio interactive branching drama boundary (TV video interactive drama vs Game H5 visual novel)
    const [gameMd, interactiveMd] = await Promise.all([
      readFile(path.join(REPO_ROOT, 'skills-v2/game/SKILL.md'), 'utf8'),
      readFile(path.join(refsDir, 'interactive-drama.md'), 'utf8'),
    ]);
    const gameDesc = frontMatterValue(gameMd, 'description');
    const tvDesc = frontMatterValue(entry, 'description');
    assert.ok(gameDesc.length <= 450, `game description ${gameDesc.length} chars > 450`);
    assert.ok(tvDesc.length <= 450, `tv description ${tvDesc.length} chars > 450`);
    assert.match(gameDesc, /video-driven interactive branching dramas, use tv/i);
    assert.match(tvDesc, /route H5 visual novels to game/i);
    assert.match(interactiveMd, /0-to-1 creative blueprint/i);
    assert.match(interactiveMd, /right-pane/i);
    assert.match(interactiveMd, /missing_start_scene/);
    assert.match(interactiveMd, /timing_out_of_bounds/);
    assert.match(interactiveMd, /invalid_interaction/);
    // L2 cloud instructions guide interactive_story authoring + storyId presentation within byte cap
    const instructions = buildPilotInstructions();
    assert.match(instructions, /action="interactive_story"/);
    assert.match(instructions, /opendesign_present\(target="artifact", studio="tv", projectId, storyId\)/);

    // OPEND-8869 / OPEND-8870: scoped single-actionable-stage quoting, live-gated 3D fallback, and anti-overfit guard
    // Scoped quoting discipline & transitional params bridge (OPEND-8869)
    assert.match(entry, /params\.nodeIds/);
    assert.match(entry, /params\.stage/);
    assert.match(entry, /params\.estimateOnly:\s*true/);
    assert.match(entry, /\b1:1\b/);
    assert.equal(entry.includes('pricedNodeIds'), false, 'SKILL.md must keep prose parity semantic without raw RPC output keys');
    assert.equal(entry.includes('baselineCost'), false, 'SKILL.md must keep prose parity semantic without raw RPC output keys');

    // Live-discovery-gated TV-native 3D fallback without static cloud-ban snapshots or single-case overfit (OPEND-8870)
    assert.match(entry, /multi-angle keyframes/i);
    assert.match(entry, /WebGL\/HTML substitute/i);
    assert.match(spatialMd, /Fallback when 3D spatial blocking is unavailable/i);
    assert.match(spatialMd, /`role:\s*"scene"`/);
    assert.match(spatialMd, /zero incoming `script`\/`director` edges/i);
    assert.match(spatialMd, /`ref_image`/);
    assert.match(spatialMd, /explicitly requested web or document deliverables/i);
    assert.doesNotMatch(spatialMd, /cloud (?:does not|never) support/i);

    const singleCaseLeakRe = /Last Ferry|末班渡轮|霓虹雨夜|灰蓝海峡/i;
    for (const rel of ['SKILL.md', ...expectedRefs.map(r => `references/${r}`)]) {
      const content = await readFile(path.join(tvDir, rel), 'utf8');
      assert.doesNotMatch(content, singleCaseLeakRe, `skills-v2/tv/${rel} must stay genre-general without single-case names`);
    }

    // Full skills-v2 validator passes end-to-end
    await checkSkillsV2({ quiet: true });
  });
});

describe('TV adaptation routing', () => {
  const user = (text: string): SuperAgentMessage => ({ id: 'u', role: 'user', text, createdAt: 1 });
  const analysis = (order: string): SuperAgentMessage => ({
    id: 'a', role: 'tool', text: '', createdAt: 0,
    toolEvent: {
      callId: 'a', tool: 'mcp__opendesign__opendesign_studio_action', label: '', status: 'completed', startedAt: 0,
      outputPreview: JSON.stringify({
        studio: 'tv', action: 'adapt_drama', analysisId: 'analysis', runId: 'run', phase: 'analysis',
        status: 'succeeded', directionOrder: order, analysis: { logline: 'story'.repeat(750) },
      }).slice(0, 2400) + '…',
    },
  });

  it('routes supplied stories without commandeering template, canvas or original briefs', () => {
    const source = user('帮我把这个故事改编成短剧。十年后她回到小镇。');
    for (const mode of ['tv', 'super-agent']) {
      assert.match(adaptationTurnGuidance(mode, [source], source)!, /storyText/);
      for (const text of ['帮我新建一个空白画布。', '想一个职场反转短剧', '挑一个亲情短剧模板']) {
        const other = user(text);
        assert.equal(adaptationTurnGuidance(mode, [other], other), undefined);
      }
    }
    assert.equal(adaptationTurnGuidance('motion', [source], source), undefined);
  });

  it('does not attach an adaptation job when a user changes tasks or supplies a new source', () => {
    const previous = analysis('');
    previous.toolEvent!.outputPreview = JSON.stringify({
      studio: 'tv', action: 'adapt_drama', analysisId: 'old-analysis', runId: 'old-run', jobId: 'old-job',
      kind: 'adapt_draft_script', status: 'running', background: true,
    });
    for (const mode of ['tv', 'super-agent']) {
      for (const text of ['做一支音乐 MV', '换话题。写一首诗', '复刻这张图片的构图', '重试图片生成，别动剧本',
        '不要改编，写原创短剧', '帮我复刻这个商品海报', '继续制作一个游戏', 'Retry the image generation',
        '重试，刚才的图片生成失败了', '继续，给我做个新页面', '复刻这个短剧的海报', '复刻这个视频里的小游戏',
        '帮我复刻 https://x.com/example', '帮我复刻 https://twitter.com/i/web/status/no-id',
        '帮我复刻 https://x.com.example.org/example/status/123',
        '复刻这个网站 https://example.com', '帮我复刻这个图片 https://example.com/image.jpg', '第二个，帮我做个游戏',
        '不要改编这个剧本，换个话题。', '不要用刚才的剧本了，换个故事做短剧',
        '不要用刚才的剧本', '别沿用上一版剧本', 'Discard the previous script']) {
        const turn = user(text);
        assert.equal(adaptationTurnGuidance(mode, [turn], turn), undefined, text);
        assert.equal(adaptationTurnGuidance(mode, [previous, turn], turn), undefined, text);
      }
      for (const turn of [
        user('帮我复刻 https://x.com/example/status/123'), user('帮我复刻 https://twitter.com/i/web/status/123?s=20'),
        user('帮我复刻 https://www.bilibili.com/video/BV1vLtj65EvB'), user('帮我复刻 https://example.com/b.mp4'),
      ]) {
        const guide = adaptationTurnGuidance(mode, [previous, turn], turn)!;
        assert.match(guide, /local video upload/);
        assert.doesNotMatch(guide, /subAction="analyze"|videoUrl|old-job/);
      }
      for (const turn of [
        user('另一个故事 B，请改编成短剧。'), user('把这个游戏剧情改编成短剧'),
        { ...user('帮我改编这个'), attachments: [{ id: 'new', kind: 'file' as const, title: 'new.mp4', mimeType: 'video/mp4' }] },
      ]) {
        const guide = adaptationTurnGuidance(mode, [previous, turn], turn)!;
        assert.match(guide, /subAction="analyze"/);
        assert.doesNotMatch(guide, /old-|retry draft_script/);
      }
      for (const explicit of ['game', 'motion', 'design', 'image', 'audio'] as const) {
        const turn = { ...user('重试'), mode: explicit };
        assert.equal(adaptationTurnGuidance(mode, [previous, turn], turn), undefined);
      }
      for (const text of ['重试，还是一分钟。', '用刚才的第一个方向重试，还是一分钟，台词简短一点。', '继续', '重试一下']) {
        const turn = user(text);
        assert.match(adaptationTurnGuidance(mode, [previous, turn], turn)!, /"jobId":"old-job"/, text);
      }
    }
  });

  it('reads a background result once on a typed follow-up and never forwards unsafe job IDs', () => {
    const previous = analysis('');
    const turn = user('就第二个吧，先写一集，做成一分钟。');
    const pending = { studio: 'tv', action: 'adapt_drama', analysisId: 'a', runId: 'r', jobId: 'j',
      kind: 'adapt_analyze', status: 'queued', background: true };
    previous.toolEvent!.outputPreview = JSON.stringify(pending);
    const guide = adaptationTurnGuidance('tv', [previous, turn], turn)!;
    assert.match(guide, /"subAction":"status","jobId":"j","analysisId":"a","runId":"r"/);
    assert.match(guide, /position 2.*directionOrder.*targetDurationSec/);
    assert.match(guide, /Do not poll/);
    assert.doesNotMatch(guide, /retry draft_script/);
    for (const text of ['第二个，改编成30秒短剧', '选第二个，写30秒短剧，加旁白', '第二个，保留旁白', '第二个，台词不要太长', '第二个，不要旁白']) {
      const choice = user(text);
      const next = adaptationTurnGuidance('super-agent', [previous, choice], choice)!;
      assert.match(next, /"jobId":"j".*position 2/, text);
      assert.doesNotMatch(next, /subAction="analyze"/);
    }
    previous.toolEvent!.outputPreview = JSON.stringify({ ...pending, kind: 'adapt_draft_script' });
    const retry = user('重试，还是一分钟。');
    assert.match(adaptationTurnGuidance('tv', [previous, retry], retry)!, /explicitly requests a retry.*draft_script once/);
    for (const patch of [{ kind: 'other' }, { jobId: 'bad id' }, { runId: '' }, { background: false }]) {
      previous.toolEvent!.outputPreview = JSON.stringify({ ...pending, ...patch });
      assert.doesNotMatch(adaptationTurnGuidance('tv', [previous, turn], turn)!, /"subAction":"status"|bad id/);
    }
  });

  it('ignores old tool messages without a tool name or a text preview', () => {
    const turn = user('第二个');
    for (const invalid of [{ tool: undefined }, { outputPreview: {} }]) {
      const previous = analysis('a,b');
      Object.assign(previous.toolEvent!, invalid);
      assert.equal(adaptationTurnGuidance('super-agent', [previous, turn], turn), undefined);
    }
  });

  it('recovers the direction order after both Pilot and the gateway truncate a long analysis', () => {
    const previous = analysis('s9,s7,s1');
    const event = previous.toolEvent!;
    const prefix = 'Warning: truncated output (original token count: 5280)\nTotal output lines: 1\n\n';
    event.outputPreview = prefix + event.outputPreview;
    const turn = user('第二个');
    assert.match(adaptationTurnGuidance('tv', [previous, turn], turn)!, /"suggestionId":"s7"/);
    event.outputPreview = 'not a tool envelope\n' + event.outputPreview;
    assert.equal(adaptationTurnGuidance('tv', [previous, turn], turn), undefined);
  });

  it('anchors a typed choice to the card despite a clipped result and a conflicting assistant reply', () => {
    const previous = analysis('id-3,choice-7,unrelated');
    const commentary: SuperAgentMessage = { id: 'b', role: 'assistant', text: '第二个 id-3', createdAt: 1 };
    for (const text of ['就第二个吧，先写一集，半分钟就行。', '选2', 'option 2', '第二个，改编成30秒短剧', '第二个，保留旁白']) {
      const turn = user(text);
      const result = adaptationTurnGuidance('tv', [previous, commentary, turn], turn)!;
      assert.match(result, /"suggestionId":"choice-7"/);
      assert.match(result, /targetDurationSec/);
      assert.doesNotMatch(result, /id-3|unrelated/);
    }
    for (const text of ['第二个是什么意思？', '第二个，和第三个有什么区别', '不要第二个', '2分钟', '第一集',
      '第二个，先别写', '第二个，不要写剧本', '第二个，为什么适合我', '2, or 3', '选2，改用第一个吧']) {
      const turn = user(text);
      assert.doesNotMatch(adaptationTurnGuidance('tv', [previous, turn], turn) ?? '', /"subAction":"draft_script"/);
    }
    const turn = user('2');
    assert.doesNotMatch(adaptationTurnGuidance('tv', [analysis('a,unsafe injection,c'), turn], turn)!, /unsafe/);
    assert.equal(adaptationTurnGuidance('tv', [previous, { ...user('新任务'), id: 'new' }, turn], turn), undefined);
  });
});

it('keeps the serialized tool list strictly below the ACP and dynamic tool limit', () => {
  assert.ok(Buffer.byteLength(JSON.stringify(OPENDESIGN_KERNEL_TOOLS)) < 28_000);
});

it('treats interactive launches as bounded default options and preserves explicit requests', async () => {
  // The input builder also loads the host session graph in the backend TS project.
  const pilotInput = '../../gateway/cloud/pilot/input.ts';
  const { buildPilotInput, turnOptions } = await import(pilotInput);
  const options = (message: SuperAgentMessage) => turnOptions({ chat: { messages: [message] }, turnUserMessageId: message.id });
  const user: SuperAgentMessage = { id: 'user', role: 'user', mode: 'tv', text: '只分析剧本，先不创建项目', createdAt: 1 };
  const prefix = 'tv:interactive_drama:v1 ';
  for (const input of ['free text', prefix + '[]', prefix + 'null', prefix + 'invalid', prefix + '{}'.padEnd(257),
    prefix + '{"aspectRatio":"1:1"}', prefix + '{"aspectRatioSource":"ignore"}', prefix + '{"extra":"instructions"}']) {
    assert.equal(parseTvInteractiveSelection(input), undefined);
    assert.deepEqual(options({ ...user, hiddenInstructions: input }), []);
  }
  assert.equal(tvInteractiveHandoff({ aspectRatio: 'injected' }), prefix + '{}');
  for (const aspectRatioSource of ['explicit', 'default'] as const) {
    const hiddenInstructions = tvInteractiveHandoff({ aspectRatio: '16:9', aspectRatioSource });
    const scenario = { kind: 'param', optionKey: 'tvScenario', label: 'interactive-drama', source: 'default' };
    for (const text of [user.text, '改成普通短剧，不做互动', 'Make a branching film without timers', 'Make an H5 visual novel']) {
      const current = { ...user, text, hiddenInstructions };
      assert.equal(adaptationTurnGuidance('tv', [current], current), undefined);
      assert.deepEqual(options(current), [
        scenario,
        { kind: 'param', optionKey: 'tvAspectRatio', label: '16:9', source: aspectRatioSource },
      ]);
    }
    const tag = { kind: 'param', optionKey: 'tvAspectRatio', label: '9:16', source: 'explicit' } as const;
    assert.deepEqual(options({ ...user, hiddenInstructions, contextTags: [tag] }), [scenario, tag]);
    assert.deepEqual(options({ ...user, hiddenInstructions, mode: 'game' }), []);
  }
  assert.match(buildPilotInput({ text: 'story', tvAdaptation: 'adapt' }), /<opendesign_tv_adaptation>/);
});
