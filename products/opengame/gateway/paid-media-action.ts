import { getKernelTool } from '../shared/opendesign-kernel-tools.ts';
import { normalizeToolInput, phase1Tools } from '../shared/phase1-tools.ts';
import { legacyToolName, publicToolName } from '../shared/public-names.mjs';
import { parseDryRunFlag } from '../shared/tool-input-error.ts';
import type { PaidGenerationPolicy } from '../shared/super-agent.ts';

type PaidMediaAction = 'generation' | 'capability' | 'scenario' | 'transcript' | 'batch' | 'trigger';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function automationAction(kind: unknown, input: Record<string, unknown>): PaidMediaAction | undefined {
  const command = typeof input.command === 'string' ? input.command.trim() : undefined;
  if (kind === 'scenario' && command === 'generate') return 'scenario';
  if (kind === 'transcript' && command === 'submit') return 'transcript';
  // Execution can resolve dynamic templates or launch a child agent. Treat the
  // entire execution as potentially paid, even if some individual steps are free.
  if (kind === 'batch' && (command === 'start' || command === 'retry_failed'
    || (command === 'create' && Boolean(input.autoStart)))) return 'batch';
  if (kind === 'trigger' && (command === 'fire'
    || (command === 'create' && input.enabled !== false)
    || (command === 'update' && input.enabled !== false
      && (input.enabled !== undefined || input.target !== undefined || input.intervalSeconds !== undefined)))) return 'trigger';
}

/** Classify the normalized command, not just the name of its enclosing MCP tool. */
export function paidMediaAction(tool: string, rawArgs: Record<string, unknown>): PaidMediaAction | undefined {
  const name = publicToolName(tool);
  // Product-named tools are matched by their stable legacy names, which `shared/public-names.mjs`
  // maps from the public names. After `publicToolName`, the legacy name identifies exactly one
  // public name, except that both public assets tools share `motion_assets`.
  const legacy = legacyToolName(name);
  const definition = getKernelTool(name) ?? phase1Tools.find(entry => entry.name === name);
  const args = normalizeToolInput(definition?.inputSchema, rawArgs);
  if (name === 'opendesign_capability_run'
    || (legacy === 'motion_capability_run' && (args.action === undefined || args.action === 'run'))) {
    return parseDryRunFlag(args.dryRun) ? undefined : 'capability';
  }
  if (legacy === 'motion_media_use' && args.action === 'generate') return 'generation';
  if (legacy === 'motion_assets') {
    if (args.action === 'generate') return 'generation';
    if (typeof args.action === 'string') return automationAction(args.action, record(args[args.action]));
  }
  if (name === 'opendesign_automation') {
    return automationAction(args.kind, { ...record(args.params), command: args.command });
  }
  if (name === 'opendesign_studio_action' && args.studio === 'motion' && args.action === 'captions') {
    return automationAction('transcript', record(args.params));
  }
}

/** An explicit launch authorizes this execution, not future unattended runs. */
export function allowsAutomationPaidGeneration(policy: PaidGenerationPolicy, runApproved: boolean): boolean {
  return policy !== 'forbid' && (policy === 'auto' || runApproved);
}
