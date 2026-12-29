/**
 * Pilot Skills package resolution, serialization, capabilities reporting, and eval-mode parsing (OPEND-6926).
 *
 * Precedence:
 * 1. Per-chat `evalSkillsVersion` (only when `APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE=true`).
 * 2. Deployment Prism override `APP_PILOT_SKILLS_VERSION` (when set and !== `'bundled'`).
 * 3. Code-bundled atomic Skills package (`{ source: 'mcp', sha256 }`) registered at API startup.
 */
import type { SessionSkillPackageConfig } from '@powerformer-internal/pilot-sdk';
import { MCP_HTTP_PATH } from '../../../shared/mcp-http.ts';
import { getBundledPilotSkills } from '../../../shared/pilot-bundled-skills.ts';
import { runtimeEnv, type RuntimeEnv } from '../../../shared/runtime-env.ts';
import type { SuperAgentChat } from '../../../shared/super-agent.ts';
import { CloudTurnError } from './models.ts';

/** A pinned Prism Skills publication override (eval A/B or emergency hotfix). */
type PilotPrismSkills = SessionSkillPackageConfig;
/** OpenDesign's code-bundled Skills package served over authenticated `/mcp/skill-bundles/:sha256` (OPEND-6926). */
type PilotMcpBundledSkills = { readonly source: 'mcp'; readonly sha256: string; readonly name?: string };
/** OpenDesign's generalized System Prompt + Skills package bound to a cloud Pilot session. */
export type PilotSkills = PilotPrismSkills | PilotMcpBundledSkills;

function isMcpBundledPilotSkills(skills: PilotSkills): skills is PilotMcpBundledSkills {
  return 'source' in skills && skills.source === 'mcp';
}

/** Canonical string key recorded in `chat.remote.session.skillsVersion` to detect strategy changes. */
export function pilotSkillsKey(skills: PilotSkills | undefined): string | undefined {
  if (!skills) return undefined;
  return isMcpBundledPilotSkills(skills) ? `mcp:${skills.sha256}` : skills.version;
}

/** The Prism resource of OpenGame's Skills package, unless `APP_PILOT_SKILLS_RESOURCE_ID` names another. */
export const DEFAULT_PILOT_SKILLS_RESOURCE_ID = '01306d95-1eac-45cd-a2f4-35759cd20c0d';

/** Studios currently exposed to a cloud Pilot Agent turn (`src/mcp/pilot-game-kernel.ts` + `instructions.ts`). */
export const CLOUD_PILOT_ENABLED_STUDIOS = ['game', 'design', 'motion'] as const;

const VALID_PILOT_SKILLS_VERSION = /^[A-Za-z0-9._+-]{1,128}$/;

/** True only when the deployment explicitly enables candidate Skills version overrides for strategy evaluations. */
export function isEvalSkillOverrideAllowed(env: RuntimeEnv = runtimeEnv): boolean {
  return env.bool('pilotAllowEvalSkillOverride', false);
}

/** True only when the deployment explicitly enables headless ZIP archive import in cloud mode. */
export function isGameArchiveImportEnabled(env: RuntimeEnv = runtimeEnv): boolean {
  return env.bool('gameArchiveImportEnabled', false);
}

/** OpenGame's cloud MCP endpoint at the public origin; none without a valid public origin. */
export function pilotMcpUrl(env: RuntimeEnv = runtimeEnv): string | undefined {
  const origin = env.get('publicOrigin');
  if (!origin) return undefined;
  try {
    return `${new URL(origin).origin}${MCP_HTTP_PATH}`;
  } catch {
    // fail-open: invalid publicOrigin disables cloud MCP wiring
    return undefined;
  }
}

/**
 * The configured Skills package for new sessions:
 * 1. Explicit Prism override when `APP_PILOT_SKILLS_VERSION` is set to a version other than `'bundled'`.
 * 2. Code-bundled atomic package (`{ source: 'mcp', sha256 }`) when the API server has registered its active bundle
 *    and a valid `APP_PUBLIC_ORIGIN` MCP URL is available.
 * 3. `undefined` otherwise (preserving local/CLI and unit-test defaults).
 */
export function configuredPilotSkills(env: RuntimeEnv = runtimeEnv): PilotSkills | undefined {
  const version = env.get('pilotSkillsVersion');
  if (version && version !== 'bundled') {
    return { resourceId: env.get('pilotSkillsResourceId') ?? DEFAULT_PILOT_SKILLS_RESOURCE_ID, version };
  }
  const bundled = getBundledPilotSkills();
  if (bundled && pilotMcpUrl(env)) {
    return { source: 'mcp', sha256: bundled.sha256 };
  }
  return undefined;
}

/** Resolves the effective Skills package for a conversation, applying a per-chat candidate version only when allowed. */
export function effectivePilotSkills(
  base: PilotSkills | undefined,
  chat: Pick<SuperAgentChat, 'remote'>,
  env: RuntimeEnv = runtimeEnv,
): PilotSkills | undefined {
  const override = chat.remote?.evalSkillsVersion;
  if (override && VALID_PILOT_SKILLS_VERSION.test(override) && isEvalSkillOverrideAllowed(env)) {
    const baseResourceId = base && !isMcpBundledPilotSkills(base) ? base.resourceId : undefined;
    return {
      resourceId: baseResourceId ?? env.get('pilotSkillsResourceId') ?? DEFAULT_PILOT_SKILLS_RESOURCE_ID,
      version: override,
    };
  }
  return base;
}

/** Serializes a `PilotSkills` target into the Pilot `POST /v1/sessions` wire shape. */
export function serializeSessionSkillEntry(skills: PilotSkills): SessionSkillPackageConfig {
  if (isMcpBundledPilotSkills(skills)) {
    return { source: 'mcp', sha256: skills.sha256 } as unknown as SessionSkillPackageConfig;
  }
  return { resourceId: skills.resourceId, version: skills.version };
}

/** Formats default Skills capability fields for `/cloud-api/super-agent/capabilities`. */
export function describePilotDefaultSkills(env: RuntimeEnv = runtimeEnv): {
  defaultSkillsVersion: string | null;
  defaultSkillsSource: 'mcp' | 'prism' | null;
  defaultSkillsSha256: string | null;
} {
  const skills = configuredPilotSkills(env);
  if (!skills) {
    return { defaultSkillsVersion: null, defaultSkillsSource: null, defaultSkillsSha256: null };
  }
  if (isMcpBundledPilotSkills(skills)) {
    return { defaultSkillsVersion: null, defaultSkillsSource: 'mcp', defaultSkillsSha256: skills.sha256 };
  }
  return { defaultSkillsVersion: skills.version, defaultSkillsSource: 'prism', defaultSkillsSha256: null };
}

/** Validates gated per-chat `pilotSkillsVersion` and `evalMode` options on chat creation. */
export function parseCreateEvalOptions(
  input: { pilotSkillsVersion?: unknown; evalMode?: unknown },
  env: RuntimeEnv = runtimeEnv,
): { evalSkillsVersion?: string; evalMode?: boolean } {
  let evalSkillsVersion: string | undefined;
  let evalMode: boolean | undefined;
  if (input.pilotSkillsVersion !== undefined && input.pilotSkillsVersion !== null) {
    if (!isEvalSkillOverrideAllowed(env)) {
      throw new CloudTurnError(
        403,
        'EVAL_SKILL_OVERRIDE_DISABLED',
        'Candidate Pilot Skills overrides are disabled on this server.',
      );
    }
    const trimmed = typeof input.pilotSkillsVersion === 'string' ? input.pilotSkillsVersion.trim() : '';
    if (!trimmed || !VALID_PILOT_SKILLS_VERSION.test(trimmed)) {
      throw new CloudTurnError(400, 'INVALID_PILOT_SKILLS_VERSION', 'Invalid pilotSkillsVersion.');
    }
    evalSkillsVersion = trimmed;
  }
  if (input.evalMode !== undefined && input.evalMode !== null) {
    if (typeof input.evalMode !== 'boolean') {
      throw new CloudTurnError(400, 'INVALID_EVAL_MODE', 'Invalid evalMode.');
    }
    if (input.evalMode) {
      if (!isEvalSkillOverrideAllowed(env)) {
        throw new CloudTurnError(
          403,
          'EVAL_SKILL_OVERRIDE_DISABLED',
          'Evaluation mode is disabled on this server.',
        );
      }
      evalMode = true;
    }
  }
  return { evalSkillsVersion, evalMode };
}
