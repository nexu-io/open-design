import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import type {
  TvCanvasGraphDocument,
  TvInternalInteractiveStoryGraph,
} from '../../packages/opentv-contracts/index.ts';
import { createPlaySession, parseScriptToStory, stepPlaySession } from '../../packages/opentv-shared/interactive-engine.ts';
import { runTvCanvasAudit, runTvInteractiveAudit } from '../../gateway/pilot/pilot-tv-verifiers.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

describe('TV Studio Deterministic Read-Only Verifiers', () => {
  it('canvas_audit passes a clean multi-shot canvas graph with zero errors', () => {
    const cleanGraph: TvCanvasGraphDocument = {
      aspectRatio: '9:16',
      maxDurationSec: 20,
      consistencyLock: { characterSheetNodeId: 'img-cast' },
      nodes: [
        { id: 'script-1', type: 'script', data: { label: 'Beat 1', prompt: 'Hero steps into neon rain' } },
        { id: 'img-cast', type: 'image', data: { label: 'Character Sheet', prompt: 'Turnaround', aspectRatio: '9:16', model: 'nano-banana-3' } },
        { id: 'img-kf1', type: 'image', data: { label: 'Shot 1 KF', mode: 'image-to-image', prompt: 'Wide alley', aspectRatio: '9:16', model: 'nano-banana-3' } },
        { id: 'vid-1', type: 'video', data: { label: 'Shot 1', mode: 'image-to-video', prompt: 'Push in', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
        { id: 'aud-1', type: 'audio', data: { label: 'VO 1', dialogueText: 'Watch the rooftops.', model: 'minimax-speech-02' } },
        { id: 'ed-1', type: 'editor', data: { label: 'Final Stitch', aspectRatio: '9:16' } },
      ],
      edges: [
        { id: 'e1', source: 'script-1', target: 'img-kf1' },
        { id: 'e2', source: 'img-cast', target: 'img-kf1', targetHandle: 'reference' },
        { id: 'e3', source: 'img-kf1', target: 'vid-1', targetHandle: 'first_frame' },
        { id: 'e4', source: 'vid-1', target: 'ed-1' },
        { id: 'e5', source: 'aud-1', target: 'ed-1' },
      ],
    };

    const report = runTvCanvasAudit(cleanGraph);
    assert.equal(report.passed, true, JSON.stringify(report.issues));
    assert.equal(report.stats.errorCount, 0);
    assert.equal(report.stats.totalVideoDurationSec, 5);
  });

  it('canvas_audit separates explicit anchor errors from inferred scene warnings and shot dependencies', () => {
    const report = runTvCanvasAudit({
      nodes: [
        { id: 'script', type: 'script', data: { prompt: 'Episode one' } },
        { id: 'director', type: 'director', data: { scriptShots: [{ imageNodeId: 'scene-01' }] } },
        { id: 'adapt-char-1', type: 'image', data: { label: '角色定妆 · 林夜', prompt: 'Blue coat' } },
        { id: 'adapt-scene-1', type: 'image', data: { label: '场景设定 · 天台', prompt: 'Neon rooftop' } },
        { id: 'location', type: 'image', data: { role: 'scene', text: 'Alley' } },
        { id: 'sheet', type: 'image', data: { imageScenarioId: 'scene-concept-sheet', prompt: 'Market' } },
        { id: 'scene-01', type: 'image', data: { label: 'Scene reference shot', prompt: 'The hero enters the alley' } },
        { id: 'still', type: 'image', data: { prompt: 'A passing car' } },
      ],
      edges: [
        { id: 'cast', source: 'script', target: 'adapt-char-1' },
        { id: 'set', source: 'script', target: 'adapt-scene-1' },
        { id: 'alley', source: 'director', target: 'location' },
        { id: 'market', source: 'director', target: 'sheet' },
        { id: 'shot', source: 'director', target: 'scene-01' },
        { id: 'plain', source: 'script', target: 'still' },
        { id: 'ref-shot', source: 'adapt-char-1', target: 'scene-01', targetHandle: 'ref_image' },
        { id: 'ref-still', source: 'adapt-char-1', target: 'still', targetHandle: 'ref_image' },
        { id: 'manual-prompt', source: 'director', target: 'sheet', targetHandle: 'prompt' },
        { id: 'manual-text', source: 'director', target: 'adapt-scene-1', targetHandle: 'text' },
      ],
    });
    assert.equal(report.passed, false, JSON.stringify(report.issues));
    const pollution = report.issues.filter(issue => issue.code === 'script_anchor_pollution');
    assert.deepEqual(pollution.filter(i => i.severity === 'error').map(i => i.edgeId).sort(), ['alley', 'cast']);
    assert.deepEqual(pollution.filter(i => i.severity === 'warning').map(i => i.edgeId).sort(), ['market', 'set']);
  });

  it('canvas_audit catches dangling edges, broken node refs, missing media inputs, model/mode mismatch, aspect drift, and duration budget violations', () => {
    const brokenGraph: TvCanvasGraphDocument = {
      aspectRatio: '9:16',
      maxDurationSec: 15,
      consistencyLock: { characterSheetNodeId: 'missing-cast-node' },
      nodes: [
        {
          id: 'dir-1',
          type: 'director',
          data: { scriptShots: [{ imageNodeId: 'missing-shot-img' }] },
        },
        {
          id: 'img-i2i-orphan',
          type: 'image',
          data: { mode: 'image-to-image', prompt: 'edit', aspectRatio: '16:9', model: 'happywan-i2v' },
        },
        {
          id: 'vid-i2v-missing',
          type: 'video',
          data: { mode: 'image-to-video', prompt: 'run', aspectRatio: '9:16', durationSec: 10, model: 'nano-banana-3' },
        },
        {
          id: 'vid-lipsync-broken',
          type: 'video',
          data: { mode: 'lipsync', aspectRatio: '9:16', durationSec: 10, model: 'kling-2.1' },
        },
        {
          id: 'ed-empty',
          type: 'editor',
          data: { aspectRatio: '9:16' },
        },
      ],
      edges: [
        { id: 'e-dangling', source: 'ghost-source', target: 'vid-i2v-missing' },
        { id: 'e-self', source: 'dir-1', target: 'dir-1' },
      ],
    };

    const report = runTvCanvasAudit(brokenGraph);
    assert.equal(report.passed, false);
    const codes = new Set(report.issues.map(i => i.code));
    assert.ok(codes.has('dangling_edge_source'), 'must catch dangling edge');
    assert.ok(codes.has('self_loop_edge'), 'must catch self-loop edge');
    assert.ok(codes.has('broken_node_ref'), 'must catch broken consistencyLock / scriptShots node refs');
    assert.ok(codes.has('missing_reference_media'), 'must catch missing reference media inputs');
    assert.ok(codes.has('model_mode_incompatible'), 'must catch model/mode/modality mismatch');
    assert.ok(codes.has('aspect_ratio_drift'), 'must catch aspect ratio drift');
    assert.ok(codes.has('duration_budget_exceeded'), 'must catch total duration budget overflow (20s > 15s)');
  });

  it('canvas_audit treats legacy image-edit as edit mode with canonical image-to-image fixHint and requires canonical last_frame on first-last-frame', () => {
    // 1. Legacy image-edit without ref image must flag BOTH missing_reference_media and non_canonical_mode with image-to-image fixHint
    const legacyImageEditReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'img-legacy-edit', type: 'image', data: { mode: 'image-edit', prompt: 'Restyle hero', aspectRatio: '9:16', model: 'nano-banana-3' } },
      ],
      edges: [],
    });
    assert.equal(legacyImageEditReport.passed, false);
    const missingRefIssue = legacyImageEditReport.issues.find(i => i.code === 'missing_reference_media' && i.nodeId === 'img-legacy-edit');
    const modeIssue = legacyImageEditReport.issues.find(i => i.code === 'non_canonical_mode' && i.nodeId === 'img-legacy-edit');
    assert.ok(missingRefIssue, 'image-edit without reference must flag missing_reference_media instead of falling through to text-to-image');
    assert.ok(modeIssue, 'image-edit must flag non_canonical_mode');
    assert.match(modeIssue.fixHint, /image-to-image/);

    // 2. first-last-frame with legacy end_frame handle must fail with fixHint recommending last_frame
    const legacyEndFrameReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'kf-start', type: 'image', data: { prompt: 'Start pose', aspectRatio: '9:16', model: 'nano-banana-3' } },
        { id: 'kf-end', type: 'image', data: { prompt: 'End pose', aspectRatio: '9:16', model: 'nano-banana-3' } },
        { id: 'vid-flf', type: 'video', data: { mode: 'first-last-frame', prompt: 'Jump cut', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e-first', source: 'kf-start', target: 'vid-flf', targetHandle: 'first_frame' },
        { id: 'e-end', source: 'kf-end', target: 'vid-flf', targetHandle: 'end_frame' },
      ],
    });
    assert.equal(legacyEndFrameReport.passed, false);
    const handleIssue = legacyEndFrameReport.issues.find(i => i.code === 'invalid_target_handle' && i.nodeId === 'vid-flf');
    assert.ok(handleIssue, 'end_frame handle on first-last-frame must be flagged');
    assert.match(handleIssue.fixHint, /last_frame/);

    // 3. Canonical first_frame + last_frame passes cleanly
    const canonicalFlfReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'kf-start', type: 'image', data: { prompt: 'Start pose', aspectRatio: '9:16', model: 'nano-banana-3' } },
        { id: 'kf-end', type: 'image', data: { prompt: 'End pose', aspectRatio: '9:16', model: 'nano-banana-3' } },
        { id: 'vid-flf', type: 'video', data: { mode: 'first-last-frame', prompt: 'Jump cut', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e-first', source: 'kf-start', target: 'vid-flf', targetHandle: 'first_frame' },
        { id: 'e-last', source: 'kf-end', target: 'vid-flf', targetHandle: 'last_frame' },
      ],
    });
    assert.equal(canonicalFlfReport.passed, true, JSON.stringify(canonicalFlfReport.issues));
  });

  it('canvas_audit blocks unlinked turnaround -> keyframe graphs, accepts landscape turnarounds wired to portrait keyframes, and prevents false video frame+reference conflicts', async () => {
    // 1. Character turnaround exists (even with consistencyLock set and director edge), but keyframes lack ref edges -> error
    const unlinkedReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      consistencyLock: { characterSheetNodeId: 'char-linye' },
      nodes: [
        { id: 'dir-1', type: 'director', data: { label: 'AI Director', prompt: 'Neon rooftop chase' } },
        { id: 'char-linye', type: 'image', data: { label: '角色三视图 · 林夜', role: 'character', aspectRatio: '16:9', prompt: 'Character turnaround reference sheet', model: 'nano-banana-3' } },
        { id: 'kf-1', type: 'image', data: { label: 'Shot 1 KF', mode: 'text-to-image', aspectRatio: '9:16', prompt: 'Lin Ye on rooftop', model: 'nano-banana-3' } },
        { id: 'vid-1', type: 'video', data: { label: 'Shot 1', mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, prompt: 'Slow push in', model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e-char-dir', source: 'char-linye', target: 'dir-1', sourceHandle: 'out_image', targetHandle: 'ref_image' },
        { id: 'e-dir-kf', source: 'dir-1', target: 'kf-1' },
        { id: 'e-kf-vid', source: 'kf-1', target: 'vid-1', targetHandle: 'first_frame' },
      ],
    });
    assert.equal(unlinkedReport.passed, false);
    const unlinkedIssue = unlinkedReport.issues.find(i => i.code === 'unlinked_character_reference' && i.nodeId === 'kf-1');
    assert.ok(unlinkedIssue, `expected unlinked_character_reference on kf-1, got ${JSON.stringify(unlinkedReport.issues)}`);
    assert.equal(unlinkedIssue.severity, 'error');
    assert.match(unlinkedIssue.fixHint, /ref_image/);
    assert.match(unlinkedIssue.fixHint, /image-to-image/);
    assert.equal(
      unlinkedReport.issues.some(i => i.code === 'aspect_ratio_drift' && i.nodeId === 'char-linye'),
      false,
      '16:9 turnaround sheet must not falsely fail aspect_ratio_drift in a 9:16 canvas',
    );
    assert.equal(
      unlinkedReport.issues.some(i => i.code === 'frame_reference_conflict'),
      false,
      'first-frame-only video node must not report frame_reference_conflict',
    );

    // 2. Properly wired turnaround (16:9) -> keyframe (9:16, image-to-image) -> first-frame video (9:16, image-to-video) passes cleanly
    const wiredReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'char-linye', type: 'image', data: { label: '角色三视图 · 林夜', role: 'character', aspectRatio: '16:9', prompt: 'Character turnaround reference sheet', model: 'nano-banana-3' } },
        { id: 'kf-1', type: 'image', data: { label: 'Shot 1 KF', mode: 'image-to-image', aspectRatio: '9:16', prompt: 'Lin Ye on rooftop', model: 'google/nano-banana-3/edit' } },
        { id: 'vid-1', type: 'video', data: { label: 'Shot 1', mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, prompt: 'Slow push in', model: 'happywan-i2v' } },
        { id: 'ed-1', type: 'editor', data: { label: 'Final Cut', aspectRatio: '9:16' } },
      ],
      edges: [
        { id: 'e-char-kf', source: 'char-linye', target: 'kf-1', sourceHandle: 'out_image', targetHandle: 'ref_image' },
        { id: 'e-kf-vid', source: 'kf-1', target: 'vid-1', targetHandle: 'first_frame' },
        { id: 'e-vid-ed', source: 'vid-1', target: 'ed-1' },
      ],
    });
    assert.equal(wiredReport.passed, true, JSON.stringify(wiredReport.issues));
    assert.equal(wiredReport.stats.errorCount, 0);
    assert.equal(wiredReport.stats.warningCount, 0);

    // 3. Text-only /text-to-image model wired with ref_image is rejected, and video mixing first_frame + ref_image triggers frame_reference_conflict
    const conflictReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'char-linye', type: 'image', data: { label: '角色三视图 · 林夜', role: 'character', aspectRatio: '16:9', prompt: 'Turnaround', model: 'google/nano-banana-3/text-to-image' } },
        { id: 'kf-1', type: 'image', data: { label: 'Shot 1 KF', mode: 'image-to-image', aspectRatio: '9:16', prompt: 'Rooftop', model: 'google/nano-banana-3/text-to-image' } },
        { id: 'vid-1', type: 'video', data: { label: 'Shot 1', mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, prompt: 'Push in', model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e-char-kf', source: 'char-linye', target: 'kf-1', targetHandle: 'ref_image' },
        { id: 'e-kf-vid', source: 'kf-1', target: 'vid-1', targetHandle: 'first_frame' },
        { id: 'e-char-vid', source: 'char-linye', target: 'vid-1', targetHandle: 'ref_image' },
      ],
    });
    assert.equal(conflictReport.passed, false);
    assert.ok(conflictReport.issues.some(i => i.code === 'model_mode_incompatible' && i.nodeId === 'kf-1'));
    assert.ok(conflictReport.issues.some(i => i.code === 'frame_reference_conflict' && i.nodeId === 'vid-1'));

    // 4. Multi-character: orphan turnaround blocks when unlinked keyframe exists; all turnarounds wired + characterless establishing shot warns without failing
    const orphanCastReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'char-a', type: 'image', data: { label: '角色三视图 · 林夜', role: 'character', aspectRatio: '16:9', prompt: 'Turnaround A', model: 'nano-banana-3' } },
        { id: 'char-b', type: 'image', data: { label: '角色三视图 · 苏晚', role: 'character', aspectRatio: '16:9', prompt: 'Turnaround B', model: 'nano-banana-3' } },
        { id: 'kf-1', type: 'image', data: { label: 'Shot 1', mode: 'image-to-image', aspectRatio: '9:16', prompt: 'Lin Ye solo', model: 'nano-banana-3' } },
        { id: 'kf-2', type: 'image', data: { label: 'Shot 2', mode: 'text-to-image', aspectRatio: '9:16', prompt: 'Su Wan solo', model: 'nano-banana-3' } },
        { id: 'vid-1', type: 'video', data: { mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
        { id: 'vid-2', type: 'video', data: { mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e-a-1', source: 'char-a', target: 'kf-1', targetHandle: 'ref_image' },
        { id: 'e-1-v1', source: 'kf-1', target: 'vid-1', targetHandle: 'first_frame' },
        { id: 'e-2-v2', source: 'kf-2', target: 'vid-2', targetHandle: 'first_frame' },
      ],
    });
    assert.equal(orphanCastReport.passed, false);
    assert.ok(orphanCastReport.issues.some(i => i.code === 'unlinked_character_reference' && i.nodeId === 'char-b'));

    const establishingWarnReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'char-a', type: 'image', data: { label: '角色三视图 · 林夜', role: 'character', aspectRatio: '16:9', prompt: 'Turnaround A', model: 'nano-banana-3' } },
        { id: 'char-b', type: 'image', data: { label: '角色三视图 · 苏晚', role: 'character', aspectRatio: '16:9', prompt: 'Turnaround B', model: 'nano-banana-3' } },
        { id: 'kf-1', type: 'image', data: { label: 'Shot 1', mode: 'image-to-image', aspectRatio: '9:16', prompt: 'Lin Ye solo', model: 'nano-banana-3' } },
        { id: 'kf-2', type: 'image', data: { label: 'Shot 2', mode: 'image-to-image', aspectRatio: '9:16', prompt: 'Su Wan solo', model: 'nano-banana-3' } },
        { id: 'kf-3', type: 'image', data: { label: 'Shot 3 Skyline', mode: 'text-to-image', aspectRatio: '9:16', prompt: 'Empty neon skyline', model: 'nano-banana-3' } },
        { id: 'vid-1', type: 'video', data: { mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
        { id: 'vid-2', type: 'video', data: { mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
        { id: 'vid-3', type: 'video', data: { mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e-a-1', source: 'char-a', target: 'kf-1', targetHandle: 'ref_image' },
        { id: 'e-b-2', source: 'char-b', target: 'kf-2', targetHandle: 'ref_image' },
        { id: 'e-1-v1', source: 'kf-1', target: 'vid-1', targetHandle: 'first_frame' },
        { id: 'e-2-v2', source: 'kf-2', target: 'vid-2', targetHandle: 'first_frame' },
        { id: 'e-3-v3', source: 'kf-3', target: 'vid-3', targetHandle: 'first_frame' },
      ],
    });
    assert.equal(establishingWarnReport.passed, true, JSON.stringify(establishingWarnReport.issues));
    assert.equal(establishingWarnReport.stats.errorCount, 0);
    assert.ok(establishingWarnReport.issues.some(i => i.code === 'keyframe_missing_character_ref' && i.severity === 'warning' && i.nodeId === 'kf-3'));

    // 4b. Keyframe wired with ref_image but still left in explicit text-to-image mode (even with generic model) must fail
    const t2iModeWithRefReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'char-linye', type: 'image', data: { label: '角色三视图 · 林夜', role: 'character', aspectRatio: '16:9', prompt: 'Turnaround', model: 'nano-banana-3' } },
        { id: 'kf-1', type: 'image', data: { label: 'Shot 1', mode: 'text-to-image', aspectRatio: '9:16', prompt: 'Lin Ye on roof', model: 'nano-banana-3' } },
        { id: 'vid-1', type: 'video', data: { label: 'Vid 1', mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e-char-kf', source: 'char-linye', target: 'kf-1', targetHandle: 'ref_image' },
        { id: 'e-kf-vid', source: 'kf-1', target: 'vid-1', targetHandle: 'first_frame' },
      ],
    });
    assert.equal(t2iModeWithRefReport.passed, false);
    const t2iModeIssue = t2iModeWithRefReport.issues.find(i => i.code === 'model_mode_incompatible' && i.nodeId === 'kf-1');
    assert.ok(t2iModeIssue, `expected model_mode_incompatible on kf-1, got ${JSON.stringify(t2iModeWithRefReport.issues)}`);
    assert.match(t2iModeIssue.fixHint, /image-to-image/);

    // 4c. Shot keyframes whose ID contains "char" (e.g. shot-1-char-reveal, kf-char-1) must NOT be misclassified as turnaround sheets
    const shotCharIdReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'shot-1-char-reveal', type: 'image', data: { label: 'Shot 1 Hero Reveal', mode: 'text-to-image', aspectRatio: '9:16', prompt: 'Hero steps into rain', model: 'nano-banana-3' } },
        { id: 'shot-2-alley', type: 'image', data: { label: 'Shot 2 Alley', mode: 'text-to-image', aspectRatio: '9:16', prompt: 'Empty alley', model: 'nano-banana-3' } },
        { id: 'vid-1', type: 'video', data: { mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
        { id: 'vid-2', type: 'video', data: { mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e1', source: 'shot-1-char-reveal', target: 'vid-1', targetHandle: 'first_frame' },
        { id: 'e2', source: 'shot-2-alley', target: 'vid-2', targetHandle: 'first_frame' },
      ],
    });
    assert.equal(shotCharIdReport.passed, true, `shot-1-char-reveal must not trigger false unlinked_character_reference: ${JSON.stringify(shotCharIdReport.issues)}`);

    // And when a real unlinked turnaround exists, kf-char-1 must still be flagged as an unlinked keyframe
    const kfCharIdUnlinkedReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'char-linye', type: 'image', data: { label: '角色三视图 · 林夜', role: 'character', aspectRatio: '16:9', prompt: 'Turnaround', model: 'nano-banana-3' } },
        { id: 'kf-char-1', type: 'image', data: { label: 'Shot 1 Close-up', mode: 'text-to-image', aspectRatio: '9:16', prompt: 'Lin Ye close-up', model: 'nano-banana-3' } },
        { id: 'vid-1', type: 'video', data: { mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e1', source: 'kf-char-1', target: 'vid-1', targetHandle: 'first_frame' },
      ],
    });
    assert.equal(kfCharIdUnlinkedReport.passed, false);
    assert.ok(
      kfCharIdUnlinkedReport.issues.some(i => i.code === 'unlinked_character_reference' && i.nodeId === 'kf-char-1'),
      `expected unlinked_character_reference on kf-char-1, got ${JSON.stringify(kfCharIdUnlinkedReport.issues)}`,
    );

    // 4d. Plain scene/reference images wired via ref_image into a reference-to-video node must NOT be treated as unlinked keyframes
    const ref2vSceneReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'script-1', type: 'script', data: { label: 'Script', prompt: 'Lin Ye walks in neon alley' } },
        { id: 'char-linye', type: 'image', data: { label: '角色三视图 · 林夜', role: 'character', aspectRatio: '16:9', prompt: 'Turnaround', model: 'nano-banana-3' } },
        { id: 'scene-alley', type: 'image', data: { label: '霓虹雨巷参考', mode: 'text-to-image', aspectRatio: '9:16', prompt: 'Rainy neon alley backdrop', model: 'nano-banana-3' } },
        { id: 'vid-ref2v', type: 'video', data: { label: 'Shot 1 Ref2V', mode: 'reference-to-video', aspectRatio: '9:16', durationSec: 5, prompt: 'Lin Ye walks down rainy alley', model: 'magi-2' } },
        { id: 'ed-1', type: 'editor', data: { label: 'Final Cut', aspectRatio: '9:16' } },
      ],
      edges: [
        { id: 'e-script-scene', source: 'script-1', target: 'scene-alley' },
        { id: 'e-char-v', source: 'char-linye', target: 'vid-ref2v', targetHandle: 'ref_image' },
        { id: 'e-scene-v', source: 'scene-alley', target: 'vid-ref2v', targetHandle: 'ref_image' },
        { id: 'e-v-ed', source: 'vid-ref2v', target: 'ed-1' },
      ],
    });
    assert.equal(ref2vSceneReport.passed, true, `ref2v scene ref must not trigger false unlinked_character_reference: ${JSON.stringify(ref2vSceneReport.issues)}`);
    assert.equal(ref2vSceneReport.stats.errorCount, 0);

    // 4e. Video in image-to-video mode with ONLY a ref_image edge (no first_frame) must fail audit
    const refOnlyI2vReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'char-linye', type: 'image', data: { label: '角色三视图 · 林夜', role: 'character', aspectRatio: '16:9', prompt: 'Turnaround', model: 'nano-banana-3' } },
        { id: 'vid-i2v-refonly', type: 'video', data: { label: 'Shot 1 I2V', mode: 'image-to-video', aspectRatio: '9:16', durationSec: 5, prompt: 'Push in', model: 'happywan-i2v' } },
      ],
      edges: [
        { id: 'e-char-v', source: 'char-linye', target: 'vid-i2v-refonly', targetHandle: 'ref_image' },
      ],
    });
    assert.equal(refOnlyI2vReport.passed, false);
    assert.ok(
      refOnlyI2vReport.issues.some(i => i.code === 'missing_reference_media' && i.nodeId === 'vid-i2v-refonly'),
      `expected missing_reference_media on ref-only image-to-video node, got ${JSON.stringify(refOnlyI2vReport.issues)}`,
    );
    assert.ok(
      refOnlyI2vReport.issues.some(i => i.code === 'frame_reference_conflict' && i.nodeId === 'vid-i2v-refonly'),
      `expected frame_reference_conflict on ref-only image-to-video node, got ${JSON.stringify(refOnlyI2vReport.issues)}`,
    );

    // 5. All 4 built-in TV workflow templates pass canvas_audit with 0 errors and 0 warnings
    for (const rel of [
      'packages/opentv-studio/templates/workflows/tpl-short-drama-9x16/template.json',
      'packages/opentv-studio/templates/workflows/tpl-comic-changan-16x9/template.json',
      'packages/opentv-studio/templates/workflows/tpl-ab-compare-h3-happywan/template.json',
      'packages/opentv-studio/templates/workflows/tpl-digital-human-lipsync/template.json',
    ]) {
      const tpl = JSON.parse(await readFile(path.join(REPO_ROOT, rel), 'utf8')) as TvCanvasGraphDocument;
      const report = runTvCanvasAudit(tpl);
      assert.equal(report.passed, true, `${rel} failed canvas_audit: ${JSON.stringify(report.issues)}`);
      assert.equal(report.stats.errorCount, 0, `${rel} errorCount`);
      assert.equal(report.stats.warningCount, 0, `${rel} warningCount: ${JSON.stringify(report.issues)}`);
    }
    for (const rel of [
      'packages/opentv-studio/templates/workflows/tpl-short-drama-9x16/template.json',
      'packages/opentv-studio/templates/workflows/tpl-comic-changan-16x9/template.json',
    ]) {
      const tpl = JSON.parse(await readFile(path.join(REPO_ROOT, rel), 'utf8')) as TvCanvasGraphDocument;
      assert.ok(
        tpl.nodes.some(n => n.type === 'image' && n.data?.role === 'character'),
        `${rel} must include a lead character turnaround node`,
      );
      assert.ok(
        tpl.edges.some(e => e.targetHandle === 'ref_image'),
        `${rel} must explicitly wire turnaround -> keyframe via ref_image`,
      );
    }
  });

  it('canvas_audit rejects unknown node types and 0-node empty canvases as error, warns on planning-only canvases without blocking, and flags Chinese voiceover mixing (BC_007) without hitting BGM/SFX', () => {
    // 1. 0-node empty canvas -> error
    const emptyReport = runTvCanvasAudit({ aspectRatio: '9:16', nodes: [], edges: [] });
    assert.equal(emptyReport.passed, false);
    assert.ok(
      emptyReport.issues.some(i => i.code === 'empty_canvas' && i.severity === 'error'),
      `expected empty_canvas error, got ${JSON.stringify(emptyReport.issues)}`,
    );

    // 2. Unknown node type -> error
    const unknownTypeReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'bad-1', type: 'custom_magic_node', data: { label: 'Mystery Node', prompt: 'Invalid type' } },
        { id: 'img-1', type: 'image', data: { label: 'Hero', aspectRatio: '9:16', prompt: 'Hero frame', model: 'nano-banana-3' } },
      ],
      edges: [],
    });
    assert.equal(unknownTypeReport.passed, false);
    assert.ok(
      unknownTypeReport.issues.some(i => i.code === 'invalid_node_type' && i.severity === 'error' && i.nodeId === 'bad-1'),
      `expected invalid_node_type error on bad-1, got ${JSON.stringify(unknownTypeReport.issues)}`,
    );

    // 3. Planning-only text/script canvas (0 image/video nodes) -> warning only (does not block refusal/planning fallback)
    const planningOnlyReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'txt-bible', type: 'text', data: { label: '故事圣经', text: '雨夜都市悬疑短剧策划文档' } },
        { id: 'scr-1', type: 'script', data: { label: '分镜脚本', prompt: '第一场：雨夜天台对峙' } },
      ],
      edges: [{ id: 'e-plan', source: 'txt-bible', target: 'scr-1' }],
    });
    assert.equal(planningOnlyReport.passed, true, `planning-only canvas must not fail audit: ${JSON.stringify(planningOnlyReport.issues)}`);
    assert.equal(planningOnlyReport.stats.errorCount, 0);
    assert.ok(
      planningOnlyReport.issues.some(i => i.code === 'no_production_media_nodes' && i.severity === 'warning'),
      `expected no_production_media_nodes warning, got ${JSON.stringify(planningOnlyReport.issues)}`,
    );

    // 4. BC_007: Chinese voiceover/TTS with mixed English dialogue/stage directions -> warning; BGM/SFX English prompts -> 0 warnings
    const voiceoverMixedReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'scr-cn', type: 'script', data: { label: '第一集剧本', text: '林夜在雨夜霓虹巷口停下脚步，低声说出真相。' } },
        { id: 'img-cn', type: 'image', data: { label: '镜头一关键帧', aspectRatio: '9:16', prompt: 'Cyberpunk rain alley detective portrait, neon reflections', model: 'nano-banana-3' } },
        {
          id: 'aud-vo-mixed',
          type: 'audio',
          data: {
            label: '中文旁白配音',
            audioTrackKind: 'voiceover',
            mode: 'text-to-speech',
            dialogueText: '林夜回头说道: Please wait for the final reveal scene before walking away.',
            model: 'minimax-speech-2.6',
          },
        },
        {
          id: 'aud-bgm-en',
          type: 'audio',
          data: {
            label: '悬疑背景音乐',
            audioTrackKind: 'bgm',
            mode: 'music',
            prompt: 'Dark cyberpunk synth thriller underscore with steady rain percussion and deep sub bass',
            model: 'minimax-music-2.5',
          },
        },
        {
          id: 'aud-sfx-en',
          type: 'audio',
          data: {
            label: '雨声环境音效',
            audioTrackKind: 'sfx',
            mode: 'sfx',
            prompt: 'Heavy midnight thunderstorm ambience with distant neon hum and wet footsteps on asphalt',
            model: 'elevenlabs-sfx',
          },
        },
      ],
      edges: [{ id: 'e-s-i', source: 'scr-cn', target: 'img-cn' }],
    });
    assert.equal(voiceoverMixedReport.passed, true);
    assert.equal(voiceoverMixedReport.stats.errorCount, 0);
    const voIssues = voiceoverMixedReport.issues.filter(i => i.code === 'voiceover_language_mixed');
    assert.equal(voIssues.length, 1, `expected only voiceover node flagged, got ${JSON.stringify(voIssues)}`);
    assert.equal(voIssues[0].nodeId, 'aud-vo-mixed');
    assert.equal(voIssues[0].severity, 'warning');

    // Pure Chinese voiceover + English BGM/SFX -> zero warnings
    const cleanCnWithEnBgmReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'scr-cn', type: 'script', data: { label: '第一集剧本', text: '林夜站在雨夜天台，注视远处的霓虹塔楼。' } },
        { id: 'img-cn', type: 'image', data: { label: '镜头一关键帧', aspectRatio: '9:16', prompt: 'Rooftop detective overlooking neon skyline in rain', model: 'nano-banana-3' } },
        {
          id: 'aud-vo-clean',
          type: 'audio',
          data: {
            label: '中文旁白',
            audioTrackKind: 'voiceover',
            mode: 'text-to-speech',
            dialogueText: '三年前的那场雨夜，改变了一切。',
            model: 'minimax-speech-2.6',
          },
        },
        {
          id: 'aud-bgm-en',
          type: 'audio',
          data: {
            label: '背景配乐',
            audioTrackKind: 'bgm',
            prompt: 'Slow emotional cello and cyberpunk synth pad in minor key',
            model: 'minimax-music-2.5',
          },
        },
        {
          id: 'aud-sfx-en',
          type: 'audio',
          data: {
            label: '音效',
            audioTrackKind: 'sfx',
            prompt: 'Soft rain falling on rooftop concrete with distant thunder rumble',
            model: 'elevenlabs-sfx',
          },
        },
      ],
      edges: [{ id: 'e-clean', source: 'scr-cn', target: 'img-cn' }],
    });
    assert.equal(cleanCnWithEnBgmReport.passed, true);
    assert.equal(cleanCnWithEnBgmReport.stats.errorCount, 0);
    assert.equal(cleanCnWithEnBgmReport.stats.warningCount, 0, JSON.stringify(cleanCnWithEnBgmReport.issues));

    // Bilingual canvas: intentional English voiceover tracks must NOT trigger voiceover_language_mixed
    const bilingualReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'scr-cn', type: 'script', data: { label: '双语剧本', text: '开场中文旁白，第二幕切换英文解说。' } },
        { id: 'img-1', type: 'image', data: { label: '镜头一', aspectRatio: '9:16', prompt: 'Neon city skyline', model: 'nano-banana-3' } },
        { id: 'aud-cn', type: 'audio', data: { label: '中文旁白', audioTrackKind: 'voiceover', dialogueText: '夜幕降临，城市苏醒。', model: 'minimax-speech-2.6' } },
        { id: 'aud-en-lang', type: 'audio', data: { label: '旁白配音', language: 'en-US', audioTrackKind: 'voiceover', dialogueText: 'Welcome to the future of cinema.', model: 'minimax-speech-2.6' } },
        { id: 'aud-en-label', type: 'audio', data: { label: '英文旁白', audioTrackKind: 'voiceover', dialogueText: 'Every frame tells a story.', model: 'minimax-speech-2.6' } },
        { id: 'aud-en-plain', type: 'audio', data: { label: 'Narrator Scene 2', audioTrackKind: 'voiceover', dialogueText: 'The train leaves at midnight.', model: 'minimax-speech-2.6' } },
      ],
      edges: [{ id: 'e-bi', source: 'scr-cn', target: 'img-1' }],
    });
    assert.equal(bilingualReport.issues.filter(i => i.code === 'voiceover_language_mixed').length, 0, JSON.stringify(bilingualReport.issues));
  });

  it('OPEND-8749/8750: catches script-to-anchor pollution, Chinese/universal TTS stage cues, missing delivery aspectRatio, and orphan scene anchors across genres without false positives', () => {
    // 1. Modern urban drama: script/director -> character/scene/prop anchors (with or without own prompt) are blocking errors,
    //    orphan scene anchor & omitted aspectRatio warn, and Chinese TTS stage directions warn while normal colon dialogue stays clean.
    const urbanBroken = runTvCanvasAudit(
      {
        nodes: [
          { id: 'scr-ep1', type: 'script', data: { label: 'Ep 1 Script', prompt: 'Boardroom confrontation over forged merger contract.' } },
          { id: 'dir-ep1', type: 'director', data: { label: 'Director', prompt: 'Fast vertical cuts' } },
          { id: 'char-ceo', type: 'image', data: { label: 'Lead Turnaround', role: 'character', aspectRatio: '16:9', prompt: 'Tailored charcoal suit turnaround', model: 'nano-banana-3' } },
          { id: 'scene-lobby', type: 'image', data: { label: 'Glass Lobby', role: 'scene', aspectRatio: '9:16', model: 'nano-banana-3' } },
          { id: 'prop-ring', type: 'image', data: { label: 'Signet Ring', role: 'prop', aspectRatio: '9:16', prompt: 'Gold signet ring on marble', model: 'nano-banana-3' } },
          { id: 'kf-1', type: 'image', data: { label: 'Shot 1 KF', mode: 'image-to-image', prompt: 'CEO holds contract before tearing it', model: 'nano-banana-3' } },
          { id: 'kf-auto', type: 'image', data: { label: 'Shot 2 KF', mode: 'image-to-image', aspectRatio: 'auto', prompt: 'Close-up reaction', model: 'nano-banana-3' } },
          { id: 'vid-missing-ar', type: 'video', data: { label: 'Shot 1 Vid', mode: 'image-to-video', durationSec: 4, prompt: 'Hand tears contract', model: 'happywan-i2v' } },
          { id: 'vid-auto-ar', type: 'video', data: { label: 'Shot 2 Vid', mode: 'image-to-video', aspectRatio: 'auto', durationSec: 4, prompt: 'Eyes widen', model: 'happywan-i2v' } },
          { id: 'static-upload', type: 'image', data: { label: 'Uploaded Logo', outputAssets: [{ id: 'asset-u1' }] } },
          { id: 'vo-bracket', type: 'audio', data: { label: 'VO 1', audioTrackKind: 'voiceover', dialogueText: '（低沉男声，语速缓慢）这份合同，从来就没有签字。', model: 'tts-v2' } },
          { id: 'vo-colon', type: 'audio', data: { label: 'VO 2', audioTrackKind: 'voiceover', dialogueText: '苍老男声说书，语速缓慢：三年前那场收购案，另有隐情。', model: 'tts-v2' } },
          { id: 'vo-colon-list', type: 'audio', data: { label: 'VO 2b', audioTrackKind: 'voiceover', dialogueText: '1. 低沉男声：门外传来一个声音，快走！', model: 'tts-v2' } },
          { id: 'vo-period', type: 'audio', data: { label: 'VO 3', audioTrackKind: 'voiceover', dialogueText: '苍老男声说书，语速缓慢，气口留白，古韵不播音腔。风暴从今夜开始。', model: 'tts-v2' } },
          { id: 'vo-en-cue', type: 'audio', data: { label: 'EN VO', language: 'en-US', audioTrackKind: 'voiceover', dialogueText: '[whispering, slow] Do not sign that merger.', model: 'tts-v2' } },
          { id: 'vo-clean-colon', type: 'audio', data: { label: 'Clean Dialogue 1', audioTrackKind: 'voiceover', dialogueText: '记住我说的：天亮前别回头。', model: 'tts-v2' } },
          { id: 'vo-clean-mention', type: 'audio', data: { label: 'Clean Dialogue 2', audioTrackKind: 'voiceover', dialogueText: '我听见门外有个男声在喊救命。快开门！', model: 'tts-v2' } },
          { id: 'vo-clean-colon2', type: 'audio', data: { label: 'Clean Dialogue 3', audioTrackKind: 'voiceover', dialogueText: '她只留下一句话：别相信任何人。', model: 'tts-v2' } },
          { id: 'vo-clean-reported-phone', type: 'audio', data: { label: 'Clean Dialogue 4', audioTrackKind: 'voiceover', dialogueText: '电话里那个男声说道：快走！', model: 'tts-v2' } },
          { id: 'vo-clean-reported-door', type: 'audio', data: { label: 'Clean Dialogue 5', audioTrackKind: 'voiceover', dialogueText: '门外传来一个女声：救命啊！', model: 'tts-v2' } },
          { id: 'bgm-en', type: 'audio', data: { label: 'Score', audioTrackKind: 'bgm', prompt: 'Narrator (deep voice): tense orchestral pulse with slow reverb', model: 'music-v2' } },
        ],
        edges: [
          { id: 'e-pollute-char', source: 'scr-ep1', target: 'char-ceo' },
          { id: 'e-pollute-scene', source: 'scr-ep1', target: 'scene-lobby' },
          { id: 'e-pollute-prop', source: 'dir-ep1', target: 'prop-ring' },
          { id: 'e-char-kf1', source: 'char-ceo', target: 'kf-1', targetHandle: 'ref_image' },
          { id: 'e-char-kf2', source: 'char-ceo', target: 'kf-auto', targetHandle: 'ref_image' },
          { id: 'e-kf1-v1', source: 'kf-1', target: 'vid-missing-ar', targetHandle: 'first_frame' },
          { id: 'e-kf2-v2', source: 'kf-auto', target: 'vid-auto-ar', targetHandle: 'first_frame' },
        ],
      },
      { targetAspectRatio: '9:16' },
    );

    assert.equal(urbanBroken.passed, false);
    const pollutedNodes = new Set(
      urbanBroken.issues.filter(i => i.code === 'script_anchor_pollution' && i.severity === 'error').map(i => i.nodeId),
    );
    assert.deepEqual([...pollutedNodes].sort(), ['char-ceo', 'prop-ring', 'scene-lobby']);

    const missingArNodes = new Set(
      urbanBroken.issues.filter(i => i.code === 'missing_node_aspect_ratio' && i.severity === 'warning').map(i => i.nodeId),
    );
    assert.deepEqual(
      [...missingArNodes].sort(),
      ['kf-1', 'kf-auto', 'vid-missing-ar'],
      'must flag omitted aspectRatio on delivery image/video and image auto, while exempting video auto, turnarounds, and static uploads',
    );

    const orphanScenes = urbanBroken.issues.filter(i => i.code === 'unlinked_scene_reference');
    assert.equal(orphanScenes.length, 1);
    assert.equal(orphanScenes[0].nodeId, 'scene-lobby');
    assert.equal(orphanScenes[0].severity, 'warning');

    const stageCueNodes = new Set(
      urbanBroken.issues.filter(i => i.code === 'voiceover_stage_direction' && i.severity === 'warning').map(i => i.nodeId),
    );
    assert.deepEqual(
      [...stageCueNodes].sort(),
      ['vo-bracket', 'vo-colon', 'vo-colon-list', 'vo-en-cue', 'vo-period'],
      'must flag Chinese & universal stage cues on voiceover only, with 0 false positives on normal colon/narrative lines and BGM',
    );

    // 2. Cyberpunk & classical fantasy clean graphs: isolated anchors, explicit aspectRatio, wired scene + character refs, pure spoken VO -> 0 errors, 0 warnings
    const cleanMultiGenre = runTvCanvasAudit({
      aspectRatio: '16:9',
      nodes: [
        { id: 'scr-1', type: 'script', data: { label: 'Ep 1', prompt: 'Rooftop chase across rain-slicked towers.' } },
        { id: 'char-lead', type: 'image', data: { label: 'Detective Sheet', role: 'character', aspectRatio: '16:9', prompt: 'Neutral turnaround sheet', model: 'nano-banana-3' } },
        { id: 'scene-roof', type: 'image', data: { label: 'Rain Rooftop', role: 'scene', aspectRatio: '16:9', prompt: 'Empty wet rooftop at blue hour', model: 'nano-banana-3' } },
        { id: 'kf-open', type: 'image', data: { label: 'Shot 1 KF', mode: 'image-to-image', aspectRatio: '16:9', prompt: 'Detective poised before vaulting rail', model: 'nano-banana-3' } },
        { id: 'kf-cu', type: 'image', data: { label: 'Shot 2 ECU', mode: 'image-to-image', aspectRatio: '16:9', prompt: 'Tight eye close-up in rain', model: 'nano-banana-3' } },
        { id: 'vid-1', type: 'video', data: { label: 'Shot 1', mode: 'image-to-video', aspectRatio: '16:9', durationSec: 4, generateAudio: false, prompt: 'Leaps across wet gap', model: 'happywan-i2v' } },
        { id: 'vid-2', type: 'video', data: { label: 'Shot 2', mode: 'image-to-video', aspectRatio: 'auto', durationSec: 3, generateAudio: false, prompt: 'Pupils narrow as siren flashes', model: 'happywan-i2v' } },
        { id: 'vo-1', type: 'audio', data: { label: 'Shot 1 Line', audioTrackKind: 'voiceover', dialogueText: '信号只剩十秒，别掉队。', model: 'tts-v2' } },
        { id: 'ed-1', type: 'editor', data: { label: 'Ep 1 Cut', aspectRatio: '16:9', subtitles: [{ startSec: 0.4, endSec: 3.0, text: '信号只剩十秒，别掉队。' }] } },
      ],
      edges: [
        { id: 'e-c-1', source: 'char-lead', target: 'kf-open', targetHandle: 'ref_image' },
        { id: 'e-s-1', source: 'scene-roof', target: 'kf-open', targetHandle: 'ref_image' },
        { id: 'e-c-2', source: 'char-lead', target: 'kf-cu', targetHandle: 'ref_image' },
        { id: 'e-k1-v1', source: 'kf-open', target: 'vid-1', targetHandle: 'first_frame' },
        { id: 'e-k2-v2', source: 'kf-cu', target: 'vid-2', targetHandle: 'first_frame' },
        { id: 'e-v1-ed', source: 'vid-1', target: 'ed-1' },
        { id: 'e-v2-ed', source: 'vid-2', target: 'ed-1' },
        { id: 'e-vo-ed', source: 'vo-1', target: 'ed-1' },
      ],
    });
    assert.equal(cleanMultiGenre.passed, true, JSON.stringify(cleanMultiGenre.issues));
    assert.equal(cleanMultiGenre.stats.errorCount, 0);
    assert.equal(cleanMultiGenre.stats.warningCount, 0, JSON.stringify(cleanMultiGenre.issues));
  });

  it('OPEND-9236: supports dual-track Ref2V graphs, catches unwired zero-keyframe Ref2V actors, enforces maxInputImages/durations, and advises on voice-language mismatch', () => {
    // 1. Dual-track canvas: character anchor feeds Ref2V sequence directly + characterless auxiliary establishing keyframe -> passes with 0 blocking errors
    const dualTrackReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'char-lead', type: 'image', data: { label: 'Lead Portrait', role: 'character', aspectRatio: '9:16', prompt: 'Clean portrait', model: 'nano-banana-3' } },
        { id: 'scene-hall', type: 'image', data: { label: 'Palace Hall', role: 'scene', aspectRatio: '9:16', prompt: 'Empty hall', model: 'nano-banana-3' } },
        { id: 'kf-est', type: 'image', data: { label: 'Establishing KF', mode: 'image-to-image', aspectRatio: '9:16', prompt: 'Empty hall wide', model: 'nano-banana-3' } },
        { id: 'vid-est', type: 'video', data: { label: 'Establishing Shot', mode: 'image-to-video', aspectRatio: '9:16', durationSec: 4, generateAudio: false, prompt: 'Slow push-in', model: 'seedance-2.0' } },
        { id: 'vid-seq1', type: 'video', data: { label: 'Dialogue Seq 1', mode: 'reference-to-video', aspectRatio: '9:16', durationSec: 8, generateAudio: true, prompt: 'Continuous confrontation', model: 'seedance-2.0' } },
        { id: 'ed-1', type: 'editor', data: { label: 'Ep 1', aspectRatio: '9:16' } },
      ],
      edges: [
        { id: 'e1', source: 'scene-hall', target: 'kf-est', targetHandle: 'ref_image' },
        { id: 'e2', source: 'kf-est', target: 'vid-est', targetHandle: 'first_frame' },
        { id: 'e3', source: 'char-lead', target: 'vid-seq1', targetHandle: 'ref_image' },
        { id: 'e4', source: 'scene-hall', target: 'vid-seq1', targetHandle: 'ref_image' },
        { id: 'e5', source: 'vid-est', target: 'ed-1' },
        { id: 'e6', source: 'vid-seq1', target: 'ed-1' },
      ],
    });
    assert.equal(dualTrackReport.passed, true, JSON.stringify(dualTrackReport.issues));
    assert.equal(dualTrackReport.issues.filter(i => i.code === 'unlinked_character_reference').length, 0);
    assert.equal(dualTrackReport.issues.filter(i => i.code === 'keyframe_missing_character_ref').length, 1);

    // 2. Zero-keyframe Ref2V canvas with unwired character anchor -> caught as blocking unlinked_character_reference
    const unwiredRef2vReport = runTvCanvasAudit({
      aspectRatio: '9:16',
      nodes: [
        { id: 'char-lead', type: 'image', data: { label: 'Lead Portrait', role: 'character', aspectRatio: '9:16', prompt: 'Clean portrait', model: 'nano-banana-3' } },
        { id: 'scene-hall', type: 'image', data: { label: 'Palace Hall', role: 'scene', aspectRatio: '9:16', prompt: 'Empty hall', model: 'nano-banana-3' } },
        { id: 'vid-seq1', type: 'video', data: { label: 'Dialogue Seq 1', mode: 'reference-to-video', aspectRatio: '9:16', durationSec: 8, generateAudio: true, prompt: 'Speak', model: 'seedance-2.0' } },
      ],
      edges: [
        { id: 'e1', source: 'scene-hall', target: 'vid-seq1', targetHandle: 'ref_image' },
      ],
    });
    assert.equal(unwiredRef2vReport.passed, false);
    assert.equal(unwiredRef2vReport.issues.some(i => i.code === 'unlinked_character_reference' && i.nodeId === 'char-lead'), true);

    // 3. Capacity & duration checks when live model capability hints are supplied + voice-language mismatch advisory
    const capReport = runTvCanvasAudit(
      {
        aspectRatio: '9:16',
        nodes: [
          { id: 'c1', type: 'image', data: { role: 'character', aspectRatio: '9:16', prompt: 'A', model: 'img-m' } },
          { id: 'c2', type: 'image', data: { role: 'character', aspectRatio: '9:16', prompt: 'B', model: 'img-m' } },
          { id: 's1', type: 'image', data: { role: 'scene', aspectRatio: '9:16', prompt: 'Hall', model: 'img-m' } },
          { id: 'v1', type: 'video', data: { mode: 'reference-to-video', aspectRatio: '9:16', durationSec: 12, generateAudio: true, prompt: 'Talk', model: 'vid-cap-2' } },
          { id: 'vo-bad-zh', type: 'audio', data: { audioTrackKind: 'voiceover', voiceId: 'en_male_tim_uranus_bigtts', dialogueText: '这一局，我们赢定了。', model: 'tts-v2' } },
          { id: 'vo-bad-en', type: 'audio', data: { audioTrackKind: 'voiceover', voiceId: 'zh_female_vv_uranus_bigtts', dialogueText: 'The train leaves at midnight.', model: 'tts-v2' } },
          { id: 'vo-good-zh', type: 'audio', data: { audioTrackKind: 'voiceover', voiceId: 'zh_male_m191_uranus_bigtts', dialogueText: '天亮前撤离。', model: 'tts-v2' } },
          { id: 'vo-good-en', type: 'audio', data: { audioTrackKind: 'voiceover', language: 'en-US', voiceId: 'en_male_tim_uranus_bigtts', dialogueText: 'Move before dawn.', model: 'tts-v2' } },
        ],
        edges: [
          { id: 'e1', source: 'c1', target: 'v1', targetHandle: 'ref_image' },
          { id: 'e2', source: 'c2', target: 'v1', targetHandle: 'ref_image' },
          { id: 'e3', source: 's1', target: 'v1', targetHandle: 'ref_image' },
        ],
      },
      {
        knownModels: [
          { id: 'vid-cap-2', modality: 'video', supportedModes: ['text-to-video', 'image-to-video', 'reference-to-video'], maxInputImages: 2, supportedDurations: [5, 10] },
        ],
      },
    );
    assert.equal(capReport.passed, false);
    assert.equal(capReport.issues.some(i => i.code === 'input_images_exceeded' && i.nodeId === 'v1'), true);
    assert.equal(capReport.issues.some(i => i.code === 'unsupported_shot_duration' && i.nodeId === 'v1'), true);
    const mismatchNodes = capReport.issues
      .filter(i => i.code === 'voiceover_voice_language_mismatch' && i.severity === 'warning')
      .map(i => i.nodeId)
      .sort();
    assert.deepEqual(mismatchNodes, ['vo-bad-en', 'vo-bad-zh']);
  });

  it('interactive_audit passes a clean branching story with multiple reachable endings', () => {
    const cleanStory: TvInternalInteractiveStoryGraph = {
      id: 'story-clean',
      projectId: 'tv-1',
      title: 'Midnight Crossing',
      startNodeId: 'intro',
      nodes: [
        {
          id: 'intro',
          role: 'start',
          choices: [
            { id: 'c-left', label: 'Take bridge', targetNodeId: 'bridge' },
            { id: 'c-right', label: 'Take subway', targetNodeId: 'subway' },
          ],
        },
        { id: 'bridge', role: 'main', nextNodeId: 'end-good' },
        { id: 'subway', role: 'main', nextNodeId: 'end-secret' },
        { id: 'end-good', role: 'ending', ending: { id: 'e1', title: 'Escape', kind: 'good' } },
        { id: 'end-secret', role: 'ending', ending: { id: 'e2', title: 'Hidden Truth', kind: 'secret' } },
      ],
    };

    const report = runTvInteractiveAudit(cleanStory);
    assert.equal(report.passed, true, JSON.stringify(report.issues));
    assert.equal(report.stats.errorCount, 0);
    assert.deepEqual([...report.reachableEndingIds].sort(), ['end-good', 'end-secret']);

    // Only an enabled choice timer can reach the convergence scene.
    const convergeTimeoutStory: TvInternalInteractiveStoryGraph = {
      id: 'story-timeout',
      projectId: 'tv-1',
      startNodeId: 's-start',
      nodes: [
        { id: 's-start', role: 'start', choiceTrigger: { mode: 'at_end', countdownMs: 5000, timeoutTargetNodeId: 's-conv' },
          choices: [{ id: 'skip', targetNodeId: 's-end' }] },
        { id: 's-conv', role: 'converge', nextNodeId: 's-end' },
        { id: 's-end', role: 'ending', ending: { id: 'e-t', title: 'Timeout Ending', kind: 'neutral' } },
      ],
    };
    const timeoutReport = runTvInteractiveAudit(convergeTimeoutStory);
    assert.equal(timeoutReport.passed, true, JSON.stringify(timeoutReport.issues));
    assert.deepEqual(timeoutReport.reachableEndingIds, ['s-end']);
  });

  it('interactive_audit catches missing start, broken choice targets, orphan scenes, dead ends, missing endings, and inescapable cycles', () => {
    const brokenStory: TvInternalInteractiveStoryGraph = {
      id: 'story-broken',
      projectId: 'tv-1',
      startNodeId: 's1',
      nodes: [
        {
          id: 's1',
          role: 'start',
          choices: [
            { id: 'c-dead', targetNodeId: 's-dead' },
            { id: 'c-loop', targetNodeId: 's-loop-a' },
            { id: 'c-broken', targetNodeId: 'missing-scene' },
          ],
        },
        { id: 's-dead', role: 'main', choices: [] },
        { id: 's-loop-a', role: 'main', nextNodeId: 's-loop-b' },
        { id: 's-loop-b', role: 'main', nextNodeId: 's-loop-a' },
        { id: 's-orphan', role: 'main', nextNodeId: 'end-unreachable' },
        { id: 'end-unreachable', role: 'ending', ending: { id: 'e-u', title: 'Unreachable' } },
      ],
    };

    const report = runTvInteractiveAudit(brokenStory);
    assert.equal(report.passed, false);
    const codes = new Set(report.issues.map(i => i.code));
    assert.ok(codes.has('broken_choice_target'), 'must catch broken choice target');
    assert.ok(codes.has('dead_end_branch'), 'must catch dead-end branch');
    assert.ok(codes.has('orphan_scene'), 'must catch orphan scene');
    assert.ok(codes.has('unreachable_ending'), 'must catch unreachable ending');
    assert.ok(codes.has('inescapable_cycle'), 'must catch inescapable cycle');
    assert.ok(codes.has('no_reachable_ending'), 'must catch zero reachable endings');

    // Missing start scene & zero endings
    const emptyStoryReport = runTvInteractiveAudit({
      id: 'story-empty',
      projectId: 'tv-1',
      startNodeId: 'missing-start',
      nodes: [{ id: 'only', role: 'main', choices: [] }],
    });
    assert.equal(emptyStoryReport.passed, false);
    const emptyCodes = new Set(emptyStoryReport.issues.map(i => i.code));
    assert.ok(emptyCodes.has('missing_start_scene'));
    assert.ok(emptyCodes.has('missing_endings'));
  });

  it('interactive_audit catches out-of-bounds timing, invalid stage interaction geometry, and unguarded condition_route fallbacks', () => {
    const defectiveStory: TvInternalInteractiveStoryGraph = {
      id: 'story-geom-timing',
      projectId: 'tv-1',
      startNodeId: 's1',
      nodes: [
        {
          id: 's1',
          role: 'branch',
          media: { durationMs: 5000 },
          choiceTrigger: { mode: 'at_time', triggerAtMs: 6500 },
          branchInteraction: {
            mode: 'character_walk',
            actor: { startX: -5, startY: 50 },
            dropTarget: { xPct: 50, yPct: 50, radiusPct: 60 },
            zones: [{ choiceId: 'missing-choice', xPct: 120, yPct: 50, radiusPct: 0 }],
          },
          choices: [{ id: 'c1', label: 'Open', targetNodeId: 'e1' }],
          events: [
            {
              id: 'ev-hot',
              kind: 'hotspot',
              triggerAtMs: 4000,
              endAtMs: 3000,
              hotspot: { xPct: 10, yPct: 10, widthPct: 0, heightPct: 150, targetNodeId: 'e1' },
            },
            {
              id: 'ev-cond',
              kind: 'condition_route',
              triggerAtMs: 7000,
              branches: [
                {
                  id: 'b1',
                  targetNodeId: 'e1',
                  condition: { mode: 'all', clauses: [{ variableId: 'trust', op: 'gte', value: 5 }] },
                },
              ],
            },
          ],
        },
        { id: 'e1', role: 'ending', ending: { id: 'end-1', title: 'Resolved', kind: 'good' } },
      ],
    };

    const defective = runTvInteractiveAudit(defectiveStory);
    assert.equal(defective.passed, false);
    const codes = new Set(defective.issues.map(i => i.code));
    assert.ok(codes.has('timing_out_of_bounds'), 'must flag timing outside [0, durationMs] or endAtMs < triggerAtMs');
    assert.ok(codes.has('invalid_interaction'), 'must flag out-of-range stage coords, invalid radius, and missing zone choiceId');
    assert.ok(codes.has('missing_condition_fallback'), 'must warn when condition_route has no unguarded fallback branch');

    const cleanStory: TvInternalInteractiveStoryGraph = {
      id: 'story-geom-clean',
      projectId: 'tv-1',
      startNodeId: 's1',
      nodes: [
        {
          id: 's1',
          role: 'branch',
          media: { durationMs: 5000 },
          choiceTrigger: { mode: 'at_time', triggerAtMs: 4200 },
          branchInteraction: {
            mode: 'scene_hotspots',
            zones: [{ choiceId: 'c1', xPct: 35, yPct: 60, radiusPct: 18 }],
          },
          choices: [{ id: 'c1', label: 'Open', targetNodeId: 'e1' }],
          events: [
            {
              id: 'ev-hot',
              kind: 'hotspot',
              triggerAtMs: 1000,
              endAtMs: 4000,
              hotspot: { xPct: 20, yPct: 20, widthPct: 30, heightPct: 25, targetNodeId: 'e1' },
            },
            {
              id: 'ev-cond',
              kind: 'condition_route',
              triggerAtMs: 4500,
              branches: [
                { id: 'b1', targetNodeId: 'e1', condition: { mode: 'all', clauses: [{ variableId: 'trust', op: 'gte', value: 5 }] } },
                { id: 'b-fallback', targetNodeId: 'e1' },
              ],
            },
          ],
        },
        { id: 'e1', role: 'ending', ending: { id: 'end-1', title: 'Resolved', kind: 'good' } },
      ],
    };
    const clean = runTvInteractiveAudit(cleanStory);
    assert.equal(clean.passed, true, JSON.stringify(clean.issues));
    assert.equal(clean.issues.length, 0);

    // Zone referencing a missing choiceId must still fail even when scene.choices is empty
    const emptyChoicesZoneReport = runTvInteractiveAudit({
      id: 'story-empty-choices-zone',
      projectId: 'tv-1',
      startNodeId: 's1',
      nodes: [
        {
          id: 's1',
          role: 'branch',
          nextNodeId: 'e1',
          choices: [],
          branchInteraction: {
            mode: 'scene_hotspots',
            zones: [{ choiceId: 'c1', xPct: 35, yPct: 60, radiusPct: 18 }],
          },
        },
        { id: 'e1', role: 'ending', ending: { id: 'end-1', title: 'Resolved', kind: 'good' } },
      ],
    });
    assert.equal(emptyChoicesZoneReport.passed, false);
    assert.ok(
      emptyChoicesZoneReport.issues.some(i => i.code === 'invalid_interaction' && i.nodeId === 's1' && i.choiceId === 'c1'),
      `expected invalid_interaction for dangling zone choiceId when scene has no choices, got ${JSON.stringify(emptyChoicesZoneReport.issues)}`,
    );

    // condition_route fallback semantics: isFallback:true with stale clauses is valid; empty 'any' clauses is NOT a fallback; empty 'all' clauses IS valid
    const staleFallbackStoryReport = runTvInteractiveAudit({
      id: 'story-stale-fallback',
      projectId: 'tv-1',
      startNodeId: 's1',
      nodes: [
        {
          id: 's1',
          role: 'branch',
          media: { durationMs: 5000 },
          events: [
            {
              id: 'ev-cond-fallback',
              kind: 'condition_route',
              triggerAtMs: 2000,
              branches: [
                { id: 'b1', targetNodeId: 'e1', condition: { mode: 'all', clauses: [{ variableId: 'trust', op: 'gte', value: 5 }] } },
                { id: 'b-fb', targetNodeId: 'e1', isFallback: true, condition: { mode: 'all', clauses: [{ variableId: 'stale', op: 'eq', value: 1 }] } },
              ],
            },
            {
              id: 'ev-cond-empty-all',
              kind: 'condition_route',
              triggerAtMs: 3000,
              branches: [
                { id: 'b2', targetNodeId: 'e1', condition: { mode: 'all', clauses: [] } },
              ],
            },
          ],
        },
        { id: 'e1', role: 'ending', ending: { id: 'end-1', title: 'Resolved', kind: 'good' } },
      ],
    });
    assert.equal(staleFallbackStoryReport.passed, true, JSON.stringify(staleFallbackStoryReport.issues));
    assert.equal(
      staleFallbackStoryReport.issues.some(i => i.code === 'missing_condition_fallback'),
      false,
      `isFallback:true (even with stale clauses) and empty 'all' condition must not warn: ${JSON.stringify(staleFallbackStoryReport.issues)}`,
    );

    const emptyAnyConditionReport = runTvInteractiveAudit({
      id: 'story-empty-any',
      projectId: 'tv-1',
      startNodeId: 's1',
      nodes: [
        {
          id: 's1',
          role: 'branch',
          media: { durationMs: 5000 },
          events: [
            {
              id: 'ev-cond-empty-any',
              kind: 'condition_route',
              triggerAtMs: 2000,
              branches: [
                { id: 'b1', targetNodeId: 'e1', condition: { mode: 'any', clauses: [] } },
              ],
            },
          ],
        },
        { id: 'e1', role: 'ending', ending: { id: 'end-1', title: 'Resolved', kind: 'good' } },
      ],
    });
    assert.ok(
      emptyAnyConditionReport.issues.some(i => i.code === 'missing_condition_fallback' && i.nodeId === 's1'),
      `empty 'any' condition evaluates to false and must warn missing_condition_fallback: ${JSON.stringify(emptyAnyConditionReport.issues)}`,
    );
  });
});

it('blocks unknown cast and invalid or missing timeout destinations', () => {
  const story: TvInternalInteractiveStoryGraph = {
    id: 'test', projectId: 'p', startNodeId: 'branch', cast: [{ id: 'lead', name: 'Lead' }],
    nodes: [
      { id: 'branch', characterIds: ['lead', 'ghost'], choices: [{ id: 'go', targetNodeId: 'end' }],
        choiceTrigger: { countdownMs: 5000, timeoutChoiceId: 'stale' } },
      { id: 'end', role: 'ending', choiceTrigger: { countdownMs: 1000 } },
    ],
  };
  assert.deepEqual(runTvInteractiveAudit(story).issues.filter(i => i.severity === 'error').map(i => i.code).sort(),
    ['invalid_character_ref', 'invalid_timeout_choice', 'missing_timeout_target']);
  story.nodes[0].characterIds = ['lead'];
  story.nodes[0].choiceTrigger!.timeoutChoiceId = 'go';
  delete story.nodes[1].choiceTrigger;
  assert.equal(runTvInteractiveAudit(story).passed, true);
});

function timedStory() {
  const story = parseScriptToStory({
    projectId: 'p', title: 'Test', scriptText: '## Start\n- Go → Left\n- Wait → Right\n## Left\n## Right',
  });
  const branch = story.nodes[0];
  const [go, wait] = branch.choices;
  branch.choiceTrigger = { mode: 'at_end' as const, countdownMs: 5000, timeoutChoiceId: go.id };
  const audit = () => runTvInteractiveAudit(story as TvInternalInteractiveStoryGraph);
  const timeout = () => {
    const started = createPlaySession(story, { autoStart: true });
    const ready = stepPlaySession(story, started, { type: 'clip_end' }).state;
    return stepPlaySession(story, ready, { type: 'timeout' });
  };
  return { story, branch, go, wait, audit, timeout };
}

it('ignores stale destinations on disabled timers', () => {
  const { branch, audit } = timedStory();
  for (const countdownMs of [undefined, 0, -1]) {
    branch.choiceTrigger = { mode: 'at_end', countdownMs, timeoutChoiceId: 'deleted', timeoutTargetNodeId: 'gone' };
    assert.equal(audit().passed, true, JSON.stringify(audit().issues));
  }
});

it('requires a reachable fallback when a conditional timeout choice can be locked', () => {
  const { branch, go, wait, audit, timeout } = timedStory();
  go.condition = { mode: 'all', clauses: [{ variableId: 'key', op: 'eq', value: true }] };
  assert.equal(timeout().changed, false);
  assert.equal(audit().passed, false);
  branch.choiceTrigger!.timeoutTargetNodeId = 'gone';
  assert.equal(audit().passed, false);
  branch.choiceTrigger!.timeoutTargetNodeId = wait.targetNodeId;
  assert.equal(audit().passed, true, JSON.stringify(audit().issues));
  assert.equal(timeout().state.currentNodeId, wait.targetNodeId);
});

it('rejects timers without a visible choice because the player never enters the decision state', () => {
  const { branch, go, wait, audit, timeout } = timedStory();
  branch.choiceTrigger = { mode: 'at_end', countdownMs: 1000, timeoutTargetNodeId: wait.targetNodeId };
  branch.nextNodeId = null;
  branch.choices = [];
  assert.equal(timeout().state.currentNodeId, branch.id);
  assert.ok(audit().issues.some(i => i.code === 'countdown_without_choices' && i.severity === 'error'));
  go.condition = { mode: 'all', clauses: [{ variableId: 'key', op: 'eq', value: true }] };
  go.lockedMode = 'hidden';
  branch.choices = [go];
  assert.ok(audit().issues.some(i => i.code === 'countdown_without_choices'));
});

it('blocks duplicate cast ids even for stories written outside normalization', () => {
  const { story, audit } = timedStory();
  story.cast = [{ id: 'lead', name: 'Ada' }, { id: 'lead', name: 'Ben' }];
  assert.ok(audit().issues.some(issue => issue.code === 'duplicate_cast_id' && issue.severity === 'error'));
});

for (const field of ['targetNodeId', 'timeoutTargetNodeId', 'timeoutChoiceId', 'characterIds', 'startNodeId', 'choiceId', 'castId', 'nodeId'] as const) {
  it(`rejects unnormalized ${field} before playback`, () => {
    const story: TvInternalInteractiveStoryGraph = {
      id: 'test', projectId: 'p', startNodeId: 'a', cast: [{ id: 'hero', name: 'Hero' }],
      nodes: [
        { id: 'a', characterIds: ['hero'], choices: [{ id: 'c1', targetNodeId: 'b' }],
          choiceTrigger: { countdownMs: 1000, timeoutChoiceId: 'c1', timeoutTargetNodeId: 'b' } },
        { id: 'b', role: 'ending' },
      ],
    };
    const scene = story.nodes[0];
    const choice = scene.choices![0];
    assert.equal(runTvInteractiveAudit(story).passed, true);
    switch (field) {
      case 'targetNodeId': choice.targetNodeId = ' b '; break;
      case 'timeoutTargetNodeId': scene.choiceTrigger!.timeoutTargetNodeId = ' b '; break;
      case 'timeoutChoiceId': scene.choiceTrigger!.timeoutChoiceId = ' c1 '; break;
      case 'characterIds': scene.characterIds = [' hero ']; break;
      case 'startNodeId': story.startNodeId = ' a '; break;
      case 'choiceId': choice.id = scene.choiceTrigger!.timeoutChoiceId = ' c1 '; break;
      case 'castId': scene.characterIds = [story.cast![0].id = ' hero ']; break;
      case 'nodeId': scene.id = story.startNodeId = ' a '; break;
    }
    const report = runTvInteractiveAudit(story);
    assert.equal(report.passed, false);
    assert.ok(report.issues.some(issue => issue.severity === 'error'));
    if (field === 'timeoutTargetNodeId' || field === 'timeoutChoiceId') {
      scene.choiceTrigger!.countdownMs = 0;
      assert.ok(runTvInteractiveAudit(story).issues.some(issue => issue.severity === 'error'));
    }
  });
}
