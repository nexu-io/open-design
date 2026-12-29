import type {
  BillingSummary, BillingV1, HostInvokeResult, ModelCatalog, ModelInfo, ModelsV1, SessionAccount, SessionV1,
} from '@opendesignai/contracts';
import type { AccountStatus, ModelDescriptor, ModelModality, UserSettingsConfig } from '../../../../../packages/opentv-shared/types.ts';
import { modelDefaults, modelKey } from './models.ts';

type Result<T> = Promise<HostInvokeResult<T>>;
type Events<T> = {
  on?<E extends keyof T & string>(event: E, callback: (payload: T[E]) => void): () => void;
};
type Upgrade = BillingV1['methods']['openUpgrade'];

// Optional standalone metadata never appears in host query parameters.
type Account = SessionAccount & { local?: AccountStatus };
type Attribution = { hookId?: import('../../../../../packages/opentv-shared/tracking-config.ts').OpenTvHookId; entryId?: string; entryOccurredAt?: string };
type Catalog = Omit<ModelCatalog, 'models'> & { warnings?: import('../../../../../packages/opentv-shared/types.ts').ModelCatalogWarning[]; models: (ModelInfo & { descriptor?: ModelDescriptor })[] };

export interface Capabilities {
  session: Events<SessionV1['events']> & {
    getAccount(params?: SessionV1['methods']['getAccount']['params']): Result<Account>;
  };
  billing: Events<BillingV1['events']> & {
    getSummary(params?: BillingV1['methods']['getSummary']['params']): Result<BillingSummary>;
    openUpgrade(params: Upgrade['params']): Result<Upgrade['result']>;
  };
  models?: Events<ModelsV1['events']> & {
    listModels(params?: ModelsV1['methods']['listModels']['params'], manual?: true | string): Result<Catalog>;
  };
  // Product actions, not session@1 RPCs. A host may own either action and
  // deliver the new account asynchronously via accountChanged.
  auth?: {
    login?(attribution?: Attribution): Result<{ started: boolean; account?: Account }>;
    selectWorkspace?(workspaceId: string): Result<Account>;
    logout?(): Result<{ account?: Account }>;
  };
}

interface StandaloneApi {
  getAccountStatus(refresh?: boolean): Promise<AccountStatus>;
  startAccountLogin(attribution?: Attribution): Promise<AccountStatus>;
  selectAccountWorkspace?(workspaceId: string): Promise<AccountStatus>;
  logoutAccount(): Promise<AccountStatus>;
  listModelsWithWarnings?(opts: { modality?: ModelModality; refresh?: boolean; manual?: true | string }): Promise<{ models: ModelDescriptor[]; warnings: import('../../../../../packages/opentv-shared/types.ts').ModelCatalogWarning[] }>;
  listModels(opts: { modality?: ModelModality; refresh?: boolean }): Promise<ModelDescriptor[]>;
}

async function localResult<T>(run: () => T | Promise<T>): Result<T> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    return {
      ok: false,
      error: {
        code: error instanceof Error && error.name === 'AbortError' ? 'ABORTED' : 'EXEC_FAILED',
        message: error instanceof Error ? error.message : 'Local request failed',
      },
    };
  }
}

function toAccount(local: AccountStatus): Account {
  const state = local.signedIn ? 'signed-in' : local.error ? 'unavailable' : 'signed-out';
  const user = local.signedIn && local.userId
    ? { id: local.userId, name: local.displayName, email: local.email }
    : undefined;
  return { state, user, local };
}

function localSummary(local: AccountStatus): BillingSummary {
  if (!local.signedIn && local.error) return { available: false };
  return { available: true, plan: (local.plan ?? local.billing?.planTier)?.toLowerCase(), balance: local.billing ? String(local.billing.balanceUsd) : null };
}

function isModality(kind: string): kind is ModelModality {
  return kind === 'text' || kind === 'image' || kind === 'video' || kind === 'audio';
}

export function createStandaloneCapabilities(
  api: StandaloneApi,
  showPricing: (hookId?: string) => void,
  getDefaults: () => UserSettingsConfig['defaultModels'],
): Capabilities {
  return {
    session: {
      getAccount: (params) => localResult(async () => toAccount(await api.getAccountStatus(params?.refresh))),
    },
    auth: {
      login: (attribution) => localResult(async () => ({ started: true, account: toAccount(await api.startAccountLogin(attribution)) })),
      selectWorkspace: api.selectAccountWorkspace
        ? (id) => localResult(async () => toAccount(await api.selectAccountWorkspace!(id)))
        : undefined,
      logout: () => localResult(async () => ({ account: toAccount(await api.logoutAccount()) })),
    },
    billing: {
      getSummary: (params) => localResult(async () => localSummary(await api.getAccountStatus(params?.refresh))),
      openUpgrade: (params) => localResult(() => {
        showPricing(params?.hookId);
        return { opened: true };
      }),
    },
    models: {
      listModels: ({ kind, refresh } = {}, manual) => localResult<Catalog>(async () => {
        if (kind !== undefined && !isModality(kind)) return { status: 'empty', models: [], defaults: {} };
        const opts = { modality: kind, refresh };
        const { models: list, warnings } = api.listModelsWithWarnings
          ? await api.listModelsWithWarnings({ ...opts, manual }) : { models: await api.listModels(opts), warnings: [] };
        return {
          status: list.length ? 'ready' : 'empty',
          gateway: 'custom', warnings,
          defaults: modelDefaults(list, getDefaults()),
          models: list.map((descriptor) => ({
            id: modelKey(descriptor),
            provider: descriptor.providerId,
            modelId: descriptor.id,
            label: descriptor.displayName,
            kind: descriptor.modality,
            enabled: true,
            descriptor,
          })),
        };
      }),
    },
  };
}

export function catalogModels(catalog: Catalog): ModelDescriptor[] {
  const models: ModelDescriptor[] = [];
  for (const item of catalog.models) {
    if (!item.enabled || !isModality(item.kind)) continue;
    models.push(item.descriptor ?? {
      id: item.modelId,
      providerId: item.provider,
      providerKind: catalog.gateway === 'opendesign' ? 'opendesign-account' : 'openai-compatible',
      name: item.label,
      displayName: item.label,
      modality: item.kind,
      categories: [],
      costTier: 'standard',
      isDefault: catalog.defaults[item.kind] === item.id,
    });
  }
  return models;
}

export function accountStatus(account: Account): AccountStatus {
  return account.local ?? {
    signedIn: account.state === 'signed-in',
    userId: account.user?.id,
    displayName: account.user?.name,
    workspaceId: account.workspace?.id,
    workspaceName: account.workspace?.name,
    workspaceRole: account.workspace?.role,
    email: account.user?.email,
    mode: 'opendesign',
    connectorInstalled: false,
    checkedAt: new Date().toISOString(),
  };
}

export async function accountSnapshot(capabilities: Capabilities, refresh?: boolean) {
  const result = await capabilities.session.getAccount({ refresh });
  if (!result.ok) return result;
  return { ok: true, data: await snapshotFor(capabilities, result.data, refresh) } as const;
}

export async function snapshotFor(capabilities: Capabilities, account: Account, refresh?: boolean) {
  // Reuse the vela response instead of probing account status twice.
  const summary = account.local
    ? { ok: true as const, data: localSummary(account.local) }
    : await capabilities.billing.getSummary({ refresh });
  return { accountStatus: accountStatus(account), billing: summary.ok ? summary.data : { available: false } };
}
