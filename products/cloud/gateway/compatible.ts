import type { ProviderAdapter } from './providers.ts';
import { apiJson, publicProviderFetch, ProviderError, readUpstreamErrorCode, withErrorMeta } from './network.ts';

/** Synchronous image generation on OpenAI-compatible gateways often takes 45-180s. */
export const COMPATIBLE_IMAGE_TIMEOUT_MS = 300_000;
export const COMPATIBLE_AUDIO_TIMEOUT_MS = 180_000;

/** Explicit OpenAI-compatible image/speech operations; never guesses a video protocol. */
export const compatibleProvider: ProviderAdapter = {
  async generate(job, context) {
    if (!context.baseUrl) throw new Error('Provider API URL is required');
    const fetcher = context.fetcher === fetch ? publicProviderFetch : context.fetcher;
    const headers = { Authorization: `Bearer ${context.key}`, 'Content-Type': 'application/json' };
    const parameters = { ...job.model.defaults, ...job.parameters };
    if (job.modality === 'audio' && (typeof parameters.voice !== 'string' || !parameters.voice.trim())) {
      throw withErrorMeta(new Error('Choose a voice in parameters.voice'), { upstreamCode: 'invalid_request', errorSource: 'local' });
    }
    await context.progress('submitting');
    if (job.modality === 'audio') {
      const body = JSON.stringify({ ...parameters, model: job.model.modelId, input: job.prompt });
      if (fetcher === publicProviderFetch) {
        let downloadingProgress: Promise<void> | undefined;
        try {
          const response = await publicProviderFetch(
            context.baseUrl + '/audio/speech',
            { method: 'POST', headers, redirect: 'error', signal: context.signal, body },
            COMPATIBLE_AUDIO_TIMEOUT_MS,
            undefined,
            status => {
              if (status >= 200 && status < 300) {
                downloadingProgress = context.progress('downloading').catch(() => {});
              }
            },
          );
          await downloadingProgress;
          if (!response.ok) {
            const upstreamCode = await readUpstreamErrorCode(response);
            throw new ProviderError(`Provider HTTP ${response.status}`, response.status, upstreamCode, 'api');
          }
          if (!downloadingProgress) await context.progress('downloading');
          return [Buffer.from(await response.arrayBuffer())];
        } finally {
          await downloadingProgress;
        }
      }
      const headerController = new AbortController();
      const onContextAbort = () => headerController.abort(context.signal.reason);
      if (context.signal.aborted) headerController.abort(context.signal.reason);
      else context.signal.addEventListener('abort', onContextAbort, { once: true });
      const headerTimer = setTimeout(() => headerController.abort(new Error('Provider request timed out')), COMPATIBLE_AUDIO_TIMEOUT_MS);
      try {
        const response = await fetcher(context.baseUrl + '/audio/speech', {
          method: 'POST', headers, redirect: 'error', signal: headerController.signal, body,
        });
        clearTimeout(headerTimer);
        if (!response.ok) {
          const upstreamCode = await readUpstreamErrorCode(response);
          throw new ProviderError(`Provider HTTP ${response.status}`, response.status, upstreamCode, 'api');
        }
        await context.progress('downloading');
        return [Buffer.from(await response.arrayBuffer())];
      } finally {
        clearTimeout(headerTimer);
        context.signal.removeEventListener('abort', onContextAbort);
      }
    }
    if (job.modality !== 'image') throw new Error('This compatible provider supports image generation and speech only');
    const result = await apiJson(fetcher, context.baseUrl + '/images/generations', { method: 'POST', headers, signal: context.signal,
      body: JSON.stringify({ ...parameters, model: job.model.modelId, prompt: job.prompt }) }, { timeoutMs: COMPATIBLE_IMAGE_TIMEOUT_MS });
    if (!Array.isArray(result.data) || !result.data.length) throw new Error('Provider returned no images');
    return result.data.slice(0, 8).map((image: { b64_json?: string; url?: string }) => {
      if (typeof image.b64_json === 'string') return Buffer.from(image.b64_json, 'base64');
      if (typeof image.url === 'string') return image.url;
      throw new Error('Provider returned an unsupported image response');
    });
  },
};
