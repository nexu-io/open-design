import { Prism } from '@powerformer/prism-client';
import { parseResourceLocaleV1, resourceDeliveryOrigin, resourcePublicLocalePath } from '@powerformer/prism-client/contract';
import { testEndpoints } from '../../../packages/opentv-shared/test-endpoints.ts';
import { PRISM_DEFAULT_CHANNEL as channel } from '../../../packages/opentv-shared/prism-pricing.ts';

export function pricingClient(environment: 'dev' | 'prod') {
  const timeoutMs = 8_000;
  // The SDK fixes its dev hostname. Keep its full fallback chain on the native
  // origin, but never send a custom QA deployment's requests to that default.
  if (environment === 'prod' || testEndpoints.prism === resourceDeliveryOrigin('dev')) {
    return new Prism({
      environment, visibility: 'public', channel, localeFetchOrder: ['direct', 'manifest', 'bundle'],
      timeoutMs, maxAttempts: 1,
    });
  }
  return {
    async resource<T>(id: string, { locale, parse }: { locale: string; parse: (raw: unknown) => T }) {
      const url = new URL(resourcePublicLocalePath(id, channel, locale), testEndpoints.prism);
      const response = await fetch(url, {
        credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error('QA pricing resource unavailable');
      const doc = parseResourceLocaleV1(await response.json());
      if (doc.resourceId !== id || doc.environment !== environment || doc.channel !== channel || doc.locale !== locale) {
        throw new Error('QA pricing resource identity mismatch');
      }
      return { data: parse(doc.content), meta: doc };
    },
  };
}
