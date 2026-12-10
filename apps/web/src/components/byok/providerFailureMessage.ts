import type { ProviderModelsResponse } from '@open-design/contracts';
import type { useT } from '../../i18n';

export function providerFailureMessage(
  t: ReturnType<typeof useT>,
  result: ProviderModelsResponse,
  testedModel: string,
): string | undefined {
  switch (result.kind) {
    case 'auth_failed':
      return t('settings.testAuthFailed');
    case 'forbidden':
      return t('settings.testForbidden');
    case 'not_found_model':
      return t('settings.testNotFoundModel', { model: testedModel });
    case 'invalid_model_id':
      return t('settings.testInvalidModelId', { model: testedModel });
    case 'invalid_base_url':
      return t('settings.testInvalidBaseUrl');
    case 'rate_limited':
      return t('settings.testRateLimited');
    case 'upstream_unavailable': {
      const baseMessage = t('settings.testUpstream', {
        status: result.status ?? 0,
      });
      return result.detail ? `${baseMessage} ${result.detail}` : baseMessage;
    }
    case 'timeout':
      return t('settings.testTimeout', { ms: Math.max(0, Math.round(result.latencyMs)) });
    case 'instance_unavailable':
      return t('settings.instanceProviderUnavailable');
    case 'no_models':
      return t('settings.fetchModelsEmpty');
    case 'unsupported_protocol':
      return t('settings.fetchModelsUnsupported');
    default:
      return undefined;
  }
}
