import type { Hono } from 'hono';
import { buildStudioPrismVisualConfig, encryptStudioVisualEnvelope } from '../../shared/prism-visual-manifest.ts';

export interface PrismVisualRouteConfig {
  isProductionCloud?: boolean;
  NODE_ENV?: string;
  APP_TRACKING_ENV?: string;
  PRISM_CONTENT_ENV?: string;
  GIT_SHA?: string;
  PRISM_VISUAL_PUBLIC_KEY_PEM?: string;
  PRISM_VISUAL_KEY_ID?: string;
}

function isProductionVisualDeployment(config: PrismVisualRouteConfig): boolean {
  if (config.isProductionCloud) return true;
  if ((config.NODE_ENV ?? '').trim().toLowerCase() === 'production') return true;
  const trackingEnv = (config.APP_TRACKING_ENV ?? '').trim().toLowerCase();
  if (trackingEnv === 'prod' || trackingEnv === 'production') return true;
  return config.PRISM_CONTENT_ENV === 'prod';
}

export function registerPrismVisualRoute<Env extends Record<string, unknown>>(
  app: Hono<Env>,
  config: PrismVisualRouteConfig,
): void {
  // Production deployments always require encryption and fail closed (404) when the public key is missing or invalid.
  app.get('/prism-visual.json', () => {
    const prodDeployment = isProductionVisualDeployment(config);
    const visualEnv: 'dev' | 'prod' = prodDeployment ? 'prod' : 'dev';
    const manifest = buildStudioPrismVisualConfig({
      environment: visualEnv,
      buildRef: config.GIT_SHA ?? null,
      includeStandaloneRoute: true,
    });
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    };
    if (prodDeployment) {
      const publicKeyPem = config.PRISM_VISUAL_PUBLIC_KEY_PEM?.trim();
      if (!publicKeyPem) {
        return new Response('Not Found', {
          status: 404,
          headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
        });
      }
      try {
        const kid = config.PRISM_VISUAL_KEY_ID?.trim() || 'prism-visual-v1';
        return new Response(JSON.stringify(encryptStudioVisualEnvelope(manifest, publicKeyPem, kid)), {
          status: 200,
          headers,
        });
      } catch {
        // fail-open: invalid RSA public key fails closed with 404 rather than leaking plaintext or stack details
        return new Response('Not Found', {
          status: 404,
          headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
        });
      }
    }
    return new Response(JSON.stringify(manifest), { status: 200, headers });
  });
}
