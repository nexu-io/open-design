import { readGenerationJobErrorCode } from '../../../shared/failure-card-gate';

export function formatGenerationJobError(
  error: string | undefined,
  t: (key: string) => string,
): string | undefined {
  if (!error) return undefined;
  if (error.startsWith('SAVE_NOT_AVAILABLE:')) {
    return t('The retained files are missing, changed or unreadable. Saving cannot be retried. No new generation was requested.');
  }
  if (error.startsWith('CODEX_IMAGE_PROXY_AUTH_REQUIRED:')) {
    return t('The local Codex proxy requires its own authentication. In Codex settings, select the configured proxy provider and check its endpoint and credentials. Signing in again alone will not fix a missing proxy key. Your original asset is unchanged; no automatic retry was made.');
  }
  if (error.startsWith('CODEX_IMAGE_AUTH_REQUIRED:')) {
    return t('The configured Codex image service rejected authorization. Check the active provider, endpoint and authentication in Codex settings; sign in again only if your account session has expired. Your original asset is unchanged; no automatic retry was made.');
  }
  if (error.startsWith('ASSET_MEDIA_RUNTIME_NOT_READY:')) {
    return t('Local media components are unavailable. Prepare or repair this installation, then submit again. No model request was made; your original asset is unchanged.');
  }
  return t(error);
}

export const jobErrorCode = readGenerationJobErrorCode;
