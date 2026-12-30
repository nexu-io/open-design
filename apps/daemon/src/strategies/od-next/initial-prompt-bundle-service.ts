import path from 'node:path';

import {
  CONTEXT_BUDGET_MAX_SERIALIZED_BYTES,
  OD_NEXT_BUNDLE_ECHO_GUARD_V2,
  computeEffectiveContextBudgetTokens,
  detectOdNextDevicePlatformFromText,
  enforceOdNextHistoryContextBudget,
  executionProfileFromStreamFormat,
  measurePromptForContextBudget,
  renderChatTurnHostProtocolInstructions,
  resolveContextWindowTokens,
  splitDaemonTranscriptForOdNext,
  type OdNextPromptBundleHeadV2,
  type OdNextPromptBundleRecipeIdentityV2,
  type OdNextStrategyRequestRecipeV2,
} from '@open-design/contracts';

import {
  detectDeckIntentSignal,
  detectMediaIntentSignal,
  detectPlatformIntentSignal,
  extractUserAuthoredSignalText,
  renderConnectedExternalMcpDirective,
} from '../../prompts/system.js';
import {
  buildBrowserUseRunState,
  isBrowserUseRequested,
  renderBrowserUseUnavailablePrompt,
} from '../../browser/index.js';
import {
  getProject,
  latchConversationIntentSignals,
  normalizeConversationSessionMode,
} from '../../db.js';
import { readMcpConfig, type McpServerConfig } from '../../mcp-config.js';
import { isTokenExpired, readAllTokens } from '../../mcp-tokens.js';
import { resolveProjectDir } from '../../projects.js';
import { getSnapshot } from '../../plugins/snapshots.js';
import { resolveOdNextStrategyRequestRecipeV2 } from '../../plugins/strategy-recipe.js';
import { resolveExternalMcpServersForRun } from '../../run-tool-bundle.js';
import {
  composeChatAgentTextPayload,
  resolveOdNextRequestUserPrompt,
  resolveResearchCommandContract,
} from '../../runtimes/chat-prompt-inputs.js';
import { renderRunContextPrompt } from '../../runtimes/chat-run-context.js';
import type { RunWorkspaceScope } from '../../runtimes/project-amr-trace-env.js';
import type { RuntimeAgentDef } from '../../runtimes/types.js';
import {
  renderFrozenSkillRosterContext,
  resolveFrozenSkillBundleBodies,
  type FrozenSkillPackageV1,
} from './frozen-skill-package.js';
import {
  loadOdNextTaskInputSnapshot,
  type OdNextTaskInputSnapshotDescriptor,
} from './task-input-snapshot.js';

type SqliteDb = Parameters<typeof getProject>[0];
type IntentSignals = ReturnType<typeof latchConversationIntentSignals>;

// Keep this header grammar aligned with parseFormAnswers in @open-design/contracts.
const FORM_ANSWERS_HEADER_RE =
  /^\s*\[form answers(?:\s*[\u2014\-:]\s*([^\]\r\n]+))?\]\s*(?:\r?\n|$)/i;

type ResearchInput = {
  enabled?: boolean;
  query?: string;
  maxSources?: number;
} | null;

export interface OdNextContextBudgetSummary {
  compacted: boolean;
  action: 'compacted' | 'rejected_prompt_too_large';
  estimatedTokensBefore: number;
  estimatedTokensAfter: number;
  budgetTokens: number;
  windowTokens: number;
  windowSource: 'model_metadata' | 'default';
  foldedTurnCount: number;
  truncatedToolBlockCount: number;
}

export interface OdNextInitialPromptMeta {
  agentId: string;
  model?: unknown;
  byokProvider?: unknown;
  doneKey?: unknown;
  message?: unknown;
  currentPrompt?: unknown;
  priorTranscript?: unknown;
  systemPrompt?: unknown;
  projectId?: unknown;
  conversationId?: unknown;
  skillId?: unknown;
  skillIds?: unknown;
  designSystemId?: unknown;
  sessionMode?: unknown;
  locale?: unknown;
  research?: ResearchInput;
  context?: unknown;
  titleGeneration?: unknown;
  byokMediaDefaults?: unknown;
  mediaExecution?: unknown;
  appliedPluginSnapshotId?: unknown;
  workspaceScope?: RunWorkspaceScope | null;
  toolBundle?: unknown;
  strategyRolloutDecision?: {
    syntheticCanary?: boolean;
    effectiveMode?: 'off' | 'observe' | 'active';
  } | null;
}

interface DaemonSystemPromptResult {
  prompt: string;
  /**
   * Structured cache-stable head of the canonical Bundle
   * (`open_design_core_system_prompt`, `session_skills`, `active_stages`). Null
   * when the run has no verified OD Next recipe, which the Bundle path treats
   * as fatal rather than falling back to an untyped Markdown payload.
   */
  odNextBundleHead?: OdNextPromptBundleHeadV2 | null;
  odNextRecipeIdentity?: OdNextPromptBundleRecipeIdentityV2 | null;
  odNextRuntimeFacts?: string | null;
  odNextStableContextPrompt?: string | null;
}

interface OdNextInitialPromptBundleServiceDeps {
  db: SqliteDb;
  projectsDir: string;
  runtimeDataDir: string;
  daemonUrl: string;
  sandboxEnabled: boolean;
  getAgentDef: (agentId: string) => RuntimeAgentDef | null | undefined;
  createAgentRuntimeToolPrompt: (
    daemonUrl: string,
    toolTokenGrant: { token: string } | null,
  ) => string;
  composeDaemonSystemPrompt: (
    input: Record<string, unknown>,
  ) => Promise<DaemonSystemPromptResult>;
  resolveContextBudgetInputs?: (input: {
    agentId: string;
    model: unknown;
    byokProvider?: unknown;
    conversationId: string | null;
    workspaceScope?: RunWorkspaceScope | null;
  }) => Promise<{
    model: string | null;
    metadataContextWindowTokens: number | null;
    overrideBudgetTokens: number | null;
  }>;
}

export interface PrepareOdNextInitialPromptBundleInput {
  meta: OdNextInitialPromptMeta;
  frozenSkillPackage: FrozenSkillPackageV1;
  taskInputSnapshot: OdNextTaskInputSnapshotDescriptor;
}

export interface PreparedOdNextInitialPromptBundle {
  text: string;
  contextBudget?: OdNextContextBudgetSummary | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function runScopedMcpServers(toolBundle: unknown): McpServerConfig[] {
  const servers = record(toolBundle)?.mcpServers;
  return Array.isArray(servers) ? servers as McpServerConfig[] : [];
}

/** Resolve the installed strategy recipe using its existing execution profile. */
export async function resolveOdNextPromptRecipeForRun(input: {
  db: SqliteDb;
  bundledPluginsDir: string;
  appliedPluginSnapshotId: unknown;
  streamFormat: string;
  atomPromptsEnabled: boolean;
}): Promise<OdNextStrategyRequestRecipeV2 | null> {
  const snapshotId = stringValue(input.appliedPluginSnapshotId);
  if (!snapshotId) return null;
  const snapshot = getSnapshot(input.db, snapshotId);
  if (!snapshot?.strategy) return null;

  const resolvedRecipe = await resolveOdNextStrategyRequestRecipeV2({
    bundledPluginsDir: input.bundledPluginsDir,
    snapshot,
    executionProfile: executionProfileFromStreamFormat(input.streamFormat),
    atomPromptsEnabled: input.atomPromptsEnabled,
    loadAtomBodies: async (atomIds) => {
      const { loadBundledAtomBodiesStrict } = await import('../../plugins/atom-bodies.js');
      return loadBundledAtomBodiesStrict(input.db, atomIds);
    },
  });
  if (!resolvedRecipe) return null;

  return resolvedRecipe;
}

/**
 * Own the immutable request-stage Prompt Bundle assembly. The daemon
 * composition root supplies process/runtime dependencies; project, MCP,
 * frozen-input, and prompt ordering decisions stay together here.
 */
export function createOdNextInitialPromptBundleService(
  deps: OdNextInitialPromptBundleServiceDeps,
): (input: PrepareOdNextInitialPromptBundleInput) => Promise<PreparedOdNextInitialPromptBundle> {
  return async ({ meta, frozenSkillPackage, taskInputSnapshot }) => {
    const {
      agentId,
      message,
      currentPrompt,
      priorTranscript,
      systemPrompt,
      projectId: rawProjectId,
      conversationId: rawConversationId,
      skillId,
      skillIds,
      designSystemId,
      sessionMode,
      locale,
      research,
      context,
      titleGeneration,
      byokMediaDefaults,
    } = meta;
    const def = deps.getAgentDef(agentId);
    if (!def) throw new Error(`unknown agent: ${agentId}`);

    const projectId = stringValue(rawProjectId);
    const conversationId = stringValue(rawConversationId);
    const project = projectId ? getProject(deps.db, projectId) : null;
    const projectRoot = projectId
      ? resolveProjectDir(deps.projectsDir, projectId, project?.metadata)
      : null;
    const appliedPluginSnapshotId = stringValue(meta.appliedPluginSnapshotId);
    const runSessionMode = normalizeConversationSessionMode(sessionMode);
    const userPrompt = resolveOdNextRequestUserPrompt({
      message,
      currentPrompt,
      hasCurrentPrompt: Object.prototype.hasOwnProperty.call(meta, 'currentPrompt'),
    });
    const browserUse = buildBrowserUseRunState({
      requested: isBrowserUseRequested(message, currentPrompt, systemPrompt),
      agentId: def.id,
    });
    const freshIntentSignals: IntentSignals = {
      deck: detectDeckIntentSignal(
        extractUserAuthoredSignalText(stringValue(message)),
        extractUserAuthoredSignalText(stringValue(currentPrompt)),
      ),
      media: detectMediaIntentSignal(
        extractUserAuthoredSignalText(stringValue(message)),
        extractUserAuthoredSignalText(stringValue(currentPrompt)),
      ),
      platform: detectPlatformIntentSignal(
        extractUserAuthoredSignalText(stringValue(message)),
        extractUserAuthoredSignalText(stringValue(currentPrompt)),
      ),
      devicePlatform: detectOdNextDevicePlatformFromText(
        extractUserAuthoredSignalText(stringValue(message)),
        extractUserAuthoredSignalText(stringValue(currentPrompt)),
      ),
    };
    const intentSignals = conversationId
      ? latchConversationIntentSignals(deps.db, conversationId, freshIntentSignals)
      : freshIntentSignals;
    const {
      odNextBundleHead,
      odNextRecipeIdentity,
      odNextRuntimeFacts,
      odNextStableContextPrompt,
    } = await deps.composeDaemonSystemPrompt({
      agentId,
      projectId,
      skillId,
      skillIds,
      designSystemId,
      streamFormat: def.streamFormat ?? 'plain',
      locale,
      sessionMode: runSessionMode,
      mediaExecution: meta.mediaExecution,
      byokMediaDefaults,
      appliedPluginSnapshotId: appliedPluginSnapshotId ?? null,
      freeformDeckSignal: intentSignals.deck,
      mediaHintSignal: intentSignals.media,
      platformHintSignal: intentSignals.platform,
      devicePlatformSignal: intentSignals.devicePlatform,
      workspaceScope: meta.workspaceScope,
      frozenSkillPackage,
    });
    const loadedTaskInputs = loadOdNextTaskInputSnapshot(
      taskInputSnapshot,
      path.join(deps.runtimeDataDir, 'od-next-task-inputs'),
    );
    const runContextPrompt = renderRunContextPrompt(context, project?.metadata);
    const runtimeToolPrompt = deps.createAgentRuntimeToolPrompt(
      deps.daemonUrl,
      projectRoot && projectId ? { token: 'available' } : null,
    );
    const researchCommandContract = resolveResearchCommandContract(research, userPrompt);
    const formAnswerMatch = FORM_ANSWERS_HEADER_RE.exec(
      typeof currentPrompt === 'string' ? currentPrompt : '',
    );
    const formId = formAnswerMatch
      ? ((formAnswerMatch[1] || 'form').trim().replace(/[^\w.-]/g, '') || 'form').toLowerCase()
      : null;
    const formOverride = formId
      ? formId === 'discovery' || formId === 'task-type'
        ? `The <user_first_prompt> contains submitted answers for the ${formId} form. Apply them to the active OD Next plan. Do not re-emit that answered form or repeat fields it already answered.`
        : `The <user_first_prompt> contains submitted answers for the ${formId} form. Treat them as the active user turn and do not replay the answered form.`
      : '';
    const titleGenerationRecord = record(titleGeneration);
    const titleGenerationDirective = titleGenerationRecord?.enabled === true
      ? [
          'Internal title task:',
          'Before answering the user request, emit exactly one short title marker:',
          '<od-title>Title Here</od-title>',
          'Rules: 2-6 words, preserve the user request language, no quotes, no markdown, no punctuation unless necessary.',
          'Do not mention this title task to the user. Continue with the normal answer after the title marker.',
        ].join('\n')
      : '';
    let persistedMcpServers: McpServerConfig[] = [];
    if (!deps.sandboxEnabled) {
      try {
        persistedMcpServers = (await readMcpConfig(deps.runtimeDataDir)).servers;
      } catch (error) {
        console.warn('[mcp-config] prompt freeze read failed:', error);
      }
    }
    const {
      enabledServers: enabledPromptMcp,
      persistedTokenServerIds: promptTokenServerIds,
    } = resolveExternalMcpServersForRun({
      persistedServers: persistedMcpServers,
      runScopedServers: runScopedMcpServers(meta.toolBundle),
      sandboxMode: deps.sandboxEnabled,
    });
    const connectedPromptServerIds = new Set<string>();
    if (promptTokenServerIds.size > 0) {
      try {
        const storedTokens = await readAllTokens(deps.runtimeDataDir);
        for (const [serverId, token] of Object.entries(storedTokens)) {
          if (
            promptTokenServerIds.has(serverId)
            && typeof token.accessToken === 'string'
            && token.accessToken.length > 0
            && !isTokenExpired(token)
          ) {
            connectedPromptServerIds.add(serverId);
          }
        }
      } catch (error) {
        console.warn('[mcp-tokens] prompt freeze read failed:', error);
      }
    }
    const connectedExternalMcp = enabledPromptMcp
      .filter((server) => connectedPromptServerIds.has(server.id))
      .map((server) => ({ id: server.id, label: server.label }));
    // The Bundle is a tree, so the recipe head, the frozen Skill roster, the
    // Skill bodies, and the attachment identities are four separate slots
    // instead of one '---'-joined blob.
    if (!odNextBundleHead || !odNextRecipeIdentity) {
      throw new TypeError(
        'OD Next request Bundle requires a verified strategy recipe; refusing to compose an untyped payload.',
      );
    }
    const clientSystemPrompt = [
      renderChatTurnHostProtocolInstructions(
        stringValue(meta.doneKey) ?? '',
        'od_next_request',
        // Same run locale the Bundle's own system prompt was composed with
        // (OPEND-2765): the follow-up suggestions are user-visible prose and
        // must not fall back to English on a localized run.
        stringValue(locale),
      ).text,
      typeof systemPrompt === 'string' ? systemPrompt : '',
    ].filter(Boolean).join('\n\n---\n\n');
    const connectedExternalMcpReference = renderConnectedExternalMcpDirective(connectedExternalMcp);
    const browserUnavailableGuard = renderBrowserUseUnavailablePrompt(browserUse);
    const frozenSkillRosterContext = renderFrozenSkillRosterContext(frozenSkillPackage);
    const userSelectedSkills = resolveFrozenSkillBundleBodies(frozenSkillPackage);
    const composeBundle = (requestText: string, historyText: string) =>
      composeChatAgentTextPayload({
        formOverride,
        daemonSystemPrompt: '',
        runtimeToolPrompt,
        researchCommandContract,
        runContextPrompt,
        connectedExternalMcpReference,
        browserUnavailableGuard,
        titleGenerationDirective,
        clientSystemPrompt,
        cwdReference: '',
        linkedDirectoryReferences: '',
        echoGuard: OD_NEXT_BUNDLE_ECHO_GUARD_V2,
        requestOrStageText: requestText,
        projectAttachmentReferences: '',
        commentAttachmentReferences: '',
        imageReferences: '',
        odNextRequestBundle: {
          head: odNextBundleHead,
          recipeIdentity: odNextRecipeIdentity,
          runtimeFacts: odNextRuntimeFacts ?? '',
          taskType: loadedTaskInputs.taskType,
          attachments: loadedTaskInputs.attachmentFactsText,
          taskConfiguration: loadedTaskInputs.taskConfigText,
          stableContext: odNextStableContextPrompt ?? '',
          priorTranscript: historyText,
          frozenSkillPackage: frozenSkillRosterContext,
          requestInputFacts: loadedTaskInputs.workspaceInputFactsText,
          userSelectedSkills,
        },
        strategyInputStage: 'request',
      });

    const rawPriorTranscript = typeof priorTranscript === 'string' ? priorTranscript : '';
    const rawResult = composeBundle(userPrompt, rawPriorTranscript);

    const fallbackSafeModel =
      typeof meta.model === 'string' && meta.model.trim() && meta.model.trim() !== 'default'
        ? meta.model.trim()
        : null;
    const resolvedBudgetInputs = deps.resolveContextBudgetInputs
      ? await deps.resolveContextBudgetInputs({
          agentId: def.id,
          model: meta.model,
          byokProvider: meta.byokProvider,
          conversationId: conversationId ?? null,
          workspaceScope: meta.workspaceScope ?? null,
        })
      : {
          model: fallbackSafeModel,
          metadataContextWindowTokens: null,
          overrideBudgetTokens: null,
        };
    const safeModel = resolvedBudgetInputs.model;
    const metadataContextWindowTokens = resolvedBudgetInputs.metadataContextWindowTokens;
    const overrideBudgetTokens = resolvedBudgetInputs.overrideBudgetTokens;
    const windowResolution = resolveContextWindowTokens({
      model: safeModel,
      agentId: def.id,
      metadataContextWindowTokens,
    });
    const effectiveBudgetTokens = computeEffectiveContextBudgetTokens(
      windowResolution.windowTokens,
      overrideBudgetTokens,
    );
    const rawMetrics = measurePromptForContextBudget(rawResult.composedPrompt);
    const rawTokens = rawMetrics.tokens;
    const rawBytes = rawMetrics.bytes;

    if (rawTokens <= effectiveBudgetTokens && rawBytes <= CONTEXT_BUDGET_MAX_SERIALIZED_BYTES) {
      return { text: rawResult.composedPrompt };
    }

    // Over budget: compact priorTranscript (or historical turns inside a
    // rendered multi-turn `message` when `currentPrompt` was omitted) BEFORE
    // freezing `preparedPrompt.text` and its SHA-256 digest.
    const hasExplicitCurrentPrompt = typeof currentPrompt === 'string';
    let effectiveUserPrompt = userPrompt;
    let effectivePriorTranscript = rawPriorTranscript;
    if (!effectivePriorTranscript.trim() && !hasExplicitCurrentPrompt && typeof message === 'string') {
      const split = splitDaemonTranscriptForOdNext(message);
      if (split) {
        effectivePriorTranscript = split.priorTranscript;
        effectiveUserPrompt = split.currentUserPrompt;
      }
    }

    if (!effectivePriorTranscript.trim()) {
      return { text: rawResult.composedPrompt };
    }

    const fixedOnlyResult = composeBundle(effectiveUserPrompt, '');
    const budgetResult = enforceOdNextHistoryContextBudget({
      fixedBundleText: fixedOnlyResult.composedPrompt,
      priorTranscript: effectivePriorTranscript,
      model: safeModel,
      agentId: def.id,
      metadataContextWindowTokens,
      overrideBudgetTokens,
    });

    if (!budgetResult.ok) {
      return {
        text: rawResult.composedPrompt,
        contextBudget: {
          compacted: false,
          action: 'rejected_prompt_too_large',
          estimatedTokensBefore: rawTokens,
          estimatedTokensAfter: budgetResult.estimatedTokensAfter,
          budgetTokens: budgetResult.budgetTokens,
          windowTokens: budgetResult.windowTokens,
          windowSource: budgetResult.windowSource,
          foldedTurnCount: 0,
          truncatedToolBlockCount: 0,
        },
      };
    }

    if (!budgetResult.compacted) {
      return { text: rawResult.composedPrompt };
    }

    const compactedResult = composeBundle(effectiveUserPrompt, budgetResult.priorTranscript);
    const compactedTokens = measurePromptForContextBudget(compactedResult.composedPrompt).tokens;
    return {
      text: compactedResult.composedPrompt,
      contextBudget: {
        compacted: true,
        action: 'compacted',
        estimatedTokensBefore: rawTokens,
        estimatedTokensAfter: compactedTokens,
        budgetTokens: budgetResult.budgetTokens,
        windowTokens: budgetResult.windowTokens,
        windowSource: budgetResult.windowSource,
        foldedTurnCount: budgetResult.foldedTurnCount,
        truncatedToolBlockCount: budgetResult.truncatedToolBlockCount,
      },
    };
  };
}
