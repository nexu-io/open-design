import { isDesignScenario } from './design-project.ts';
import {
  resourceAttachmentKey,
  type SuperAgentArtifact,
  type SuperAgentContextTag,
  type SuperAgentDesignModuleId,
  type SuperAgentEngine,
  type SuperAgentInteractionTrack,
  type SuperAgentResourceAttachment,
} from './super-agent.ts';
import type { WorkflowChannelPack } from './workflow-channel.ts';

export type CapabilityDomainId =
  | 'motion'
  | 'design'
  | 'game'
  | 'media'
  | 'brand-kit'
  | 'skills'
  | 'workflows'
  | 'assets-captions';

export type CapabilityDomain = {
  id: CapabilityDomainId;
  title: string;
  description: string;
  tools: readonly string[];
  resourceKinds: readonly SuperAgentResourceAttachment['kind'][];
  directEntry: 'motion' | 'design' | 'game' | 'image' | 'video' | 'audio' | 'brand-kit' | 'skills' | 'scenarios' | 'assets';
};

export const CAPABILITY_DOMAINS: readonly CapabilityDomain[] = [
  {
    id: 'motion',
    title: 'Motion Studio',
    description: 'Author editable HyperFrames HTML/GSAP compositions, versions, templates, and verified MP4 renders.',
    tools: [
      'opendesign_catalog',
      'opendesign_project_read',
      'opendesign_project_write',
      'opendesign_file_read',
      'opendesign_file_write',
      'opendesign_studio_action',
      'opendesign_job_write',
      'opendesign_present',
    ],
    resourceKinds: ['motion-template', 'motion-project'],
    directEntry: 'motion',
  },
  {
    id: 'design',
    title: 'Design Studio',
    description: 'Create responsive prototypes, mobile apps, slide decks, documents, live artifacts, and WebGL scenes.',
    tools: [
      'opendesign_catalog',
      'opendesign_project_read',
      'opendesign_project_write',
      'opendesign_file_read',
      'opendesign_file_write',
      'opendesign_verify',
      'opendesign_studio_action',
      'opendesign_present',
    ],
    resourceKinds: ['design-template', 'design-skill', 'design-project'],
    directEntry: 'design',
  },
  {
    id: 'game',
    title: 'Game Studio',
    description: 'Build, validate, simulate, playtest, capture covers, and publish single-player HTML games; search community posts for ideas.',
    tools: [
      'opendesign_catalog',
      'opendesign_project_read',
      'opendesign_project_write',
      'opendesign_file_read',
      'opendesign_file_write',
      'opendesign_verify',
      'opendesign_studio_action',
      'opendesign_publish',
      'opendesign_present',
    ],
    resourceKinds: ['game-project'],
    directEntry: 'game',
  },
  {
    id: 'media',
    title: 'Media Models & Generation',
    description: 'Discover configured providers and models to generate or edit images, videos, music, SFX, and speech.',
    tools: [
      'opendesign_discover',
      'opendesign_capability_run',
      'opendesign_job_read',
      'opendesign_job_write',
      'opendesign_asset_read',
      'opendesign_asset_write',
      'opendesign_present',
    ],
    resourceKinds: ['model', 'asset'],
    directEntry: 'image',
  },
  {
    id: 'brand-kit',
    title: 'Brand Kits',
    description: 'Extract and reuse brand styles, palettes, typography, logos, and visual rules across every workflow.',
    tools: [
      'opendesign_catalog',
      'opendesign_asset_read',
      'opendesign_asset_write',
    ],
    resourceKinds: ['brand-kit'],
    directEntry: 'brand-kit',
  },
  {
    id: 'skills',
    title: 'Creative & Technique Skills',
    description: 'Apply curated production, motion technique, and design Skills inside projects or external Agents.',
    tools: [
      'opendesign_catalog',
    ],
    resourceKinds: ['skill', 'design-skill'],
    directEntry: 'skills',
  },
  {
    id: 'workflows',
    title: 'Multi-Step Workflows',
    description: 'Orchestrate end-to-end campaign and role workflows with shared Asset Pools and step-bound iterations.',
    tools: [
      'opendesign_catalog',
      'opendesign_capability_run',
      'opendesign_job_read',
      'opendesign_asset_read',
      'opendesign_asset_write',
    ],
    resourceKinds: ['workflow'],
    directEntry: 'scenarios',
  },
  {
    id: 'assets-captions',
    title: 'Workspace Assets & Captions',
    description: 'Manage reusable media versions, references, speech transcription, and synced project captions.',
    tools: [
      'opendesign_asset_read',
      'opendesign_asset_write',
      'opendesign_file_write',
      'opendesign_studio_action',
    ],
    resourceKinds: ['asset'],
    directEntry: 'assets',
  },
] as const;

export type CapabilityResourceRef =
  | {
      kind: 'motion-template';
      id: string;
      title: string;
      subtitle?: string;
      previewUrl?: string;
      workflow?: 'template' | 'recreate';
      tags?: string[];
    }
  | {
      kind: 'social-template';
      id: string;
      title: string;
      subtitle?: string;
      previewUrl?: string;
      uploadLabel?: string;
      submitHint?: string;
      tags?: string[];
    }
  | {
      kind: 'design-template';
      id: string;
      title: string;
      subtitle?: string;
      scenario?: string;
      previewUrl?: string;
      tags?: string[];
    }
  | {
      kind: 'skill';
      id: string;
      title: string;
      subtitle?: string;
      tags?: string[];
      studio?: 'game' | 'motion' | 'design';
    }
  | {
      kind: 'design-skill';
      id: string;
      title: string;
      subtitle?: string;
      scenario?: string;
    }
  | {
      kind: 'brand-kit';
      id: string;
      title: string;
      subtitle?: string;
      websiteUrl?: string;
      swatches?: string[];
      catalog?: boolean;
    }
  | {
      kind: 'asset';
      id: string;
      title: string;
      subtitle?: string;
      modality: 'image' | 'video' | 'audio' | '3d';
      versionId: string;
      previewUrl?: string;
      model?: string;
      prompt?: string;
    }
  | {
      kind: 'model';
      id: string;
      title: string;
      provider: string;
      modelId: string;
      modality: 'image' | 'video' | 'audio';
      description?: string;
      mode?: string;
    }
  | {
      kind: 'workflow';
      id: string;
      title: string;
      subtitle?: string;
      category?: string;
      runId?: string;
      stepId?: string;
      workflowChannel?: WorkflowChannelPack;
      attachments?: SuperAgentResourceAttachment[];
    }
  | {
      kind: 'game-project';
      id: string;
      title: string;
      subtitle?: string;
      genre?: string;
      playUrl?: string;
      coverUrl?: string;
    }
  | {
      kind: 'scene-prompt';
      id: string;
      title: string;
      modality: 'image' | 'video' | 'audio';
      sceneId: string;
      modelId?: string;
      attachments?: SuperAgentResourceAttachment[];
    };

export type SuperAgentMotionHandoffOptions = {
  aspect?: '16:9' | '9:16' | '1:1' | '4:5';
  duration?: '5s' | '10s' | '15s' | '20s' | '30s';
};

export type SuperAgentHandoffPayload = {
  prompt: string;
  /** Optional Skill/workflow execution context passed to the Agent behind the scenes without cluttering the user's visible message. */
  hiddenInstructions?: string;
  attachments?: SuperAgentResourceAttachment[];
  /** Concise mode/skill and parameter tags displayed above the user message bubble. */
  contextTags?: SuperAgentContextTag[];
  initialArtifact?: Partial<SuperAgentArtifact>;
  mode?: 'game' | 'design' | 'website' | 'motion' | 'tv' | 'deck' | 'image' | 'media' | 'audio';
  /** Originating studio surface for monetization gate copy and attribution when `mode` delegates to another runtime domain (e.g. Marketing Studio launching `design-full-chain`). */
  sourceStudio?: 'ads' | 'game' | 'motion' | 'design';
  designModule?: SuperAgentDesignModuleId;
  motionOptions?: SuperAgentMotionHandoffOptions;
  /** Optional per-handoff permission mode override (e.g. TV Studio home handoff). */
  permissionMode?: 'on-request' | 'auto';
  /** Optional per-handoff cloud Agent LLM model override chosen in a Studio home composer (OPEND-8768). */
  modelId?: string;
  title?: string;
  autoSend?: boolean;
  /** Keep any user-typed text already in the composer when seeding this handoff draft. */
  preserveExistingText?: boolean;
  /** Caller-owned idempotency key for deduplicating new-chat sends and manual retries. */
  requestId?: string;
  /** Submit a new game brief through the Game Studio composer, reusing this key after sign-in. */
  gameBriefRequestId?: string;
  newChat?: boolean;
  /** Auto-send only while this existing conversation is open. */
  existingChatId?: string;
  /** Route to `existingChatId` when another view is showing, instead of dropping the handoff. */
  openExistingChat?: boolean;
  /** Optional session/turn dual-track binding for this handoff (templates/resources/quick-starts lock to 'direct'). */
  interactionTrack?: SuperAgentInteractionTrack;
  supportsChoiceCard?: boolean;
  /** Optional explicit runtime/engine/model choice made in a studio launcher before entering Super Agent. */
  agentSelection?: {
    runtimeId?: string;
    engine: SuperAgentEngine;
    model: string;
    reasoning: string;
  };
};

export function capabilityRefToAttachment(ref: CapabilityResourceRef): SuperAgentResourceAttachment | null {
  switch (ref.kind) {
    case 'motion-template':
      return {
        id: ref.id,
        kind: 'motion-template',
        title: ref.title,
        ...(ref.subtitle ? { subtitle: ref.subtitle } : {}),
        ...(ref.previewUrl ? { previewUrl: ref.previewUrl } : {}),
        ...(ref.tags ? { tags: ref.tags } : {}),
      };
    case 'social-template':
      return {
        id: ref.id,
        kind: 'social-template',
        title: ref.title,
        ...(ref.subtitle ? { subtitle: ref.subtitle } : {}),
        ...(ref.previewUrl ? { previewUrl: ref.previewUrl } : {}),
        ...(ref.uploadLabel ? { uploadLabel: ref.uploadLabel } : {}),
        ...(ref.submitHint ? { submitHint: ref.submitHint } : {}),
        ...(ref.tags ? { tags: ref.tags } : {}),
      };
    case 'design-template':
      return {
        id: ref.id,
        kind: 'design-template',
        title: ref.title,
        ...(ref.subtitle ? { subtitle: ref.subtitle } : {}),
        ...(ref.scenario ? { scenario: ref.scenario } : {}),
        ...(ref.previewUrl ? { previewUrl: ref.previewUrl } : {}),
        ...(ref.tags ? { tags: ref.tags } : {}),
      };
    case 'skill':
      return {
        id: ref.id,
        kind: 'skill',
        title: ref.title,
        ...(ref.subtitle ? { subtitle: ref.subtitle } : {}),
        ...(ref.tags ? { tags: ref.tags } : {}),
      };
    case 'design-skill':
      return {
        id: ref.id,
        kind: 'design-skill',
        title: ref.title,
        ...(ref.subtitle ? { subtitle: ref.subtitle } : {}),
        ...(ref.scenario ? { scenario: ref.scenario } : {}),
      };
    case 'brand-kit': {
      const normalizedId = ref.catalog && !ref.id.startsWith('catalog:') ? `catalog:${ref.id}` : ref.id;
      return {
        id: normalizedId,
        kind: 'brand-kit',
        title: ref.title,
        ...(ref.subtitle || ref.websiteUrl ? { subtitle: ref.subtitle || ref.websiteUrl } : {}),
        ...(ref.swatches?.length ? { swatches: ref.swatches.slice(0, 5) } : {}),
      };
    }
    case 'asset':
      return {
        id: ref.id,
        kind: 'asset',
        title: ref.title,
        subtitle: ref.subtitle || ref.model || ref.modality,
        modality: ref.modality,
        versionId: ref.versionId,
        ...(ref.previewUrl ? { previewUrl: ref.previewUrl } : {}),
      };
    case 'model':
      return {
        id: ref.id,
        kind: 'model',
        title: ref.title,
        subtitle: `${ref.provider} · ${ref.modelId}`,
        modality: ref.modality,
      };
    case 'workflow':
      return {
        id: ref.id,
        kind: 'workflow',
        ...(ref.runId ? { runId: ref.runId } : {}),
        ...(ref.workflowChannel ? { workflowChannel: ref.workflowChannel } : {}),
        title: ref.title,
        subtitle: ref.subtitle || ref.category || 'Workflow',
      };
    case 'game-project':
      return {
        id: ref.id,
        kind: 'game-project',
        title: ref.title,
        subtitle: ref.subtitle || ref.genre || 'Game Studio',
        ...(ref.coverUrl ? { previewUrl: ref.coverUrl } : {}),
      };
    case 'scene-prompt':
      return null;
  }
}

type DesignSkillDeliverable = 'design' | 'brand-visual' | 'text-plan' | 'adaptive' | 'media' | 'image' | 'game';

const DESIGN_SKILL_DELIVERABLES: Readonly<Record<string, DesignSkillDeliverable>> = {
  // Analysis, script, and storyboard skills (text/spec first; no unsolicited generation)
  'video-image-reverse-prompt': 'text-plan',
  'short-drama-hook-script-doctor': 'text-plan',
  'script-to-cinema-storyboard': 'text-plan',
  'novel-to-short-drama': 'text-plan',
  'high-conversion-ad-copy': 'text-plan',
  'podcast-video-repurpose': 'text-plan',
  'painting-scene-flythrough': 'text-plan',
  'lifestyle-handheld-vlog': 'text-plan',
  'ai-documentary-storyteller': 'text-plan',
  // Multimodal realism polish (adapts to image, video, or prompt input in general Agent mode)
  'remove-ai-slop-realism': 'adaptive',
  // Brand identity, vector infographics & visual collateral (Design Studio poster/SVG boards, not interactive web pages)
  'brand-packaging-system': 'brand-visual',
  'brand-mascot-ip-designer': 'brand-visual',
  'social-og-share-cards': 'brand-visual',
  'visual-infographic-designer': 'brand-visual',
  brandkit: 'brand-visual',
  // Video & audio production skills stored in the bundled design skill catalog
  'viral-video-remix': 'media',
  'product-ad-ugc-video': 'media',
  'cinema-camera-action-director': 'media',
  'first-last-frame-vfx-transition': 'media',
  'video-dubbing-lipsync': 'media',
  'brand-tvc-commercial-film': 'media',
  'product-unboxing-reveal': 'media',
  'miniature-product-world': 'media',
  'ai-music-video-mv': 'media',
  'ai-digital-human-presenter': 'media',
  'hero-entrance-spotlight': 'media',
  'handdrawn-live-doodle-video': 'media',
  // Image-first & visual lookbook skills stored in the bundled design skill catalog
  'ecommerce-listing-kit': 'image',
  'character-turnaround-sheet': 'image',
  'viral-thumbnail-cover-maker': 'image',
  'viral-3d-blindbox-portrait': 'image',
  'image-hd-upscale-restore': 'image',
  'multi-angle-relight': 'image',
  'film-lookbook-style-bible': 'image',
  'virtual-try-on-outfit': 'image',
  'giant-product-surreal-ad': 'image',
  'ecommerce-hero-resize-adapt': 'image',
  'ai-anime-comic-drama': 'image',
  'pet-portrait-studio': 'image',
  // Game skills stored in the bundled design skill catalog
  'playable-game-builder': 'game',
  'game-pv-assets-pack': 'game',
  'game-level-and-feel-polish': 'game',
  'interactive-visual-novel': 'game',
};

function designSkillDeliverable(ref: { id: string; scenario?: string }): DesignSkillDeliverable {
  if (Object.hasOwn(DESIGN_SKILL_DELIVERABLES, ref.id)) return DESIGN_SKILL_DELIVERABLES[ref.id]!;
  if (ref.scenario === 'poster') return 'brand-visual';
  return 'design';
}

export function buildResourceMcpPrompt(
  ref: CapabilityResourceRef,
  options: { prompt?: string; locale?: string } = {},
): string {
  const customPrompt = options.prompt?.trim();
  const localeLine = options.locale && options.locale !== 'en'
    ? `Reply and author visible copy in ${options.locale}.`
    : '';

  switch (ref.kind) {
    case 'motion-template': {
      const actionLine = ref.workflow === 'template'
        ? `1. Inspect template "${ref.id}" with opendesign_catalog(kind="templates", action="get", studio="motion", id="${ref.id}") and create an editable project with opendesign_project_write(action="create", studio="motion", params={projectType:"template", templateId:"${ref.id}"}).`
        : `1. Inspect template "${ref.id}" with opendesign_catalog(kind="templates", action="get", studio="motion", id="${ref.id}") and follow its workflowGuide (use opendesign_project_write + opendesign_file_write with studio="motion").`;
      return [
        `Use OpenDesign MCP tools to create a Motion Studio project based on template "${ref.title}" (${ref.id}).`,
        actionLine,
        '2. Edit the HyperFrames HTML/CSS/GSAP composition with opendesign_file_write(action="write", studio="motion", ...) and verify with opendesign_present(target="artifact", studio="motion", ...).',
        customPrompt ? `Brief: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    }
    case 'social-template':
      return [
        `Use OpenDesign MCP tools to create a vertical social video based on template "${ref.title}" (${ref.id}).`,
        `1. Read the template recipe with opendesign_catalog(kind="templates", action="get", studio="motion", category="social-viral", id="${ref.id}").`,
        '2. Follow its instructions, guardrails, and photo-routing rules verbatim using opendesign_discover and opendesign_capability_run, then present the output via opendesign_present.',
        customPrompt ? `Brief: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    case 'design-template':
      return [
        `Use OpenDesign MCP tools to create a Design Studio project from template "${ref.title}" (${ref.id}).`,
        `1. Inspect scenario/template with opendesign_catalog(kind="templates", action="get", studio="design", id="${ref.id}").`,
        `2. Create with opendesign_project_write(action="create", studio="design", params={scenario:"${ref.scenario || 'prototype'}", templateId:"${ref.id}"}) and author complete HTML/CSS/JS via opendesign_file_write(action="write", studio="design", ...).`,
        '3. Present the updated design with opendesign_present(target="artifact", studio="design", ...).',
        customPrompt ? `Brief: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    case 'skill': {
      const skillStudio = skillCatalogStudio(ref);
      const createLine = skillStudio === 'design'
        ? `2. Create a design project with opendesign_project_write(action="create", studio="design", params={scenario:"prototype"}) and apply the skill via opendesign_file_write(action="write", studio="design", ...).`
        : skillStudio === 'game'
          ? '2. Build or update the game with opendesign_project_write(action="create", studio="game", ...) and opendesign_file_write(action="write", studio="game", ...).'
          : '2. Create a native project with opendesign_project_write(action="create", studio="motion", params={projectType:"natural_language"}) and build it via opendesign_file_write(action="write", studio="motion", ...).';
      return [
        `Use OpenDesign MCP tools to apply Creative Skill "${ref.title}" (${ref.id}).`,
        `1. Call opendesign_catalog(kind="skills", action="get", studio="${skillStudio}", id="${ref.id}") and read its instructions carefully.`,
        createLine,
        customPrompt ? `Brief: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    }
    case 'design-skill': {
      const deliverable = designSkillDeliverable(ref);
      const executeLine = deliverable === 'text-plan'
        ? '2. Follow the skill rubric to deliver the structured breakdown, prompt specification, storyboard, or script rewrite directly; only run media generation if the user explicitly asks for it.'
        : deliverable === 'adaptive'
          ? '2. Follow the skill workflow adapted to the user’s image, video, or prompt input without creating an unrelated web page; confirm before any paid media generation.'
          : deliverable === 'game'
          ? '2. Follow the skill blueprint to create or update the deliverable in Game Studio (`opendesign_project_write` / `opendesign_file_write` with `studio="game"`) or generate game media via `opendesign_capability_run`, then present the result with `opendesign_present`.'
          : deliverable === 'media'
            ? '2. Follow the skill workflow using `opendesign_discover` and `opendesign_capability_run` (or Motion/TV Studio where appropriate) to produce the video/audio deliverable and present it with `opendesign_present`.'
            : deliverable === 'image'
              ? '2. Follow the skill workflow using `opendesign_discover` and `opendesign_capability_run(modality="image", ...)` (plus Design Studio layout if composite cards are requested) and present the visual suite with `opendesign_present`.'
              : deliverable === 'brand-visual'
                ? `2. Create a visual/brand design project with opendesign_project_write(action="create", studio="design", params={scenario:"${ref.scenario || 'poster'}"}) and apply the brand, packaging, or poster direction via opendesign_file_write(action="write", studio="design", ...).`
                : `2. Create a design project with opendesign_project_write(action="create", studio="design", params={scenario:"${ref.scenario || 'prototype'}"}) and apply the skill via opendesign_file_write(action="write", studio="design", ...).`;
      return [
        `Use OpenDesign MCP tools to apply Skill "${ref.title}" (${ref.id}).`,
        `1. Read the skill with opendesign_catalog(kind="skills", action="get", studio="design", id="${ref.id}").`,
        executeLine,
        customPrompt ? `Brief: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    }
    case 'brand-kit': {
      const kitId = ref.catalog && !ref.id.startsWith('catalog:') ? `catalog:${ref.id}` : ref.id;
      return [
        `Use OpenDesign MCP tools to style a project using Brand Kit "${ref.title}" (${kitId}).`,
        kitId.startsWith('catalog:')
          ? `1. Read design system tokens with opendesign_catalog(kind="design_systems", action="get", studio="design", id="${kitId.slice('catalog:'.length)}").`
          : `1. Read Brand Kit tokens and rules with opendesign_asset_read(action="brand_kit_get", kitId="${kitId}").`,
        '2. Apply the palette, typography, and layout rules consistently across the project.',
        customPrompt ? `Brief: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    }
    case 'asset':
      return [
        `Use OpenDesign MCP tools to reuse or iterate on Workspace Asset "${ref.title}" (assetId="${ref.id}", versionId="${ref.versionId}").`,
        `1. Inspect asset metadata/contents with opendesign_asset_read(action="get", assetId="${ref.id}", versionId="${ref.versionId}").`,
        ref.modality === 'image'
          ? `2. Either adopt into a composition (opendesign_file_write(action="import_asset", ...)) or generate a new version referencing it via opendesign_capability_run(modality="image", references=[{assetId:"${ref.id}", versionId:"${ref.versionId}"}]).`
          : `2. Adopt this ${ref.modality} asset into a project via opendesign_file_write(action="import_asset", assetId="${ref.id}", versionId="${ref.versionId}") or attach it to a video/audio generation.`,
        customPrompt ? `Brief: ${customPrompt}` : ref.prompt ? `Original prompt: ${ref.prompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    case 'model':
      return [
        `Use OpenDesign MCP tools to run media model "${ref.title}" (gateway key: "${ref.id}", modality: "${ref.modality}").`,
        `1. Inspect provider availability and schema via opendesign_discover(target="providers", modality="${ref.modality}") and opendesign_discover(target="models", modality="${ref.modality}", query="${ref.modelId}").`,
        `2. Queue generation with opendesign_capability_run(modality="${ref.modality}", model="${ref.id}", prompt=..., requestId=...), await completion with opendesign_job_read(action="wait_all", jobIds=[...]), then inspect with opendesign_asset_read(action="get", ...).`,
        customPrompt ? `Prompt: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    case 'workflow':
      return [
        `Use OpenDesign MCP tools to run Workflow "${ref.title}" (${ref.id}${ref.runId ? `, runId="${ref.runId}"` : ''}${ref.stepId ? `, stepId="${ref.stepId}"` : ''}).`,
        '1. Discover available media capabilities and models via opendesign_discover(target="capabilities", action="list") and read any required workflow guide via opendesign_catalog(kind="workflows", action="get", ...).',
        '2. Generate missing media assets with opendesign_capability_run, await completion with opendesign_job_read(action="wait_all", jobIds=[...]), and reuse completed outputs via opendesign_asset_read.',
        customPrompt ? `Brief: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    case 'game-project':
      return [
        `Use OpenDesign MCP tools to inspect or extend Game Studio project "${ref.title}" (${ref.id}).`,
        `1. Read opendesign://workflow/game/start, inspect files with opendesign_project_read(action="get", studio="game", projectId="${ref.id}"), and read code via opendesign_file_read(studio="game", projectId="${ref.id}", path=...).`,
        `2. Optionally generate sprites, backgrounds, or sound via opendesign_capability_run and reference them with /motion-api/assets/<assetId>/versions/<versionId>/media.`,
        `3. Write updates via opendesign_file_write(action="write", studio="game", projectId="${ref.id}", files=[...]), validate via opendesign_verify(studio="game", projectId="${ref.id}", verifier="validate"), and present the playable game via opendesign_present(target="artifact", studio="game", projectId="${ref.id}").`,
        customPrompt ? `Brief: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
    case 'scene-prompt':
      return [
        `Use OpenDesign MCP tools for ${ref.modality} scene "${ref.title}" (${ref.sceneId}).`,
        `1. Check available models with opendesign_discover(target="models", modality="${ref.modality}").`,
        `2. Generate an asset with opendesign_capability_run(modality="${ref.modality}"${ref.modelId ? `, model="${ref.modelId}"` : ''}, prompt=...), await status with opendesign_job_read, and inspect with opendesign_asset_read.`,
        customPrompt ? `Prompt: ${customPrompt}` : null,
        localeLine || null,
      ].filter(Boolean).join('\n');
  }
}

function defaultDesignModuleForRef(ref: CapabilityResourceRef): SuperAgentDesignModuleId | undefined {
  switch (ref.kind) {
    case 'design-template':
      return isDesignScenario(ref.scenario) ? ref.scenario : 'prototype';
    case 'design-skill': {
      const deliverable = designSkillDeliverable(ref);
      if (deliverable === 'design') return isDesignScenario(ref.scenario) ? ref.scenario : 'prototype';
      if (deliverable === 'brand-visual') return isDesignScenario(ref.scenario) ? ref.scenario : 'poster';
      return undefined;
    }
    case 'brand-kit':
      return 'prototype';
    default:
      return undefined;
  }
}

function inferSkillMode(ref: Extract<CapabilityResourceRef, { kind: 'skill' }>): SuperAgentHandoffPayload['mode'] {
  if (ref.studio) return ref.studio;
  const id = ref.id.trim().toLowerCase();
  if (/^(?:openmotion-game|opengame-)/.test(id) || /(?:^|[-_])game(?:$|[-_])/.test(id)) return 'game';
  if (id === 'motionmaxxing' || /^openmotion-motion/.test(id)) return 'motion';
  const tags = (ref.tags ?? []).map(tag => tag.trim().toLowerCase());
  if (tags.some(tag => tag === 'game' || tag === 'game studio')) return 'game';
  if (tags.some(tag => tag === 'motion techniques' || tag === 'motion' || tag === 'motion studio')) return 'motion';
  return undefined;
}

function skillCatalogStudio(ref: Extract<CapabilityResourceRef, { kind: 'skill' }>): 'game' | 'motion' | 'design' {
  if (ref.studio) return ref.studio;
  const inferred = inferSkillMode(ref);
  return inferred === 'game' || inferred === 'design' ? inferred : 'motion';
}

function inferWorkflowMode(ref: Extract<CapabilityResourceRef, { kind: 'workflow' }>): SuperAgentHandoffPayload['mode'] {
  const id = ref.id.trim().toLowerCase();
  if (id.startsWith('motion-')) return 'motion';
  if (id.startsWith('design-')) return 'design';
  if (id.startsWith('game-')) return 'game';
  return undefined;
}

function defaultModeForRef(ref: CapabilityResourceRef): SuperAgentHandoffPayload['mode'] {
  switch (ref.kind) {
    case 'design-template':
    case 'brand-kit':
      return 'design';
    case 'design-skill': {
      const deliverable = designSkillDeliverable(ref);
      if (deliverable === 'text-plan' || deliverable === 'adaptive') return undefined;
      if (deliverable === 'brand-visual') return 'design';
      return deliverable;
    }
    case 'motion-template':
      return 'motion';
    case 'social-template':
      return undefined;
    case 'skill':
      return inferSkillMode(ref);
    case 'game-project':
      return 'game';
    case 'asset':
    case 'model':
    case 'scene-prompt':
      return ref.modality === '3d' ? undefined : ref.modality === 'audio' ? 'audio' : ref.modality === 'video' ? 'media' : 'image';
    case 'workflow':
      return inferWorkflowMode(ref);
  }
}

function buildCompactResourceDirective(ref: CapabilityResourceRef): string {
  switch (ref.kind) {
    case 'motion-template':
      return `Use Motion Studio template "${ref.title}" (id="${ref.id}"). Read workflow "${ref.workflow || 'template'}" if needed, build an editable Motion project inspired by this template, and present it with opendesign_present(target="artifact", studio="motion", ...).`;
    case 'social-template':
      return `Use social-viral video template "${ref.title}" (id="${ref.id}"). Call opendesign_catalog(kind="templates", action="get", studio="motion", category="social-viral", id="${ref.id}") first and follow its authoritative recipe and guardrails verbatim.`;
    case 'design-template':
      return `Use Design Studio template "${ref.title}" (id="${ref.id}", scenario="${ref.scenario || 'prototype'}"). Create the design project from it with opendesign_project_write(action="create", studio="design", requestId=<a new ID>, title, scenario="${ref.scenario || 'prototype'}", templateId="${ref.id}"), edit the project's files, and present the finished design project.`;
    case 'skill': {
      const skillStudio = skillCatalogStudio(ref);
      return `Apply OpenDesign library Skill "${ref.title}" (id="${ref.id}") via opendesign_catalog(kind="skills", action="get", studio="${skillStudio}", id="${ref.id}") and present the completed deliverable in the Artifact Viewer.`;
    }
    case 'design-skill': {
      const deliverable = designSkillDeliverable(ref);
      if (deliverable === 'text-plan') {
        return `Apply Skill "${ref.title}" (id="${ref.id}"): read it via opendesign_catalog(kind="skills", action="get", studio="design", id="${ref.id}") first, then deliver the structured analysis, script, storyboard, or reusable prompts directly without unsolicited paid generation or creating an unrelated web page.`;
      }
      if (deliverable === 'adaptive') {
        return `Apply Skill "${ref.title}" (id="${ref.id}"): read it via opendesign_catalog(kind="skills", action="get", studio="design", id="${ref.id}") first, then adapt to the user's image, video, or prompt input without forcing a single modality or creating an unrelated web page; confirm before any paid generation.`;
      }
      if (deliverable === 'game') {
        return `Apply Skill "${ref.title}" (id="${ref.id}"): read it via opendesign_catalog(kind="skills", action="get", studio="design", id="${ref.id}") first, then build the playable game or game art/PV deliverables in Game Studio or media tools and present the result in the Artifact Viewer.`;
      }
      if (deliverable === 'media') {
        return `Apply Skill "${ref.title}" (id="${ref.id}"): read it via opendesign_catalog(kind="skills", action="get", studio="design", id="${ref.id}") first, then follow its video/audio production workflow using opendesign_discover and opendesign_capability_run (confirming before paid generation and without creating an unrelated web page) and present the finished deliverable in the Artifact Viewer.`;
      }
      if (deliverable === 'image') {
        return `Apply Skill "${ref.title}" (id="${ref.id}"): read it via opendesign_catalog(kind="skills", action="get", studio="design", id="${ref.id}") first, then follow its visual board or image generation workflow via opendesign_discover and opendesign_capability_run (confirming before paid generation) and present the resulting visuals in the Artifact Viewer.`;
      }
      if (deliverable === 'brand-visual') {
        const scenario = ref.scenario || 'poster';
        return `Apply Brand & Visual Skill "${ref.title}" (id="${ref.id}", scenario="${scenario}"): read it via opendesign_catalog(kind="skills", action="get", studio="design", id="${ref.id}") first, then craft the brand identity, packaging, or poster visual board in Design Studio (scenario="${scenario}") and present the finished deliverable.`;
      }
      return `Apply Design Studio Skill "${ref.title}" (id="${ref.id}"${ref.scenario ? `, scenario="${ref.scenario}"` : ''}): read it via opendesign_catalog(kind="skills", action="get", studio="design", id="${ref.id}") first, then create the design project with opendesign_project_write(action="create", studio="design", requestId=<a new ID>, title${ref.scenario ? `, scenario="${ref.scenario}"` : ''}), edit the project's files, and present the finished design project.`;
    }
    case 'brand-kit': {
      const kitId = ref.catalog && !ref.id.startsWith('catalog:') ? `catalog:${ref.id}` : ref.id;
      const toolHint = kitId.startsWith('catalog:')
        ? `opendesign_catalog(kind="design_systems", action="get", studio="design", id="${kitId.slice('catalog:'.length)}")`
        : `opendesign_asset_read(action="brand_kit_get", kitId="${kitId}")`;
      // A catalog Brand Kit is a design system: a design project created with it starts from its tokens.
      const designHint = kitId.startsWith('catalog:')
        ? ` For a design project, pass designSystemId="${kitId.slice('catalog:'.length)}" to opendesign_project_write(action="create", studio="design", ...).`
        : '';
      return `Apply Brand Kit "${ref.title}" (id="${kitId}") colors, typography, and motion style via ${toolHint} and present the deliverable in the Artifact Viewer.${designHint}`;
    }
    case 'asset':
      return `Use workspace ${ref.modality} asset "${ref.title}" (assetId="${ref.id}", versionId="${ref.versionId}") as reference and present the result in the Artifact Viewer.`;
    case 'model':
      return `Use configured ${ref.modality} model "${ref.title}" (model="${ref.id}") via opendesign_capability_run and present the generated asset in the Artifact Viewer.`;
    case 'workflow':
      return `Execute workflow "${ref.title}" (workflowId="${ref.id}"${ref.runId ? `, runId="${ref.runId}"` : ''}) step by step and present the deliverables in the Artifact Viewer.`;
    case 'game-project':
      return `Use the OpenDesign Game Studio workflow for game "${ref.title}" (id="${ref.id}"). Read opendesign://workflow/game/start and opendesign_project_read(action="get", studio="game", projectId="${ref.id}"), implement/update and validate via opendesign_verify, and finish with opendesign_present(target="artifact", studio="game", projectId="${ref.id}").`;
    case 'scene-prompt':
      return `Create a ${ref.modality} asset for scene "${ref.title}" (sceneId="${ref.sceneId}"${ref.modelId ? `, model="${ref.modelId}"` : ''}) via opendesign_capability_run and present the result in the Artifact Viewer.`;
  }
}

export function buildSuperAgentHandoff(
  ref: CapabilityResourceRef,
  options: {
    prompt?: string;
    hiddenInstructions?: string;
    attachments?: SuperAgentResourceAttachment[];
    contextTags?: SuperAgentContextTag[];
    motionOptions?: SuperAgentMotionHandoffOptions;
    locale?: string;
    autoSend?: boolean;
    preserveExistingText?: boolean;
    newChat?: boolean;
    initialArtifact?: Partial<SuperAgentArtifact>;
  } = {},
): SuperAgentHandoffPayload {
  const custom = options.prompt?.trim();
  const zh = Boolean(options.locale?.toLowerCase().startsWith('zh'));
  const baseAttachment = capabilityRefToAttachment(ref);
  const extraAttachments = ref.kind === 'workflow' || ref.kind === 'scene-prompt'
    ? (ref.attachments ?? [])
    : [];
  const attachments: SuperAgentResourceAttachment[] = [];
  const seenAttachmentKeys = new Set<string>();
  for (const item of [
    ...(baseAttachment ? [baseAttachment] : []),
    ...extraAttachments,
    ...(options.attachments ?? []),
  ]) {
    const key = resourceAttachmentKey(item);
    if (seenAttachmentKeys.has(key)) continue;
    seenAttachmentKeys.add(key);
    attachments.push(item);
  }

  let prompt = custom || '';
  if (!prompt) {
    switch (ref.kind) {
      case 'motion-template':
        prompt = zh
          ? `基于「${ref.title}」模板制作一个动效视频。`
          : `Create a motion video based on "${ref.title}".`;
        break;
      case 'social-template':
        // Social templates keep the user's optional creative note (or blank for default recipe).
        prompt = '';
        break;
      case 'design-template':
        prompt = zh
          ? `基于「${ref.title}」模板创建一个设计页面。`
          : `Create a ${ref.scenario || 'web'} design based on "${ref.title}".`;
        break;
      case 'skill':
        prompt = zh
          ? `使用「${ref.title}」技能帮我制作一个作品。`
          : `Use the "${ref.title}" skill to create a project.`;
        break;
      case 'design-skill': {
        const deliverable = designSkillDeliverable(ref);
        if (deliverable === 'text-plan') {
          prompt = zh
            ? `使用「${ref.title}」技能完成拆解、分镜规划或提示词优化。`
            : `Use the "${ref.title}" skill to analyze, plan, or refine the creative specification.`;
        } else if (deliverable === 'adaptive') {
          prompt = zh
            ? `使用「${ref.title}」技能去除 AI 感并优化自然光影与真实质感。`
            : `Use the "${ref.title}" skill to remove AI artifacts and improve natural realism.`;
        } else if (deliverable === 'brand-visual') {
          prompt = zh
            ? `使用「${ref.title}」技能完成品牌与视觉设计。`
            : `Use the "${ref.title}" skill to create brand identity and visual design assets.`;
        } else if (deliverable === 'game') {
          prompt = zh
            ? `使用「${ref.title}」技能打造游戏或游戏素材作品。`
            : `Use the "${ref.title}" skill to create a playable game or game assets.`;
        } else if (deliverable === 'media') {
          prompt = zh
            ? `使用「${ref.title}」技能制作或处理视频内容。`
            : `Use the "${ref.title}" skill to produce or localize a video.`;
        } else if (deliverable === 'image') {
          prompt = zh
            ? `使用「${ref.title}」技能生成一组视觉图片作品。`
            : `Use the "${ref.title}" skill to generate a visual image set.`;
        } else if (ref.scenario === 'deck') {
          prompt = zh
            ? `使用「${ref.title}」设计技能制作一套演示文稿。`
            : `Use the "${ref.title}" design skill to build a presentation deck.`;
        } else {
          prompt = zh
            ? `使用「${ref.title}」设计技能创建一个交互页面。`
            : `Use the "${ref.title}" design skill to build an interactive page.`;
        }
        break;
      }
      case 'brand-kit':
        prompt = zh
          ? `按照「${ref.title}」品牌风格来设计并制作作品。`
          : `Design using the "${ref.title}" Brand Kit style.`;
        break;
      case 'asset':
        prompt = zh
          ? `基于素材「${ref.title}」帮我继续创作。`
          : `Create with workspace asset "${ref.title}".`;
        break;
      case 'model':
        prompt = zh
          ? `使用「${ref.title}」模型生成素材。`
          : `Generate a ${ref.modality} asset using "${ref.title}".`;
        break;
      case 'workflow':
        prompt = zh
          ? `按「${ref.title}」工作流帮我完成创作。`
          : `Run the "${ref.title}" workflow.`;
        break;
      case 'game-project':
        prompt = zh
          ? `帮我制作并完善小游戏「${ref.title}」。`
          : `Build and polish the game "${ref.title}".`;
        break;
      case 'scene-prompt':
        prompt = zh
          ? `参考「${ref.title}」场景生成素材。`
          : `Create a ${ref.modality} asset for "${ref.title}".`;
        break;
    }
  }

  const hiddenParts = [
    options.hiddenInstructions?.trim() || buildCompactResourceDirective(ref),
    options.locale ? `Reply to the user in ${options.locale}.` : '',
  ].filter(Boolean);
  const hiddenInstructions = hiddenParts.join('\n');

  const designModule = defaultDesignModuleForRef(ref);
  const mode = defaultModeForRef(ref);

  return {
    prompt,
    ...(hiddenInstructions ? { hiddenInstructions } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(options.contextTags?.length ? { contextTags: options.contextTags } : {}),
    ...(options.initialArtifact ? { initialArtifact: options.initialArtifact } : {}),
    ...(mode ? { mode } : {}),
    ...(designModule ? { designModule } : {}),
    ...(options.motionOptions ? { motionOptions: options.motionOptions } : {}),
    title: ref.title,
    autoSend: options.autoSend,
    ...(options.preserveExistingText ? { preserveExistingText: true } : {}),
    ...(options.newChat !== undefined ? { newChat: options.newChat } : {}),
  };
}
