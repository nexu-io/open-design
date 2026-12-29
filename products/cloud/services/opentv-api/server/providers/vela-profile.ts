import path from 'node:path';
import type { LoginError } from '../../../../packages/opentv-shared/account-login.ts';
import { desktopEnvironment } from '../../../../packages/opentv-shared/api-environment.ts';
import type { AmrProfileEndpoints } from '../../../../packages/opentv-shared/link-billing.ts';
import type { AccountStatus } from '../../../../packages/opentv-shared/types.ts';
import { MissingProviderCredentialsError } from './errors.ts';
import { readConfigBytes } from './private-config.ts';

export interface VelaProfile {
  linkUrl?: string;
  linkBaseUrl?: string;
  apiUrl?: string;
  controlKey?: string;
  controlKeyId?: string;
  runtimeKey?: string;
  pendingLogin?: unknown;
  user?: {
    id?: string;
    email?: string;
    name?: string;
  };
}

interface VelaConfigFile {
  profiles?: Record<string, VelaProfile>;
}

export const PROFILE_ENDPOINT_MISMATCH_MESSAGE = 'Vela profile endpoints do not match the API environment.';

export function isProfileEndpointMismatchError(error: unknown): error is MissingProviderCredentialsError {
  return error instanceof MissingProviderCredentialsError && error.message === PROFILE_ENDPOINT_MISMATCH_MESSAGE;
}

export async function recoverEndpointMismatch<T>(
  error: unknown,
  fallback: () => T | Promise<T>,
): Promise<T> {
  if (!isProfileEndpointMismatchError(error)) throw error;
  return fallback();
}

export function buildEndpointMismatchAccountStatus(input: {
  connectorInstalled: boolean;
  loginFields?: Partial<AccountStatus>;
  lastLoginError?: LoginError;
  errorMessage: string;
}): AccountStatus {
  const checkedAt = new Date().toISOString();
  if (input.loginFields) {
    return { mode: 'byok', signedIn: false, connectorInstalled: input.connectorInstalled, ...input.loginFields, checkedAt };
  }
  return {
    mode: 'byok',
    signedIn: false,
    connectorInstalled: input.connectorInstalled,
    checkedAt,
    ...(input.lastLoginError ? { loginError: input.lastLoginError } : {}),
    error: input.errorMessage,
  };
}

function matchesProfileEndpoint(value: unknown, expected: string, profileName: string) {
  const url = typeof value === 'string' ? value.trim().replace(/\/$/, '') : '';
  if (!url || url === expected) return true;
  // Source tests use local mock upstreams. Packaged clients never honor URL overrides.
  return !desktopEnvironment && profileName === 'prod' && URL.canParse(url) &&
    /^(127\.0\.0\.1|localhost|.*\.invalid)$/.test(new URL(url).hostname);
}

export function assertVelaProfileEndpoints<T extends VelaProfile | null>(
  profile: T,
  endpoints: AmrProfileEndpoints,
): T {
  if (!profile) return profile;
  const { profileName, apiUrl, linkUrl } = endpoints;
  if (!matchesProfileEndpoint(profile.apiUrl, apiUrl, profileName) ||
      !matchesProfileEndpoint(profile.linkUrl, linkUrl, profileName) ||
      !matchesProfileEndpoint(profile.linkBaseUrl, linkUrl, profileName)) {
    throw new MissingProviderCredentialsError(PROFILE_ENDPOINT_MISMATCH_MESSAGE);
  }
  return profile;
}

// Keep the normal login fallback, but distinguish an unreadable profile from
// an absent one when deciding whether a draft belongs to the local user.
export async function readVelaProfile(dir: string, endpoints: AmrProfileEndpoints, strict: boolean): Promise<VelaProfile | null> {
  const { profileName } = endpoints;
  try {
    const raw = await readConfigBytes(path.join(dir, 'config.json'));
    if (!raw) return null;
    const parsed: VelaConfigFile = JSON.parse(raw.toString('utf8'));
    const profiles = parsed?.profiles;
    if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) throw new Error('Invalid Vela profiles.');
    const active = profiles[profileName];
    if (active === undefined) return null;
    if (!active || typeof active !== 'object' || Array.isArray(active)) throw new Error('Invalid Vela profile.');
    return assertVelaProfileEndpoints(active, endpoints);
  } catch (error) {
    if (strict || error instanceof MissingProviderCredentialsError) throw error;
    return null;
  }
}

export async function resolveLegacyVelaIdentity(input: {
  signedIn: boolean;
  token?: string;
  apiUrl: string;
  endpoints: AmrProfileEndpoints;
  email?: string;
  userId?: string;
  fetchMe: (url: string, token: string) => Promise<{ ok: boolean; status: number; data?: unknown }>;
}): Promise<{ email?: string; userId?: string; identityVerified: boolean; identityFailed: boolean }> {
  if (!input.signedIn || !input.token || input.userId || !input.apiUrl.trim() ||
      !matchesProfileEndpoint(input.apiUrl, input.endpoints.apiUrl, input.endpoints.profileName)) {
    return { email: input.email, userId: input.userId, identityVerified: false, identityFailed: false };
  }
  const me = await input.fetchMe(`${input.apiUrl}/api/v1/me`, input.token);
  if (me.ok) {
    const user = me.data as VelaProfile['user'];
    const meEmail = typeof user?.email === 'string' && user.email.trim() ? user.email.trim() : undefined;
    const meUserId = typeof user?.id === 'string' && user.id.trim() ? user.id.trim() : undefined;
    if (meEmail && input.email && meEmail.toLowerCase() !== input.email.toLowerCase()) {
      throw new MissingProviderCredentialsError('OpenDesign account changed during refresh.');
    }
    return {
      email: input.email || meEmail,
      userId: meUserId,
      identityVerified: Boolean(meEmail || meUserId),
      identityFailed: false,
    };
  }
  return { email: input.email, userId: input.userId, identityVerified: false, identityFailed: me.status === 401 || me.status === 403 };
}
