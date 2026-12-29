import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AccountStatus } from '../../../../packages/opentv-shared/types.ts';
import { sanitizeProviderErrorMessage } from '../../../../packages/opentv-shared/provider-errors.ts';
import { agentInvocation } from '../agents/invocation.ts';
import { runCommand } from '../child-processes.ts';
import {
  buildVelaEnv,
  desktopAccount,
  fetchOpenDesignJson,
  getAccountStatus,
  getOpenDesignBearer,
  OPENDESIGN_WORKSPACES_PATH,
  resolveAmrProfile,
  resolveVelaBinary,
  sharedOpenDesignCredentialsDir,
  type GetAccountStatusOptions,
} from '../providers/opendesign.ts';
import { preparePrivateDirectory, writePrivateConfig } from '../providers/private-config.ts';

export interface InteractiveShareWorkspace {
  workspaceId: string;
  workspaceName: string;
  workspaceType: 'personal' | 'team';
  workspaceMemberId: string;
  isDefault?: boolean;
  isSelected?: boolean;
}

export interface InteractiveShareAccountState {
  signedIn: boolean;
  email?: string;
  connectorInstalled: boolean;
}

export interface InteractiveShareAccountClient {
  getStatus(): Promise<InteractiveShareAccountState>;
  listWorkspaces(): Promise<InteractiveShareWorkspace[]>;
  runVela(
    args: string[],
    extraEnv?: Record<string, string>,
    options?: { timeoutMs?: number; maxBuffer?: number },
  ): Promise<string>;
}

export interface OpenDesignShareAccountOptions {
  explicitEnv?: NodeJS.ProcessEnv;
  getAccountStatus?: (refresh?: boolean) => Promise<AccountStatus>;
  getScopeOptions?: () => Promise<GetAccountStatusOptions>;
}

function nonEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function workspaceRows(payload: unknown): Record<string, unknown>[] {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { workspaces?: unknown[] }).workspaces)
      ? (payload as { workspaces: unknown[] }).workspaces
      : payload && typeof payload === 'object' && Array.isArray((payload as { items?: unknown[] }).items)
        ? (payload as { items: unknown[] }).items
        : [];
  return list.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)));
}

export function parseShareWorkspacesPayload(payload: unknown): InteractiveShareWorkspace[] {
  const seen = new Set<string>();
  const active: InteractiveShareWorkspace[] = [];
  for (const row of workspaceRows(payload)) {
    const workspaceId = nonEmpty(row.workspaceId) || nonEmpty(row.workspace_id) || nonEmpty(row.id);
    const workspaceMemberId = nonEmpty(row.workspaceMemberId) || nonEmpty(row.workspace_member_id);
    if (!workspaceId || !workspaceMemberId || seen.has(workspaceId)) continue;
    const lifecycle = (nonEmpty(row.lifecycleState) || nonEmpty(row.lifecycle_state)).toLowerCase();
    const memberStatus = (nonEmpty(row.memberStatus) || nonEmpty(row.member_status)).toLowerCase();
    if (lifecycle && ['deleted', 'archived', 'disabled', 'inactive', 'suspended', 'expired'].includes(lifecycle)) continue;
    if (memberStatus && ['removed', 'suspended', 'inactive', 'revoked', 'expired', 'disabled'].includes(memberStatus)) continue;
    const rawType = (nonEmpty(row.workspaceType) || nonEmpty(row.workspace_type) || nonEmpty(row.type)).toLowerCase();
    const workspaceType = rawType === 'team' ? 'team' : 'personal';
    const workspaceName = nonEmpty(row.workspaceName) || nonEmpty(row.workspace_name) || nonEmpty(row.name)
      || (workspaceType === 'team' ? workspaceId : 'Personal Workspace');
    const isDefault = row.isDefault === true || row.is_default === true;
    seen.add(workspaceId);
    active.push({
      workspaceId,
      workspaceName,
      workspaceType,
      workspaceMemberId,
      ...(isDefault ? { isDefault: true } : {}),
    });
  }
  return active;
}

async function matchingDiskAmrHome(
  profileName: string,
  token: string,
  baseEnv: NodeJS.ProcessEnv,
  allowSharedDir: boolean,
): Promise<string | null> {
  const home = baseEnv.HOME || baseEnv.USERPROFILE || os.homedir();
  const candidates = [
    baseEnv.AMR_HOME,
    profileName !== 'prod' ? path.join(home, '.opentv', profileName, 'vela') : undefined,
    path.join(home, '.amr'),
    allowSharedDir && profileName === 'prod' ? sharedOpenDesignCredentialsDir() : undefined,
  ].filter((entry): entry is string => Boolean(entry && entry.trim()));

  for (const dir of candidates) {
    try {
      const raw = await readFile(path.join(dir, 'config.json'), 'utf8');
      const parsed = JSON.parse(raw) as { profiles?: Record<string, { controlKey?: unknown }> };
      if (parsed?.profiles?.[profileName]?.controlKey === token) return dir;
    } catch {
      // fail-open: candidate AMR_HOME may not exist yet; try next candidate or private handoff.
    }
  }
  return null;
}

export function parseVelaStructuredError(stdout: string, stderr: string): { status?: number; message?: string } {
  for (const candidate of [stdout, stderr]) {
    const trimmed = candidate.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(trimmed) as { status?: unknown; error?: unknown };
      const status = typeof parsed.status === 'number' && Number.isInteger(parsed.status) && parsed.status >= 400 && parsed.status <= 599
        ? parsed.status
        : undefined;
      const message = typeof parsed.error === 'string' && parsed.error.trim() ? parsed.error.trim() : undefined;
      if (status !== undefined || message !== undefined) return { status, message };
    } catch {
      // fail-open: plain text CLI output falls back to sanitized raw text and 502 status.
    }
  }
  return {};
}

export function createOpenDesignShareAccount(options: OpenDesignShareAccountOptions = {}): InteractiveShareAccountClient {
  const readScope = async (): Promise<GetAccountStatusOptions | undefined> =>
    options.getScopeOptions ? options.getScopeOptions() : undefined;

  const requireBearer = async () => {
    const scope = await readScope();
    const bearer = await getOpenDesignBearer(scope);
    if (bearer) return bearer;
    const status = options.getAccountStatus
      ? await options.getAccountStatus(false)
      : await getAccountStatus(false, scope);
    if (status.signedIn && (status.workspaceConfirmationRequired || status.billingWorkspaceUnresolved)) {
      throw Object.assign(new Error('Please confirm your active OpenDesign workspace before sharing.'), {
        status: 409, code: 'WORKSPACE_CONFIRMATION_REQUIRED',
      });
    }
    throw Object.assign(new Error('Please sign in to your OpenDesign account before sharing.'), {
      status: 401, code: 'ACCOUNT_REQUIRED',
    });
  };

  return {
    async getStatus(): Promise<InteractiveShareAccountState> {
      const status = options.getAccountStatus
        ? await options.getAccountStatus(false)
        : await getAccountStatus(false, await readScope());
      return {
        signedIn: Boolean(status.signedIn),
        ...(status.email ? { email: status.email } : {}),
        connectorInstalled: Boolean(status.connectorInstalled),
      };
    },

    async listWorkspaces(): Promise<InteractiveShareWorkspace[]> {
      const bearer = await requireBearer();
      const response = await fetchOpenDesignJson(bearer.apiUrl + OPENDESIGN_WORKSPACES_PATH, bearer.token);
      if (!response.ok) {
        throw Object.assign(new Error('Could not load OpenDesign workspaces for cloud sharing.'), {
          status: response.status === 401 ? 401 : 503,
          code: response.status === 401 ? 'ACCOUNT_REQUIRED' : 'SHARE_UNAVAILABLE',
        });
      }
      const workspaces = parseShareWorkspacesPayload(response.data);
      if (!workspaces.length) {
        throw Object.assign(new Error('No active OpenDesign workspace with member identity found for sharing.'), {
          status: 403, code: 'WORKSPACE_UNAVAILABLE',
        });
      }
      const selectedId = nonEmpty(bearer.workspaceId);
      return selectedId
        ? workspaces.map(workspace => (
            workspace.workspaceId === selectedId ? { ...workspace, isSelected: true } : workspace
          ))
        : workspaces;
    },

    async runVela(args, extraEnv = {}, runOptions = {}): Promise<string> {
      const bin = await resolveVelaBinary();
      if (!bin) {
        throw Object.assign(new Error('OpenDesign sign-in connector (vela) is not installed.'), {
          status: 503, code: 'VELA_UNAVAILABLE',
        });
      }
      const bearer = await requireBearer();
      const { profileName, linkUrl } = resolveAmrProfile();
      const baseEnv = options.explicitEnv ?? buildVelaEnv();
      const existingHome = desktopAccount
        ? null
        : await matchingDiskAmrHome(profileName, bearer.token, baseEnv, !options.explicitEnv);
      let ephemeralHome: string | null = null;
      let usedDesktopHandoff = false;

      try {
        if (!existingHome) {
          if (desktopAccount) {
            ephemeralHome = await desktopAccount.handoff();
            usedDesktopHandoff = true;
          } else {
            ephemeralHome = await mkdtemp(path.join(os.tmpdir(), 'opentv-vela-share-'));
          }
          await preparePrivateDirectory(ephemeralHome);
          await writePrivateConfig(
            path.join(ephemeralHome, 'config.json'),
            JSON.stringify({
              profiles: {
                [profileName]: {
                  apiUrl: bearer.apiUrl,
                  linkUrl,
                  controlKey: bearer.token,
                },
              },
            }),
          );
        }

        const childEnv: NodeJS.ProcessEnv = {
          ...baseEnv,
          AMR_HOME: existingHome ?? ephemeralHome ?? undefined,
          OPEN_DESIGN_AMR_PROFILE: profileName,
          VELA_PROFILE: profileName,
          VELA_API_URL: bearer.apiUrl,
          VELA_LINK_URL: linkUrl,
          VELA_INVOCATION_SOURCE: 'open-design',
          ...extraEnv,
        };
        delete childEnv.ELECTRON_RUN_AS_NODE;
        delete childEnv.VELA_CONTROL_KEY;
        delete childEnv.VELA_RUNTIME_KEY;
        const command = await agentInvocation(bin, args);
        const mergedEnv = { ...childEnv, ...command.spawnOptions?.env };
        const { stdout } = await runCommand(command.bin, command.args, {
          env: mergedEnv,
          timeout: runOptions.timeoutMs ?? 120_000,
          maxBuffer: runOptions.maxBuffer ?? 8 * 1024 * 1024,
          windowsHide: true,
        });
        return stdout;
      } catch (error) {
        const detail = error as { stdout?: string; stderr?: string; message?: string };
        const stdoutText = typeof detail.stdout === 'string' ? detail.stdout.trim() : '';
        const stderrText = typeof detail.stderr === 'string' ? detail.stderr.trim() : '';
        const parsed = parseVelaStructuredError(stdoutText, stderrText);
        const raw = parsed.message || stderrText || stdoutText || detail.message || 'OpenDesign cloud share command failed.';
        const cleaned = sanitizeProviderErrorMessage(raw, bearer.token) || 'OpenDesign cloud share command failed.';
        const status = parsed.status === 401 ? 401 : 502;
        throw Object.assign(new Error(cleaned), {
          status,
          code: status === 401 ? 'ACCOUNT_REQUIRED' : 'SHARE_FAILED',
        });
      } finally {
        if (ephemeralHome) {
          if (usedDesktopHandoff && desktopAccount) {
            await desktopAccount.cleanup(ephemeralHome).catch(() => {
              // fail-open: DesktopAccount sweeps any leftover handoff-* directories on next startup.
              return undefined;
            });
          } else {
            await rm(ephemeralHome, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined);
          }
        }
      }
    },
  };
}
