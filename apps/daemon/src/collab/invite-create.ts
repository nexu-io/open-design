import {
  normalizeWorkspaceInviteCreateErrorCode,
  type WorkspaceInviteRole,
} from '@open-design/contracts';
import { readVelaControlApiContext, velaApiUrl } from '../integrations/vela.js';

// Daemon half of the invite CREATE flow (the inviter/host side of the B-C invite
// contract). The team switcher's "邀请同事" dialog collects { email, role } rows
// and POSTs them to `/api/workspace/invite`; that route derives the current
// workspaceId from the workspace context and calls this helper once per invite.
// The helper proves identity with the SAME signed-in vela session the rest of C
// uses (never a client-supplied one) and POSTs to B's create-invite endpoint.
// Any failure degrades to a typed outcome the route maps onto HTTP — it never
// throws into the caller. In particular, B's create endpoint may not exist on a
// local backend yet. Safe, explicitly allowlisted business errors retain their
// typed code; every other non-2xx becomes `create_<status>` instead of leaking
// an arbitrary upstream body or crashing.

const DEFAULT_TIMEOUT_MS = 8_000;

function createInvitePath(workspaceId: string): string {
  return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/invites`;
}

export interface CreateWorkspaceInviteInput {
  email: string;
  idempotencyKey?: string;
  role: WorkspaceInviteRole;
  /** The workspace the invite is scoped to (derived from the caller's context). */
  workspaceId: string;
}

export type CreateInviteOutcome =
  | { ok: true; inviteId: string }
  | { ok: false; status: number; error: string };

export interface CreateWorkspaceInviteOptions {
  /** Injectable for tests. */
  fetch?: typeof fetch;
  /** Injectable for tests; defaults to reading ~/.amr / env. */
  readSession?: typeof readVelaControlApiContext;
  /** Settings-selected AMR account used by the authorizing workspace directory. */
  configuredEnv?: Record<string, string>;
  timeoutMs?: number;
}

/**
 * Create a single workspace invite on B using the local vela session.
 *
 * Errors are typed, not thrown: `no_session` (401) when the client is not signed
 * in, `no_workspace` (409) when there is no workspace to scope the invite to,
 * safe allowlisted business codes for known B failures, `create_<n>` for every
 * other B non-2xx (e.g. `create_404` when the endpoint is absent locally), and
 * `create_unreachable` (502) on a transport failure.
 */
export async function createWorkspaceInvite(
  input: CreateWorkspaceInviteInput,
  options: CreateWorkspaceInviteOptions = {},
): Promise<CreateInviteOutcome> {
  const fetchImpl = options.fetch ?? fetch;
  const readSession = options.readSession ?? readVelaControlApiContext;

  const email = input.email.trim();
  if (!email) return { ok: false, status: 400, error: 'missing_email' };
  const workspaceId = input.workspaceId.trim();
  if (!workspaceId) return { ok: false, status: 409, error: 'no_workspace' };

  const session = readSession(process.env, options.configuredEnv ?? {});
  if (!session || !session.controlKey || !session.apiUrl) {
    return { ok: false, status: 401, error: 'no_session' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await fetchImpl(velaApiUrl(session.apiUrl, createInvitePath(workspaceId)), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${session.controlKey}`,
        'content-type': 'application/json',
        ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
      },
      body: JSON.stringify({ invitedEmail: email, role: input.role }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as
        | { code?: unknown; error?: unknown }
        | null;
      const typedError =
        normalizeWorkspaceInviteCreateErrorCode(body?.code) ??
        normalizeWorkspaceInviteCreateErrorCode(body?.error);
      return {
        ok: false,
        status: response.status,
        error: typedError ?? `create_${response.status}`,
      };
    }
    const body = (await response.json().catch(() => null)) as
      | { inviteId?: unknown; id?: unknown; deliveryStatus?: unknown }
      | null;
    const inviteId =
      typeof body?.inviteId === 'string'
        ? body.inviteId
        : typeof body?.id === 'string'
          ? body.id
          : '';
    if (!inviteId.trim()) {
      return { ok: false, status: 502, error: 'create_invalid_response' };
    }
    if (body?.deliveryStatus === 'pending') {
      return { ok: false, status: 502, error: 'delivery_pending' };
    }
    if (body?.deliveryStatus === 'delivery_failed') {
      return { ok: false, status: 502, error: 'delivery_failed' };
    }
    if (body?.deliveryStatus !== 'sent') {
      return { ok: false, status: 502, error: 'create_invalid_response' };
    }
    return { ok: true, inviteId };
  } catch {
    return { ok: false, status: 502, error: 'create_unreachable' };
  } finally {
    clearTimeout(timeout);
  }
}
