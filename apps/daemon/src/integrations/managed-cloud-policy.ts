// Administrator opt-out for OpenDesign-managed cloud integrations (#9729).
//
// A self-hosted operator sets `OD_DISABLE_MANAGED_CLOUD` on the daemon
// process. The value is a comma- or space-separated list of capability keys,
// or `all`. The daemon reads it on every check, so there is one source of
// truth and nothing in app-config (which a web user can edit) can re-enable a
// capability the operator turned off.
//
// Capabilities are added one slice at a time. Only `agents` is enforced
// today: the managed AMR agent runtime and the managed media/stock calls that
// go through the same Vela CLI. Unknown keys are reported (see
// `readManagedCloudPolicy().unknown`) instead of being silently accepted, so
// an operator does not believe a capability is off before it is implemented.
//
// Scope: this only governs integrations OpenDesign itself manages. Locally
// installed agents, BYOK providers and media providers configured with the
// operator's own keys are not affected. Host-wide egress policy belongs at the
// network layer.

export const MANAGED_CLOUD_ENV = 'OD_DISABLE_MANAGED_CLOUD';

export const MANAGED_CLOUD_CAPABILITIES = ['agents'] as const;
export type ManagedCloudCapability = (typeof MANAGED_CLOUD_CAPABILITIES)[number];

export const MANAGED_CLOUD_DISABLED_CODE = 'MANAGED_CLOUD_DISABLED' as const;

/** Runtime agent ids that run on OpenDesign-managed infrastructure. */
export const MANAGED_CLOUD_AGENT_IDS: ReadonlySet<string> = new Set(['amr']);

/** Media provider ids whose requests go to OpenDesign-managed infrastructure. */
export const MANAGED_CLOUD_MEDIA_PROVIDER_IDS: ReadonlySet<string> = new Set(['vela']);

export interface ManagedCloudPolicy {
  /** Capabilities the operator disabled, in canonical order. */
  disabled: ManagedCloudCapability[];
  /** Keys present in the setting that this build does not recognise. */
  unknown: string[];
}

function isCapability(value: string): value is ManagedCloudCapability {
  return (MANAGED_CLOUD_CAPABILITIES as readonly string[]).includes(value);
}

export function readManagedCloudPolicy(
  env: NodeJS.ProcessEnv = process.env,
): ManagedCloudPolicy {
  const raw = env[MANAGED_CLOUD_ENV]?.trim() ?? '';
  if (!raw) return { disabled: [], unknown: [] };
  const disabled = new Set<ManagedCloudCapability>();
  const unknown: string[] = [];
  for (const token of raw.split(/[\s,]+/)) {
    const key = token.trim().toLowerCase();
    if (!key) continue;
    if (key === 'all') {
      for (const capability of MANAGED_CLOUD_CAPABILITIES) disabled.add(capability);
    } else if (isCapability(key)) {
      disabled.add(key);
    } else if (!unknown.includes(key)) {
      unknown.push(key);
    }
  }
  return {
    disabled: MANAGED_CLOUD_CAPABILITIES.filter((capability) => disabled.has(capability)),
    unknown,
  };
}

export function isManagedCloudCapabilityDisabled(
  capability: ManagedCloudCapability,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return readManagedCloudPolicy(env).disabled.includes(capability);
}

export function isManagedCloudAgentDisabled(
  agentId: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return typeof agentId === 'string'
    && MANAGED_CLOUD_AGENT_IDS.has(agentId)
    && isManagedCloudCapabilityDisabled('agents', env);
}

export function isManagedCloudMediaProviderDisabled(
  providerId: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return typeof providerId === 'string'
    && MANAGED_CLOUD_MEDIA_PROVIDER_IDS.has(providerId)
    && isManagedCloudCapabilityDisabled('agents', env);
}

export function managedCloudDisabledMessage(capability: ManagedCloudCapability): string {
  return `managed cloud capability \`${capability}\` is disabled on this instance by its administrator (${MANAGED_CLOUD_ENV}).`;
}

export class ManagedCloudDisabledError extends Error {
  readonly code = MANAGED_CLOUD_DISABLED_CODE;
  /** HTTP status for callers that map thrown errors to responses. */
  readonly status = 403;
  /** Only the operator can change the setting, so a retry cannot succeed. */
  readonly retryable = false;

  constructor(readonly capability: ManagedCloudCapability) {
    super(managedCloudDisabledMessage(capability));
    this.name = 'ManagedCloudDisabledError';
  }
}

/** Throw before any process or request is started for a disabled capability. */
export function assertManagedCloudCapabilityEnabled(
  capability: ManagedCloudCapability,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (isManagedCloudCapabilityDisabled(capability, env)) {
    throw new ManagedCloudDisabledError(capability);
  }
}
