/**
 * Declarative StudioRegistry covering Game, Design, Motion, and TV studios.
 * Pure data + JSON Schema definitions shared across MCP Kernel, Studio GUI shell, and CI gates.
 */
import { designExportFormats, designScenarios } from '../design-project.ts';
import { gameGenres, gameSettings, gameStyles } from '../game-contract.ts';
import { GAME_RUNTIME_KIT_IDS } from '../game-runtime-kit.ts';
import { gameCustomizeFields } from '../game-tools.ts';
import { canvasPresets } from '../composition-canvas.ts';
import type { StudioApprovalPolicy, StudioOperationSpec, StudioSpec } from './types.ts';
import { webPublishReadOnlySubActions } from '../web-publish.ts';
import {
  isTvAdvancedActionEnabled,
  isTvAdvancedActionId,
  resolveTvAdvancedCapabilities,
  TV_ADVANCED_ACTION_IDS,
  TV_ADVANCED_ACTIONS_ENV,
} from '../tv-capabilities.ts';

export {
  isTvAdvancedActionEnabled,
  isTvAdvancedActionId,
  resolveTvAdvancedCapabilities,
  TV_ADVANCED_ACTION_IDS,
  TV_ADVANCED_ACTIONS_ENV,
};

export const cloudWebPublishPolicy = {
  approvalPolicy: 'external_action' satisfies StudioApprovalPolicy,
  readOnlySubActions: webPublishReadOnlySubActions,
} as const;

const obj = (properties: Record<string, unknown>, required: string[] = [], additionalProperties = false) => ({
  type: 'object',
  properties,
  required,
  additionalProperties,
});

const relPath = { type: 'string', minLength: 1, maxLength: 240 };
const revision = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const shortId = { type: 'string', minLength: 1, maxLength: 100 };

const compactGameAction = {
  type: 'object',
  properties: {
    type: { enum: ['key', 'mouse', 'wait', 'screenshot', 'burst', 'action'] },
    key: { type: 'string', maxLength: 32 },
    event: { enum: ['down', 'up', 'press', 'move', 'click'] },
    x: { type: 'number', minimum: 0, maximum: 1280 },
    y: { type: 'number', minimum: 0, maximum: 1280 },
    selector: { type: 'string', maxLength: 80 },
    button: { enum: ['left', 'middle', 'right'] },
    ms: { type: 'integer', minimum: 0, maximum: 10000 },
    label: { type: 'string', maxLength: 40 },
    count: { type: 'integer', minimum: 2, maximum: 6 },
    intervalMs: { type: 'integer', minimum: 50, maximum: 500 },
    repeat: { type: 'integer', minimum: 1, maximum: 20 },
    action: { type: 'object', additionalProperties: true },
  },
  required: ['type'],
  additionalProperties: false,
};

const compactSimStep = obj(
  {
    fromTick: { type: 'integer', minimum: 1, maximum: 10000 },
    toTick: { type: 'integer', minimum: 1, maximum: 10000 },
    action: { type: 'object', additionalProperties: true },
  },
  ['fromTick', 'toTick', 'action'],
);

const gameStudioSpec: StudioSpec = {
  id: 'game',
  title: 'Game Studio',
  summary: 'Build, validate, simulate, playtest, capture covers/trailers, and publish single-player 2D/3D/9:16 browser games.',
  scenarios: [
    { id: '2d-game', title: '2D Game', summary: 'Canvas/WebGL 2D single-player browser game' },
    { id: '3d-game', title: '3D Game', summary: 'Three.js 3D single-player browser game' },
    { id: 'portrait-minigame', title: 'Portrait Mini-Game', summary: 'WeChat/Douyin 9:16 one-hand standalone mini-game with saves and IAA hooks' },
    { id: 'playable-ad', title: 'Playable Ad', summary: 'Portrait instant-play ad unit with end-card CTA' },
  ],
  createConfigSchema: obj(
    {
      prompt: { type: 'string', minLength: 1, maxLength: 20000 },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      genre: { enum: [...gameGenres] },
      style: { enum: [...gameStyles] },
      setting: { enum: [...gameSettings] },
      orientation: { enum: ['landscape', 'portrait'] },
      playableAd: { type: 'boolean' },
      multiplayer: { type: 'boolean' },
      runtimeKits: { type: 'array', maxItems: 10, items: { enum: [...GAME_RUNTIME_KIT_IDS] } },
    },
    ['prompt'],
  ),
  filePolicy: {
    concurrency: 'none',
    maxFilesPerBatch: 100,
    maxBatchBytes: 8 * 1024 * 1024,
    readonlyTemplateGuard: true,
    postWriteHook: 'mark_building',
    requiredLockFields: [],
  },
  versioning: { supported: false },
  verifiers: {
    validate: {
      id: 'validate',
      summary: 'Validate local entry scripts, CSP/CDN rules, and logic exports without launching a browser.',
      readOnly: true,
      schemaMode: 'inline',
      inputSchema: obj({}),
      responseEnvelope: 'json',
    },
    playtest: {
      id: 'playtest',
      summary: 'Run server-owned headless Chrome with SwiftShader, scripted inputs, invariants, kinematics and screenshots.',
      readOnly: true,
      schemaMode: 'inline',
      inputSchema: obj({
        clients: { type: 'integer', minimum: 1, maximum: 4 },
        scripts: { type: 'array', maxItems: 100, items: { anyOf: [compactGameAction, { type: 'array', maxItems: 100, items: compactGameAction }] } },
        durationMs: { type: 'integer', minimum: 0, maximum: 60000 },
        room: { type: 'string', maxLength: 100 },
        movementThreshold: { type: 'number', minimum: 0, maximum: 100 },
        expectedPhase: { type: 'string', maxLength: 64 },
        requireSelfTests: { type: 'boolean', description: 'Fail playtest when runSelfTests() is missing, invalid or failing. Studio-authored source also requires a passing result before ready.' },
        waitForReadyMs: { type: 'integer', minimum: 0, maximum: 30000 },
        query: { anyOf: [{ type: 'string', maxLength: 500 }, { type: 'object', additionalProperties: true }] },
        containerAudit: { type: 'boolean' },
        audioAudit: { type: 'boolean' },
        personaAudit: { type: 'boolean' },
      }),
      responseEnvelope: 'json',
    },
    simulate: {
      id: 'simulate',
      summary: 'Run deterministic logic.js simulation in GameRuntime without a browser (only when hasLogicModule=true).',
      readOnly: true,
      schemaMode: 'inline',
      inputSchema: obj({
        players: { type: 'integer', minimum: 1, maximum: 4 },
        scripts: {
          anyOf: [
            { enum: ['idle', 'reference'] },
            { type: 'array', minItems: 1, maxItems: 1000, items: { anyOf: [{ enum: ['idle', 'reference'] }, compactSimStep, { type: 'array', maxItems: 1000, items: compactSimStep }] } },
          ],
        },
        maxTicks: { type: 'integer', minimum: 1, maximum: 10000 },
      }),
      responseEnvelope: 'json',
    },
    compliance: {
      id: 'compliance',
      summary: 'Run read-only Clean-Room Original Remake & store compliance audit, returning findings, fileDigests, and COMMERCIAL_AUDIT.md text.',
      readOnly: true,
      schemaMode: 'inline',
      inputSchema: obj({
        chinaStore: { type: 'boolean' },
        triage: { type: 'boolean' },
        includeTemplates: { type: 'boolean' },
        sourceGameId: { type: 'string', maxLength: 101 },
        includeMarkdown: { type: 'boolean' },
      }),
      responseEnvelope: 'json',
    },
  },
  actions: {
    customize: {
      id: 'customize',
      summary: 'Read or save an owned game copy’s remix settings. For save, supply the full customization and the shelfRevision returned by get for hosted games.',
      readOnly: false, readOnlySubActions: ['get'], schemaMode: 'on_demand',
      inputSchema: obj(gameCustomizeFields, ['subAction']), responseEnvelope: 'json',
    },
    capture_cover: {
      id: 'capture_cover',
      summary: 'Capture 1280x720 cover image to assets/cover.png via server-owned headless Chrome.',
      readOnly: false,
      schemaMode: 'inline',
      inputSchema: obj({
        room: { type: 'string', maxLength: 100 },
        actions: { type: 'array', maxItems: 100, items: compactGameAction },
        delayMs: { type: 'integer', minimum: 0, maximum: 10000 },
        waitForReadyMs: { type: 'integer', minimum: 0, maximum: 30000 },
      }),
      responseEnvelope: 'json',
    },
    trailer: {
      id: 'trailer',
      summary: 'Start or inspect a background gameplay-to-trailer recording and MP4 render job.',
      readOnly: false,
      schemaMode: 'on_demand',
      asyncJob: true,
      readOnlySubActions: ['status'],
      inputSchema: obj({ subAction: { enum: ['start', 'status'] }, mode: { enum: ['default', 'playable_fail_close'] } }, ['subAction']),
      responseEnvelope: 'json',
    },
    export: {
      id: 'export',
      summary: 'Deterministically package a game for ad networks (CN Douyin/Tencent <=3MB + 9 global networks) or platform zips.',
      readOnly: false,
      schemaMode: 'on_demand',
      inputSchema: obj({
        format: { enum: ['playable', 'douyin_minigame', 'taptap', 'playgama', 'openpaas', 'zip'] },
        network: { enum: ['douyin_playable', 'tencent_playable', 'mraid', 'applovin', 'google', 'unity', 'meta', 'tiktok', 'mintegral', 'moloco', 'liftoff'] },
        ios: { type: 'string', maxLength: 500 },
        android: { type: 'string', maxLength: 500 },
        lang: { type: 'string', maxLength: 24 },
        difficulty: { type: 'string', maxLength: 32 },
        ctaText: { type: 'string', maxLength: 80 },
        startLevel: { type: 'integer', minimum: 1, maximum: 50 },
        mode: { type: 'string', maxLength: 40 },
        rewardedUnitId: { type: 'string', maxLength: 200 },
        interstitialUnitId: { type: 'string', maxLength: 200 },
        bannerUnitId: { type: 'string', maxLength: 200 },
        outputPath: { type: 'string', maxLength: 400 },
      }, ['format']),
      responseEnvelope: 'json',
    },
    tune: {
      id: 'tune',
      summary: 'Live-tune tuning.json or check Remix presets and replay guard results (mechanic, mechanic_verify).',
      readOnly: false,
      schemaMode: 'on_demand',
      readOnlySubActions: ['get', 'mechanic', 'mechanic_verify'],
      inputSchema: obj({
        subAction: { enum: ['get', 'apply_draft', 'propose_presets', 'commit', 'reset', 'mechanic', 'mechanic_verify'] },
        params: { type: 'object', additionalProperties: { type: 'number' } },
        simulateBroken: { type: 'boolean' },
        patch: { type: 'object', additionalProperties: true },
        focusIds: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 64 } },
        presets: { type: 'object', additionalProperties: true },
        presetId: { type: 'string', maxLength: 48 },
        note: { type: 'string', maxLength: 240 },
      }, ['subAction']),
      responseEnvelope: 'json',
    },
  },
  workflow: { startUri: 'opendesign://workflow/game/start', skillSlug: 'opendesign' },
  runtime: { engineId: 'game-runtime', startup: 'lazy' },
  shellGui: {
    routePrefix: '/game',
    artifactKind: 'game-project',
    composerIcon: 'gamepad-line',
    navOrder: 1,
    composerVisible: true,
  },
};

const designStudioSpec: StudioSpec = {
  id: 'design',
  title: 'Design Studio',
  summary: 'Author interactive HTML prototypes, mobile apps, slide decks, documents, live artifacts, and WebGL scenes.',
  scenarios: designScenarios.map(s => ({ id: s.id, title: s.label, summary: s.hint })),
  createConfigSchema: obj(
    {
      scenario: { enum: designScenarios.map(s => s.id) },
      title: { type: 'string', minLength: 1, maxLength: 120 },
      templateId: shortId,
      designSystemId: shortId,
    },
    ['scenario'],
  ),
  filePolicy: {
    concurrency: 'expected_revision',
    maxFilesPerBatch: 100,
    maxBatchBytes: 8 * 1024 * 1024,
    readonlyTemplateGuard: false,
    postWriteHook: 'none',
    requiredLockFields: ['expectedRevision'],
  },
  versioning: { supported: true },
  verifiers: {
    check: {
      id: 'check',
      summary: 'Inspect design project entry file, revision integrity, and file inventory (or run headless layout/PPTX verification when viewports/steps/checkExportedPptx are supplied).',
      readOnly: true,
      schemaMode: 'on_demand',
      inputSchema: obj({
        entry: relPath,
        viewports: {
          type: 'array',
          minItems: 1,
          maxItems: 6,
          items: obj({
            width: { type: 'integer', minimum: 240, maximum: 3840 },
            height: { type: 'integer', minimum: 240, maximum: 3840 },
            label: { type: 'string', minLength: 1, maxLength: 40 },
          }, ['width', 'height']),
        },
        steps: {
          type: 'array',
          maxItems: 40,
          items: obj({
            type: { enum: ['click', 'fill', 'select', 'wait', 'assertSelector', 'assertNoOverflow'] },
            selector: { type: 'string', minLength: 1, maxLength: 300 },
            value: { type: 'string', maxLength: 2000 },
            ms: { type: 'integer', minimum: 0, maximum: 10000 },
            textContains: { type: 'string', maxLength: 500 },
            visible: { type: 'boolean' },
            minCount: { type: 'integer', minimum: 0, maximum: 1000 },
            viewport: { type: 'string', minLength: 1, maxLength: 40 },
            label: { type: 'string', minLength: 1, maxLength: 60 },
          }, ['type']),
        },
        checkExportedPptx: { type: 'boolean' },
        exportId: uuid,
      }),
      responseEnvelope: 'json',
    },
    verify: {
      id: 'verify',
      summary: 'Run isolated headless Chromium layout, overflow, console, broken-image, interaction-step, contact-sheet, and exported .pptx verification on a design project.',
      readOnly: true,
      schemaMode: 'inline',
      inputSchema: obj({
        entry: relPath,
        viewports: {
          type: 'array',
          minItems: 1,
          maxItems: 6,
          items: obj({
            width: { type: 'integer', minimum: 240, maximum: 3840 },
            height: { type: 'integer', minimum: 240, maximum: 3840 },
            label: { type: 'string', minLength: 1, maxLength: 40 },
          }, ['width', 'height']),
        },
        steps: {
          type: 'array',
          maxItems: 40,
          items: obj({
            type: { enum: ['click', 'fill', 'select', 'wait', 'assertSelector', 'assertNoOverflow'] },
            selector: { type: 'string', minLength: 1, maxLength: 300 },
            value: { type: 'string', maxLength: 2000 },
            ms: { type: 'integer', minimum: 0, maximum: 10000 },
            textContains: { type: 'string', maxLength: 500 },
            visible: { type: 'boolean' },
            minCount: { type: 'integer', minimum: 0, maximum: 1000 },
            viewport: { type: 'string', minLength: 1, maxLength: 40 },
            label: { type: 'string', minLength: 1, maxLength: 60 },
          }, ['type']),
        },
        checkExportedPptx: { type: 'boolean' },
        exportId: uuid,
      }),
      responseEnvelope: 'json',
    },
  },
  actions: {
    comments: {
      id: 'comments',
      summary: 'List, create, resolve/update, or delete element and region review annotations.',
      readOnly: false,
      schemaMode: 'inline',
      readOnlySubActions: ['list'],
      inputSchema: obj(
        {
          subAction: { enum: ['list', 'create', 'update', 'delete'] },
          expectedRevision: revision,
          commentId: uuid,
          expectedCommentRevision: { type: 'integer', minimum: 1, maximum: 1_000_000 },
          text: { type: 'string', maxLength: 4000 },
          status: { enum: ['open', 'resolved'] },
          anchor: { type: 'object', additionalProperties: true },
        },
        ['subAction'],
      ),
      responseEnvelope: 'json',
    },
    export: {
      id: 'export',
      summary: 'Export a design project to zip, open-design zip, standalone HTML, PDF, PNG, or PPTX.',
      readOnly: false,
      schemaMode: 'on_demand',
      inputSchema: obj(
        {
          format: { enum: [...designExportFormats] },
          versionId: uuid,
          filePath: relPath,
          outputPath: { type: 'string', minLength: 1, maxLength: 1000 },
        },
        ['format'],
      ),
      responseEnvelope: 'json',
    },
    import: {
      id: 'import',
      summary: 'Import a local ZIP archive or folder into Design Studio as a new project.',
      readOnly: false,
      schemaMode: 'on_demand',
      inputSchema: obj(
        {
          sourcePath: { type: 'string', minLength: 1, maxLength: 1000 },
          title: { type: 'string', minLength: 1, maxLength: 120 },
          scenario: { enum: designScenarios.map(s => s.id) },
        },
        ['sourcePath'],
      ),
      responseEnvelope: 'json',
    },
    open_in: {
      id: 'open_in',
      summary: 'Open a design project folder in a local code editor or file manager.',
      readOnly: true,
      schemaMode: 'on_demand',
      inputSchema: obj({ editorId: { type: 'string', minLength: 1, maxLength: 40 } }, ['editorId']),
      responseEnvelope: 'json',
    },
  },
  workflow: { startUri: 'opendesign://workflow/design/start', skillSlug: 'opendesign' },
  runtime: { engineId: 'design-runtime', startup: 'lazy' },
  shellGui: {
    routePrefix: '/design',
    artifactKind: 'design-project',
    composerIcon: 'layout-masonry-line',
    navOrder: 2,
    composerVisible: true,
  },
};

const motionStudioSpec: StudioSpec = {
  id: 'motion',
  title: 'Motion Studio',
  summary: 'Author editable Hyperframes HTML/GSAP motion compositions with versioned snapshots, captions, and verified MP4 renders.',
  scenarios: [
    { id: 'natural_language', title: 'Blank Motion Project', summary: 'Create an editable Hyperframes project from a brief' },
    { id: 'template', title: 'Template Motion Project', summary: 'Copy an editable native Motion template' },
    { id: 'reference_video', title: 'Reference Recreation', summary: 'Recreate motion structure from a reference video' },
  ],
  createConfigSchema: obj(
    {
      projectType: { enum: ['natural_language', 'template', 'reference_video'] },
      title: { type: 'string', minLength: 1, maxLength: 100 },
      requirements: { type: 'string', minLength: 1, maxLength: 8000 },
      namingLanguage: { type: 'string', minLength: 2, maxLength: 50 },
      sessionId: shortId,
      templateId: shortId,
      referenceVideoId: shortId,
      referenceUrl: { type: 'string', maxLength: 2000 },
    },
    ['projectType', 'title', 'requirements'],
  ),
  filePolicy: {
    concurrency: 'revision_and_version',
    maxFilesPerBatch: 100,
    maxBatchBytes: 8 * 1024 * 1024,
    readonlyTemplateGuard: false,
    postWriteHook: 'lint_html_timeline',
    requiredLockFields: ['expectedRevision', 'expectedVersionId'],
  },
  versioning: { supported: true },
  verifiers: {
    lint: {
      id: 'lint',
      summary: 'Run Hyperframes HTML/GSAP timeline lint checks on a Motion project.',
      readOnly: true,
      schemaMode: 'on_demand',
      inputSchema: obj({}),
      responseEnvelope: 'json',
    },
    info: {
      id: 'info',
      summary: 'Inspect Hyperframes duration, composition tracks, and timing metadata.',
      readOnly: true,
      schemaMode: 'on_demand',
      inputSchema: obj({}),
      responseEnvelope: 'json',
    },
  },
  actions: {
    export: {
      id: 'export',
      summary: 'Queue a background MP4 render or record playback review for a Motion project version.',
      readOnly: false,
      schemaMode: 'inline',
      asyncJob: true,
      inputSchema: obj({
        subAction: { enum: ['request', 'record_review'] },
        expectedRevision: revision,
        versionId: shortId,
        workId: uuid,
        jobId: shortId,
        compositionPath: relPath,
        audio: { enum: ['required', 'silent', 'optional'] },
        review: { type: 'object', additionalProperties: true },
      }),
      responseEnvelope: 'json',
    },
    canvas: {
      id: 'canvas',
      summary: 'Change a Motion HTML composition aspect ratio using contain or cover framing.',
      readOnly: false,
      schemaMode: 'on_demand',
      inputSchema: obj(
        {
          expectedRevision: revision,
          expectedVersionId: shortId,
          compositionPath: relPath,
          ratio: { enum: canvasPresets.map(p => p.ratio) },
          fit: { enum: ['contain', 'cover'] },
          summary: { type: 'string', maxLength: 300 },
        },
        ['expectedRevision', 'expectedVersionId', 'compositionPath', 'ratio', 'fit'],
      ),
      responseEnvelope: 'json',
    },
    captions: {
      id: 'captions',
      summary: 'Manage transcripts and animated caption tracks on a Motion HTML composition.',
      readOnly: false,
      schemaMode: 'on_demand',
      readOnlySubActions: ['caption_tracks', 'caption_export', 'get', 'list'],
      inputSchema: obj(
        {
          command: { type: 'string', minLength: 1, maxLength: 60 },
          compositionPath: relPath,
          transcriptId: shortId,
          expectedRevision: revision,
          expectedVersionId: shortId,
        },
        ['command'],
        true,
      ),
      responseEnvelope: 'json',
    },
    work_round: {
      id: 'work_round',
      summary: 'Manage silent video authoring rounds (begin, complete_generation, record_display, record_review).',
      readOnly: false,
      schemaMode: 'on_demand',
      inputSchema: obj(
        {
          subAction: { enum: ['begin', 'complete_generation', 'record_display', 'record_review'] },
          mode: { enum: ['create', 'modify'] },
          workId: uuid,
          expectedRevision: revision,
          expectedVersionId: shortId,
          display: { type: 'object', additionalProperties: true },
          review: { type: 'object', additionalProperties: true },
          generation: { type: 'boolean' },
          presentation: { enum: ['foreground', 'background', 'now'] },
        },
        ['subAction'],
      ),
      responseEnvelope: 'json',
    },
    archive: {
      id: 'archive',
      summary: 'Export Motion projects to editable ZIP or import a Motion ZIP archive.',
      readOnly: false,
      schemaMode: 'on_demand',
      inputSchema: obj(
        {
          subAction: { enum: ['export', 'import'] },
          projectIds: { type: 'array', items: shortId },
          all: { type: 'boolean' },
          sourcePath: { type: 'string', maxLength: 4096 },
        },
        ['subAction'],
      ),
      responseEnvelope: 'json',
    },
  },
  workflow: { startUri: 'opendesign://workflow/motion/start', skillSlug: 'opendesign' },
  runtime: { engineId: 'hyperframes', startup: 'lazy' },
  shellGui: {
    routePrefix: '/motion',
    artifactKind: 'motion-project',
    composerIcon: 'movie-2-line',
    navOrder: 3,
    composerVisible: true,
  },
};

const tvAspectRatioEnum = { enum: ['9:16', '16:9', '1:1', '3:4', '4:3', '2:3', '3:2', '21:9'] };
const tvRevision = { type: 'string', pattern: '^[0-9]{1,19}$' };

const tvStudioSpec: StudioSpec = {
  id: 'tv',
  title: 'Short Drama Studio',
  summary: 'Author multi-shot narrative AI video canvases: short dramas, motion comics, commercial films, music videos, 3D white-box blocking, and interactive stories.',
  scenarios: [
    { id: 'short-drama', title: 'Short Drama', summary: '9:16 vertical episodic AI short drama canvas' },
    { id: 'comic-drama', title: 'Motion Comic', summary: 'Stylized anime or motion comic multi-shot storyboard' },
    { id: 'commercial-film', title: 'Commercial Film', summary: 'Product hero, UGC ad, or game PV trailer DAG' },
    { id: 'music-mv', title: 'Music Video', summary: 'BPM-structured multi-shot music video storyboard' },
    { id: 'interactive-drama', title: 'Interactive Drama', summary: 'Branching narrative video story with endings and choice audit' },
  ],
  createConfigSchema: obj(
    {
      title: { type: 'string', minLength: 1, maxLength: 120 },
      prompt: { type: 'string', minLength: 1, maxLength: 16000 },
      aspectRatio: tvAspectRatioEnum,
      scenario: { enum: ['short-drama', 'comic-drama', 'commercial-film', 'music-mv', 'interactive-drama'] },
      referenceUrl: { type: 'string', maxLength: 2000 },
      templateId: shortId,
    },
    ['title'],
  ),
  projectWriteActions: Object.freeze(['create', 'update_meta']),
  filePolicy: {
    concurrency: 'expected_revision',
    maxFilesPerBatch: 1,
    maxBatchBytes: 2 * 1024 * 1024,
    readonlyTemplateGuard: false,
    postWriteHook: 'none',
    requiredLockFields: ['expectedRevision'],
  },
  versioning: { supported: false },
  verifiers: {
    canvas_audit: {
      id: 'canvas_audit',
      summary: 'Read-only deterministic canvas wiring audit checking dangling edges, missing reference media inputs, model/mode compatibility, aspect ratio drift, duration budget, and broken node references.',
      readOnly: true,
      schemaMode: 'on_demand',
      inputSchema: obj({
        canvasId: shortId,
        targetAspectRatio: tvAspectRatioEnum,
        maxDurationSec: { type: 'number', minimum: 1, maximum: 3600 },
        maxShotDurationSec: { type: 'number', minimum: 1, maximum: 120 },
        graph: { type: 'object', additionalProperties: true },
      }),
      responseEnvelope: 'json',
    },
    interactive_audit: {
      id: 'interactive_audit',
      summary: 'Read-only deterministic branching audit checking start-scene reachability, dead-end branches, orphan scenes, broken choice target IDs, missing endings, and inescapable cycles.',
      readOnly: true,
      schemaMode: 'on_demand',
      inputSchema: obj({
        storyId: shortId,
        story: { type: 'object', additionalProperties: true },
      }),
      responseEnvelope: 'json',
    },
  },
  actions: {
    canvas_author: {
      id: 'canvas_author',
      summary: 'Batch DAG canvas graph authoring and targeted node/edge edits (prompts, layout, wiring, user-uploaded reference assets). Writing AI-generated media output slots is strictly forbidden.',
      readOnly: false,
      schemaMode: 'on_demand',
      approvalPolicy: 'none',
      inputSchema: obj(
        {
          canvasId: shortId,
          expectedRevision: tvRevision,
          graph: { type: 'object', additionalProperties: true },
          operations: {
            type: 'array',
            minItems: 1,
            maxItems: 200,
            items: obj(
              {
                op: { enum: ['replace_graph', 'add_node', 'update_node', 'delete_node', 'connect_nodes', 'disconnect_nodes'] },
                graph: { type: 'object', additionalProperties: true },
                node: { type: 'object', additionalProperties: true },
                nodeId: shortId,
                data: { type: 'object', additionalProperties: true },
                edge: { type: 'object', additionalProperties: true },
                edgeId: shortId,
                source: shortId,
                target: shortId,
              },
              ['op'],
            ),
          },
        },
        ['expectedRevision'],
      ),
      responseEnvelope: 'json',
    },
    bind_node_asset: {
      id: 'bind_node_asset',
      summary: 'Bind an already-existing verified workspace asset (assetId or blobSha256) directly into a compatible image/video/audio TV canvas node output slot without re-generating. External URLs and unverified IDs are rejected.',
      readOnly: false,
      schemaMode: 'on_demand',
      approvalPolicy: 'none',
      inputSchema: obj(
        {
          canvasId: shortId,
          nodeId: shortId,
          assetId: { type: 'string', minLength: 1, maxLength: 256 },
          sourceProjectId: shortId,
          blobSha256: { type: 'string', minLength: 64, maxLength: 64 },
          expectedRevision: tvRevision,
          kind: { enum: ['image', 'video', 'audio'] },
          name: { type: 'string', minLength: 1, maxLength: 256 },
        },
        ['nodeId'],
      ),
      responseEnvelope: 'json',
    },
    stage_produce: {
      id: 'stage_produce',
      summary: 'Staged credit quote preview (dryRun=true or subAction=quote), human-confirmed paid execution/retakes (<= 20% retake cap), or direct 0-credit FFmpeg editor stitch (subAction=stitch without quoteId).',
      readOnly: false,
      readOnlySubActions: ['quote', 'preview_quote', 'status'],
      schemaMode: 'on_demand',
      asyncJob: true,
      approvalPolicy: 'billed',
      inputSchema: obj(
        {
          subAction: { enum: ['quote', 'preview_quote', 'execute', 'retake', 'stitch', 'status'] },
          canvasId: shortId,
          expectedRevision: tvRevision,
          batchId: shortId,
          stage: { enum: ['casting', 'keyframes', 'production', 'stitch', 'retake'] },
          dryRun: { type: 'boolean' },
          stitchOnly: { type: 'boolean' },
          quoteId: { type: 'string', minLength: 1, maxLength: 256 },
          nodeId: shortId,
          nodeIds: { type: 'array', maxItems: 100, items: shortId },
          targetNodeId: shortId,
          jobId: shortId,
        },
        [],
      ),
      responseEnvelope: 'json',
    },
    adapt_drama: {
      id: 'adapt_drama',
      summary: 'Adapt a short drama in TV chat. Pilot analyze accepts one videoUrl (public platform links subject to TV access), uploadId, staged blobSha256 or storyText. For background=true end the turn without polling. Read status once on follow-up with jobId, analysisId and runId. Use get to resume. Show relationships and ask direction before draft_script. Carry requested output length in targetDurationSec. Use build_workflow on the approved draft revision. Paid media requires a separate quote.',
      readOnly: false,
      readOnlySubActions: ['get', 'list', 'status'],
      schemaMode: 'on_demand',
      asyncJob: true,
      approvalPolicy: 'none',
      featureFlag: TV_ADVANCED_ACTIONS_ENV,
      inputSchema: obj(
        {
          subAction: { enum: ['analyze', 'status', 'get', 'list', 'regenerate_suggestions', 'draft_script', 'replan', 'build_workflow'] },
          analysisId: shortId,
          jobId: shortId,
          waitMs: { type: 'integer', minimum: 0, maximum: 10000 },
          uploadId: shortId,
          locale: { enum: ['zh-CN', 'en-US', 'ja-JP', 'ko-KR'] },
          startSec: { type: 'number', minimum: 0 },
          endSec: { type: 'number', exclusiveMinimum: 0 },
          runId: shortId,
          blobSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
          videoUrl: { type: 'string', maxLength: 8192 },
          storyText: { type: 'string', minLength: 1, maxLength: 15000 },
          title: { type: 'string', minLength: 1, maxLength: 120 },
          aspectRatio: { enum: ['9:16', '16:9', '1:1'] },
          targetDurationSec: { type: 'integer', minimum: 1, maximum: 60, description: 'Requested episode duration in seconds, independent of source length. Preserve on retries.' },
          customDirection: { type: 'string', maxLength: 8192 },
          shotCount: { anyOf: [{ type: 'integer', minimum: 1, maximum: 300 }, { const: 'auto' }] },
          suggestionId: shortId,
          targetStyle: shortId,
          useCustomOnly: { type: 'boolean' },
          videoModel: shortId,
          videoModelMode: { enum: ['auto', 'fixed'] },
          directorPass: { type: 'boolean' },
          expectedDraftRevision: { type: 'integer', minimum: 1 },
          preferenceHint: { type: 'string', maxLength: 8192 },
          excludeTitles: { type: 'array', items: shortId, maxItems: 20 },
        },
        ['subAction'],
      ),
      responseEnvelope: 'json',
    },
    sculta_3d: {
      id: 'sculta_3d',
      summary: 'Zero-GPU deterministic 3D white-box spatial blocking and multi-view camera renders for cross-shot spatial consistency.',
      readOnly: false,
      schemaMode: 'on_demand',
      approvalPolicy: 'none',
      featureFlag: TV_ADVANCED_ACTIONS_ENV,
      inputSchema: obj(
        {
          subAction: { enum: ['health', 'create_scene', 'update_scene', 'render_views'] },
          canvasId: shortId,
          nodeId: shortId,
          sceneSpec: { type: 'object', additionalProperties: true },
          cameraViews: { type: 'array', maxItems: 12, items: { type: 'object', additionalProperties: true } },
        },
        ['subAction'],
      ),
      responseEnvelope: 'json',
    },
    interactive_story: {
      id: 'interactive_story',
      summary: 'Author, inspect, or link branching interactive drama graphs with scenes, choices, variables, and multiple endings.',
      readOnly: false,
      readOnlySubActions: ['get', 'list'],
      schemaMode: 'on_demand',
      approvalPolicy: 'none',
      featureFlag: TV_ADVANCED_ACTIONS_ENV,
      inputSchema: obj(
        {
          subAction: { enum: ['create', 'get', 'list', 'replace', 'update', 'import_canvas', 'link_node'] },
          storyId: shortId,
          canvasId: shortId,
          title: { type: 'string', minLength: 1, maxLength: 120 },
          aspectRatio: { enum: ['9:16', '16:9'] },
          story: { type: 'object', additionalProperties: true },
          nodeId: shortId,
        },
        ['subAction'],
      ),
      responseEnvelope: 'json',
    },
  },
  workflow: { startUri: 'opendesign://workflow/tv/start', skillSlug: 'tv' },
  runtime: { engineId: 'opentv-cloud', startup: 'lazy' },
  shellGui: {
    routePrefix: '/tv',
    artifactKind: 'tv-canvas',
    composerIcon: 'clapperboard-line',
    navOrder: 4,
    composerVisible: true,
  },
};

export const STUDIO_SPECS: readonly StudioSpec[] = Object.freeze([
  gameStudioSpec,
  designStudioSpec,
  motionStudioSpec,
  tvStudioSpec,
]);

const studioById = new Map<string, StudioSpec>(STUDIO_SPECS.map(spec => [spec.id, spec]));

export function listStudioSpecs(): readonly StudioSpec[] {
  return STUDIO_SPECS;
}

export function getStudioSpec(studioId: string | undefined): StudioSpec | undefined {
  return typeof studioId === 'string' ? studioById.get(studioId) : undefined;
}

export function findStudioOperation(
  studioId: string,
  kind: 'verifiers' | 'actions',
  operationId: string,
): StudioOperationSpec | undefined {
  const spec = getStudioSpec(studioId);
  if (!spec) return undefined;
  return spec[kind][operationId];
}

export function summarizeStudioSpecs(env?: Record<string, string | undefined>) {
  const tvCaps = resolveTvAdvancedCapabilities(env);
  return STUDIO_SPECS.map(spec => {
    const allActions = Object.keys(spec.actions);
    const enabledActions = spec.id === 'tv'
      ? allActions.filter(id => !isTvAdvancedActionId(id) || tvCaps.flags[id])
      : allActions;
    const disabledActions = spec.id === 'tv'
      ? allActions.filter(id => isTvAdvancedActionId(id) && !tvCaps.flags[id])
      : [];
    return {
      id: spec.id,
      title: spec.title,
      summary: spec.summary,
      scenarios: spec.scenarios.map(s => s.id),
      fileConcurrency: spec.filePolicy.concurrency,
      requiredLockFields: [...spec.filePolicy.requiredLockFields],
      versioning: spec.versioning.supported,
      verifiers: Object.keys(spec.verifiers),
      actions: enabledActions,
      ...(spec.projectWriteActions ? { projectWriteActions: [...spec.projectWriteActions] } : {}),
      ...(disabledActions.length ? { disabledActions, featureFlag: TV_ADVANCED_ACTIONS_ENV } : {}),
      workflow: spec.workflow,
      runtime: spec.runtime,
      shellGui: spec.shellGui,
    };
  });
}

export function describeStudio(studioId: string, env?: Record<string, string | undefined>) {
  const spec = getStudioSpec(studioId);
  if (!spec) return undefined;
  const tvCaps = spec.id === 'tv' ? resolveTvAdvancedCapabilities(env) : undefined;
  return {
    id: spec.id,
    title: spec.title,
    summary: spec.summary,
    scenarios: spec.scenarios,
    createConfigSchema: spec.createConfigSchema,
    ...(spec.projectWriteActions ? { projectWriteActions: [...spec.projectWriteActions] } : {}),
    filePolicy: spec.filePolicy,
    versioning: spec.versioning,
    verifiers: Object.values(spec.verifiers).map(v => ({
      id: v.id,
      summary: v.summary,
      readOnly: v.readOnly,
      schemaMode: v.schemaMode,
      inputSchema: v.inputSchema,
    })),
    actions: Object.values(spec.actions).map(a => {
      const enabled = tvCaps && isTvAdvancedActionId(a.id) ? tvCaps.flags[a.id] : true;
      return {
        id: a.id,
        summary: a.summary,
        readOnly: a.readOnly,
        schemaMode: a.schemaMode,
        asyncJob: Boolean(a.asyncJob),
        approvalPolicy: a.approvalPolicy ?? 'none',
        ...(a.featureFlag ? { featureFlag: a.featureFlag, enabled } : {}),
        inputSchema: a.inputSchema,
      };
    }),
    ...(tvCaps ? { advancedCapabilities: tvCaps } : {}),
    workflow: spec.workflow,
    runtime: spec.runtime,
    shellGui: spec.shellGui,
  };
}
