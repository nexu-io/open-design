import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PROD_ERROR_SAMPLE_RATE,
  buildBrowserObservabilityConfig,
  type BrowserObservabilityInput,
} from '../../packages/observability/config.ts';
import { prismPublicOrigin } from '../../shared/prism-publication.ts';
import { VERSION } from '../../shared/version.ts';
import type { AppConfig } from './config.ts';

interface StudioOrigins {
  isGame: boolean;
  origin: URL;
  previewOrigin: string | null;
}

export function studioWebObservability(config: AppConfig, root: string, { isGame, origin, previewOrigin }: StudioOrigins) {
  const product = config.APP_PRODUCT;
  const buildCommit = readBuildCommit(root);
  const defaultRelease = buildCommit ? `${product}@${buildCommit}` : `${product}@${VERSION}`;
  const runtime = {
    dsn: config.SENTRY_WEB_DSN,
    environment: config.SENTRY_ENVIRONMENT ?? config.NODE_ENV,
    release: config.SENTRY_RELEASE ?? defaultRelease,
  };
  const selected = isGame ? gameWebSentry(config, root, origin, runtime) : runtime;
  const resolvedEnvironment = selected.environment?.trim() || 'production';
  // Production defaults to low error sampling to protect Team-plan quota; test/lane/dev keep 1.0 for smoke & sourcemap checks.
  const errorSampleRate =
    config.SENTRY_ERROR_SAMPLE_RATE ?? (resolvedEnvironment === 'production' ? DEFAULT_PROD_ERROR_SAMPLE_RATE : 1);
  return buildBrowserObservabilityConfig({
    ...selected,
    tracesSampleRate: config.SENTRY_TRACES_SAMPLE_RATE,
    errorSampleRate,
    previewOrigin,
    appVersion: VERSION,
    deploymentMode: 'cloud-container',
  });
}

// Only trust the configured public origin, never a request Host header.
function isManagedOrigin(origin: URL, product: string, environment: string): boolean {
  if (origin.protocol !== 'https:' || origin.port) return false;
  // Use the fixed first-party domains shared with the public asset service.
  const domain = new URL(prismPublicOrigin(environment === 'production' ? 'prod' : 'dev')).hostname;
  if (!domain.startsWith('r.')) return false;
  const suffix = domain.slice(2);
  const [site, ...rest] = origin.hostname.split('.');
  const parent = rest.join('.');
  if (environment === 'production') return site === 'apps' && parent === suffix;
  if (environment === 'test') return site === 'apps' && parent === `open-design.${suffix}`;
  return site.startsWith(`${product}-`) && (parent === suffix || parent === `open-design.${suffix}`);
}

interface WebSentryBuild {
  managed?: boolean;
  dsn?: string;
  environment?: string;
  commit?: string;
}

function gameWebSentry(config: AppConfig, root: string, origin: URL, runtime: BrowserObservabilityInput): BrowserObservabilityInput {
  const product = config.APP_PRODUCT;
  const build = readWebSentryBuild(root);
  const site = ['production', 'test', 'lane'].find(env => isManagedOrigin(origin, product, env));
  const release = typeof build.commit === 'string' && /^[a-f0-9]{12}$/.test(build.commit)
    ? `${product}@${build.commit}` : undefined;
  if (!site || config.APP_DEPLOYMENT_MODE !== 'cloud') {
    // Preserve the operator's runtime opt-in, including source installs without an image.
    // Older images lack the marker and must never export the managed endpoint here.
    if (build.managed !== false && runtime.dsn && runtime.dsn === build.dsn) return {};
    if (runtime.dsn || build.managed !== false) return runtime;
    return {
      dsn: build.dsn,
      environment: build.environment || runtime.environment,
      release: config.SENTRY_RELEASE ?? release ?? runtime.release,
    };
  }

  // Managed sites still receive the old shared runtime DSN. Never fall back to it.
  const deployment = config.SENTRY_ENVIRONMENT;
  const environment = build.environment || (deployment === 'test' && site === 'lane' ? 'lane' : deployment);
  if (!release || environment !== site) return {};
  return { dsn: build.dsn, environment, release };
}

function readWebSentryBuild(root: string): WebSentryBuild {
  try {
    return JSON.parse(readFileSync(path.join(root, 'shared/web-sentry.json'), 'utf8')) ?? {};
  } catch (error) {
    // Local and source installs have no image metadata.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('Unable to read the browser monitoring build configuration.');
    }
    return {};
  }
}

function readBuildCommit(root: string): string | undefined {
  const sentryCommit = readWebSentryBuild(root).commit?.trim().toLowerCase();
  if (sentryCommit && /^[a-f0-9]{7,40}$/.test(sentryCommit)) {
    return sentryCommit.slice(0, 12);
  }
  try {
    const info = JSON.parse(readFileSync(path.join(root, 'shared/build-info.json'), 'utf8')) as {
      fullCommit?: unknown;
      commit?: unknown;
    };
    const fullCommit = typeof info?.fullCommit === 'string' ? info.fullCommit.trim().toLowerCase() : '';
    if (/^[a-f0-9]{12,40}$/.test(fullCommit)) return fullCommit.slice(0, 12);
    const commit = typeof info?.commit === 'string' ? info.commit.trim().toLowerCase() : '';
    if (/^[a-f0-9]{7,40}$/.test(commit)) return commit.slice(0, 12);
  } catch {
    // Local and source installs without build-info.json fall back to package VERSION.
  }
  return undefined;
}
