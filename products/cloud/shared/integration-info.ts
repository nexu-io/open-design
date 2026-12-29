import defaults from './integration-defaults.json' with { type: 'json' };
import type { IntegrationHost, IntegrationInfo, IntegrationTransport, StreamableHttpIntegrationTransport } from './integration.ts';
import { RuntimeEnv } from './runtime-env.ts';

export function isHostedOpenDesignIntegration(
  info: Pick<IntegrationInfo, 'name' | 'deployment' | 'transport'> | null | undefined,
): boolean {
  return Boolean(
    info
    && (info.name === 'OpenDesign' || info.name === 'OpenGame')
    && info.deployment?.type === 'cloud'
    && isStreamableHttpTransport(info.transport),
  );
}

export function isStreamableHttpTransport(
  transport: IntegrationTransport | undefined | null,
): transport is StreamableHttpIntegrationTransport {
  return transport?.type === 'streamable-http';
}

export type PartialIntegrationHint = Partial<
  Pick<IntegrationInfo, 'previewUrl' | 'dataDirectory' | 'transport' | 'deployment'>
>;

export function isCloudIntegration(info: PartialIntegrationHint | null | undefined): boolean {
  if (!info) return false;
  if (isStreamableHttpTransport(info.transport)) return true;
  if (info.deployment?.type === 'cloud') return true;
  return Boolean(info.dataDirectory?.startsWith('workspace:'));
}

export function cloudInstallGuideUrl(originOrUrl: string): string {
  try {
    return `${new URL(originOrUrl).origin}/install.md`;
  } catch {
    return `${originOrUrl.replace(/\/+$/, '')}/install.md`;
  }
}

/** Discovery is consumed by both the Studio handbook and the retained connection view. */
export function isIntegrationInfo(value: IntegrationInfo): boolean {
  const transport = value?.transport;
  if (!Array.isArray(value?.tools) || !value.previewUrl) return false;
  if (transport?.type === 'unavailable') return (value.name === defaults.hostedName || value.name === "OpenDesign") && value.deployment?.type === 'cloud';
  const hostedGame = isHostedOpenDesignIntegration(value);
  if (!hostedGame && !defaults.compatibleNames.includes(value?.name)) return false;
  if (isStreamableHttpTransport(transport)) {
    if (!URL.canParse(transport.url) || !['http:', 'https:'].includes(new URL(transport.url).protocol)) return false;
    return Boolean(transport.auth && ['oidc', 'dev'].includes(transport.auth.mode));
  }
  const containerName = value?.deployment?.type === 'docker' ? value.deployment.containerName : undefined;
  const docker = Boolean(containerName
    && transport?.command === 'docker' && Array.isArray(transport.args) && transport.args.includes(containerName));
  return Boolean(transport?.type === 'stdio'
    && transport.command && Array.isArray(transport.args) && (new RuntimeEnv(transport.env ?? {}).has('dataDir') || docker)
    && value.dataDirectory);
}

export function guideUrl(info: Pick<IntegrationInfo, 'previewUrl'>, host: IntegrationHost, templateId?: string) { return `${info.previewUrl}/connect/guide?host=${host}${templateId ? '&template=' + encodeURIComponent(templateId) : ''}`; }
export const setupSkillUrl = defaults.skillUrl;
export const setupReadmeUrl = defaults.readmeUrl;
export function setupGuideUrl(info: IntegrationInfo | null) {
  if (info && info.transport.type !== 'stdio') {
    return `${info.previewUrl.replace(/\/+$/, '')}/install.md`;
  }
  if (info?.deployment?.type === 'docker') {
    return defaults.dockerGuideUrl;
  }
  if (!info || info.templateSource === 'repository') return defaults.repositoryGuideUrl;
  const envVal = info.transport.type === 'stdio' ? new RuntimeEnv(info.transport.env).get('templateEnv') : undefined;
  const environment = info.templateEnvironment ?? envVal ?? 'prod';
  return `${defaults.releaseBaseUrl}${environment === 'dev' ? 'dev/' : ''}install.md`;
}

export function supportsChatgptCloud(info: IntegrationInfo | null | undefined): boolean {
  if (!info || !isStreamableHttpTransport(info.transport)) return false;
  return info.transport.url.startsWith('https://') && Boolean(info.transport.auth?.oauth2);
}

/**
 * Resolves the machine-readable connection guide URL to place inside Agent prompts:
 * - Cloud Streamable HTTP deployments always point to `<ORIGIN>/install.md` (public Markdown).
 * - Legacy local stdio workspaces keep `<ORIGIN>/connect/guide?host=...`.
 */
export function agentConnectionGuideUrl(
  info: Pick<IntegrationInfo, 'previewUrl'> & PartialIntegrationHint,
  host: IntegrationHost = 'mcp',
): string {
  if (isCloudIntegration(info)) {
    return cloudInstallGuideUrl(info.previewUrl);
  }
  return guideUrl({ previewUrl: new URL(info.previewUrl).origin }, host);
}
