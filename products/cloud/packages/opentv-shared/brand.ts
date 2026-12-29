import brandConfig from './brand.json' with { type: 'json' };

export const BRAND = {
  ...brandConfig.brand,
  repositoryId: brandConfig.repository.id,
  repositorySlug: brandConfig.repository.defaultSlug,
  internal: brandConfig.internal,
  legacy: brandConfig.legacy,
} as const;

export const CURRENT_MAC_HELPER = BRAND.internal.macBundleBaseName + ' Helper';
export const LEGACY_MAC_HELPERS = BRAND.legacy.macHelperNames.filter(name => name !== CURRENT_MAC_HELPER);
export const LEGACY_STORAGE_PREFIXES = BRAND.legacy.storagePrefixes;

export const MAC_APP_NAME = BRAND.internal.macBundleBaseName + '.app';
export const BRAND_HOST = new URL(BRAND.websiteUrl).hostname;
export const DISPLAY_NAMES = [...new Set([BRAND.displayName, ...BRAND.legacy.displayNames])];
export const BRAND_KEYWORDS = [...DISPLAY_NAMES, BRAND_HOST].join(', ');

type Environment = Record<string, string | undefined>;

export function isGitHubRepositorySlug(value: unknown): value is string {
  return typeof value === 'string' && /^[\w.-]+\/[\w.-]+$/.test(value) &&
    !value.split('/').some(part => part === '.' || part === '..');
}

export function resolveGitHubRepository(env: Environment = {}) {
  const slug = env.GITHUB_REPOSITORY;
  return isGitHubRepositorySlug(slug) ? slug : BRAND.repositorySlug;
}

export function brandViteDefine(env: Environment) {
  return { __OPENTV_REPO_SLUG__: JSON.stringify(resolveGitHubRepository(env)) };
}
