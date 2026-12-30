import { constants, createCipheriv, publicEncrypt, randomBytes } from 'node:crypto';

export const EXPLORE_PAGE_VISUAL_RESOURCE_ID = '3f10f580-fd84-4479-af00-23f140d484da';

const PRISM_VISUAL_LOCALES = [
  'en',
  'zh',
  'ja',
  'ko',
  'de',
  'fr',
  'ru',
  'es',
  'pt-br',
  'it',
  'tr',
] as const;

const STUDIO_VISUAL_IGNORE_SELECTORS = [
  'header.om-top-bar',
  'nav',
  '.om-studio-sidebar',
  '.om-workspace-rail',
  'footer',
  "[aria-hidden='true']",
] as const;

export interface StudioVisualOverrideRule {
  scope?: string;
  match: string;
  pointer: string;
  localeScope?: 'current-locale' | 'all-locales' | 'default-locale';
  control?: string;
  label?: string;
}

export interface StudioVisualRouteBinding {
  resourceId: string;
  module?: string;
}

export interface StudioVisualListPolicy {
  allowReorder?: boolean;
  allowAdd?: boolean;
  allowRemove?: boolean;
}

export interface StudioVisualRouteConfig {
  pattern: string;
  localeSource: 'document';
  bindings: StudioVisualRouteBinding[];
  overrides: StudioVisualOverrideRule[];
  listPolicies: Record<string, StudioVisualListPolicy>;
}

export interface StudioVisualPublicConfig {
  schemaVersion: 1;
  environment: 'dev' | 'prod';
  buildRef: string | null;
  locales: string[];
  ignoreSelectors: string[];
  resources: Record<string, { module?: string }>;
  routes: StudioVisualRouteConfig[];
}

export interface StudioVisualEnvelope {
  v: 1;
  alg: 'RSA-OAEP-256+A256GCM';
  kid: string;
  ek: string;
  iv: string;
  ct: string;
}

const FEATURED_MODEL_OVERRIDES: readonly StudioVisualOverrideRule[] = [
  {
    scope: ".om-home-row-studios-section [data-hub=':id']",
    match: "[data-prism-field='title']",
    pointer: '/featuredModels/items[id=:id]/title',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Featured model title',
  },
  {
    scope: ".om-home-row-studios-section [data-hub=':id']",
    match: "[data-prism-field='vendor']",
    pointer: '/featuredModels/items[id=:id]/vendor',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Featured model vendor',
  },
];

const EXPLORE_PAGE_VISUAL_OVERRIDES: readonly StudioVisualOverrideRule[] = [
  ...FEATURED_MODEL_OVERRIDES,
  {
    scope: "[data-prism-scope='editorialPicks']",
    match: "[data-prism-field='heading']",
    pointer: '/editorialPicks/heading',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Editorial picks heading',
  },
  {
    scope: "[data-prism-segment-idx=':idx']",
    match: "[data-prism-field='featured.title']",
    pointer: '/editorialPicks/segments/:idx/featured/title',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Editorial pick featured title',
  },
  {
    scope: "[data-prism-segment-idx=':idx']",
    match: "[data-prism-field='featured.meta']",
    pointer: '/editorialPicks/segments/:idx/featured/meta',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Editorial pick featured meta',
  },
  {
    scope: "[data-prism-segment-idx=':idx']",
    match: "[data-prism-field='featured.badge']",
    pointer: '/editorialPicks/segments/:idx/featured/badge',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Editorial pick featured badge',
  },
  {
    scope: "[data-prism-segment-idx=':idx']",
    match: "[data-prism-field='quad.0.title']",
    pointer: '/editorialPicks/segments/:idx/quad/0/title',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Editorial pick quad #1 title',
  },
  {
    scope: "[data-prism-segment-idx=':idx']",
    match: "[data-prism-field='quad.1.title']",
    pointer: '/editorialPicks/segments/:idx/quad/1/title',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Editorial pick quad #2 title',
  },
  {
    scope: "[data-prism-segment-idx=':idx']",
    match: "[data-prism-field='quad.2.title']",
    pointer: '/editorialPicks/segments/:idx/quad/2/title',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Editorial pick quad #3 title',
  },
  {
    scope: "[data-prism-segment-idx=':idx']",
    match: "[data-prism-field='quad.3.title']",
    pointer: '/editorialPicks/segments/:idx/quad/3/title',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Editorial pick quad #4 title',
  },
  {
    scope: "[data-prism-scope='promoCard']",
    match: "[data-prism-field='titleLead']",
    pointer: '/promoCard/titleLead',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Promo card title lead',
  },
  {
    scope: "[data-prism-scope='promoCard']",
    match: "[data-prism-field='titleHighlight']",
    pointer: '/promoCard/titleHighlight',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Promo card title highlight',
  },
  {
    scope: "[data-prism-scope='promoCard']",
    match: "[data-prism-field='headline']",
    pointer: '/promoCard/headline',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Promo card headline',
  },
  {
    scope: "[data-prism-scope='promoCard']",
    match: "[data-prism-field='primaryCta']",
    pointer: '/promoCard/primaryCta',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Promo card CTA',
  },
  {
    scope: ".om-home-model-grid-tiles [data-model=':id']",
    match: "[data-prism-field='note']",
    pointer: '/modelGrid/items[modelId=:id]/note',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Model tile description',
  },
  {
    scope: ".om-home-model-grid-tiles [data-model=':id']",
    match: "[data-prism-field='badge.label']",
    pointer: '/modelGrid/items[modelId=:id]/badge/label',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Model tile badge',
  },
  {
    scope: "[data-prism-scope='featureBanners.fable']",
    match: "[data-prism-field='emblemMain']",
    pointer: '/featureBanners/fable/emblemMain',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Fable banner emblem',
  },
  {
    scope: "[data-prism-scope='featureBanners.fable']",
    match: "[data-prism-field='emblemVersion']",
    pointer: '/featureBanners/fable/emblemVersion',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Fable banner version',
  },
  {
    scope: "[data-prism-scope='featureBanners.fable']",
    match: "[data-prism-field='subtitle']",
    pointer: '/featureBanners/fable/subtitle',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Fable banner subtitle',
  },
  {
    scope: "[data-prism-scope='featureBanners.fable']",
    match: "[data-prism-field='ctaLabel']",
    pointer: '/featureBanners/fable/ctaLabel',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Fable banner CTA',
  },
  {
    scope: "[data-prism-scope='featureBanners.seedance']",
    match: "[data-prism-field='emblemMain']",
    pointer: '/featureBanners/seedance/emblemMain',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Seedance banner emblem',
  },
  {
    scope: "[data-prism-scope='featureBanners.seedance']",
    match: "[data-prism-field='emblemVersion']",
    pointer: '/featureBanners/seedance/emblemVersion',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Seedance banner version',
  },
  {
    scope: "[data-prism-scope='featureBanners.seedance']",
    match: "[data-prism-field='subtitle']",
    pointer: '/featureBanners/seedance/subtitle',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Seedance banner subtitle',
  },
  {
    scope: "[data-prism-scope='featureBanners.seedance']",
    match: "[data-prism-field='ctaLabel']",
    pointer: '/featureBanners/seedance/ctaLabel',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Seedance banner CTA',
  },
  {
    scope: "[data-prism-scope='featureBanners.seedance'] [data-prism-clip-id=':id']",
    match: "[data-prism-field='title']",
    pointer: '/featureBanners/seedance/clips[id=:id]/title',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Seedance clip title',
  },
  {
    scope: "[data-prism-scope='featureBanners.seedance'] [data-prism-clip-id=':id']",
    match: "[data-prism-field='category']",
    pointer: '/featureBanners/seedance/clips[id=:id]/category',
    localeScope: 'current-locale',
    control: 'text',
    label: 'Seedance clip category',
  },
];

const FIXED_QUAD_LIST_POLICY: StudioVisualListPolicy = {
  allowReorder: true,
  allowAdd: false,
  allowRemove: false,
};

const FEATURED_MODEL_LIST_POLICIES = {
  '/featuredModels/items': { allowReorder: true, allowAdd: true, allowRemove: true },
};

const EXPLORE_PAGE_VISUAL_LIST_POLICIES: Record<string, StudioVisualListPolicy> = {
  ...FEATURED_MODEL_LIST_POLICIES,
  '/editorialPicks/segments': { allowReorder: true, allowAdd: true, allowRemove: true },
  '/editorialPicks/segments/0/quad': FIXED_QUAD_LIST_POLICY,
  '/editorialPicks/segments/1/quad': FIXED_QUAD_LIST_POLICY,
  '/editorialPicks/segments/2/quad': FIXED_QUAD_LIST_POLICY,
  '/editorialPicks/segments/3/quad': FIXED_QUAD_LIST_POLICY,
  '/editorialPicks/segments/4/quad': FIXED_QUAD_LIST_POLICY,
  '/editorialPicks/segments/5/quad': FIXED_QUAD_LIST_POLICY,
  '/editorialPicks/segments/6/quad': FIXED_QUAD_LIST_POLICY,
  '/editorialPicks/segments/7/quad': FIXED_QUAD_LIST_POLICY,
  '/modelGrid/items': { allowReorder: true, allowAdd: true, allowRemove: true },
  '/featureBanners/seedance/clips': { allowReorder: true, allowAdd: true, allowRemove: true },
};

function exploreRouteConfig(pattern: string): StudioVisualRouteConfig {
  return {
    pattern,
    localeSource: 'document',
    bindings: [
      {
        resourceId: EXPLORE_PAGE_VISUAL_RESOURCE_ID,
        module: 'explore-page',
      },
    ],
    overrides: [...EXPLORE_PAGE_VISUAL_OVERRIDES],
    listPolicies: { ...EXPLORE_PAGE_VISUAL_LIST_POLICIES },
  };
}

// Create only renders the featured-model rail from the shared Explore resource.
function createRouteConfig(pattern: string): StudioVisualRouteConfig {
  return {
    ...exploreRouteConfig(pattern),
    overrides: [...FEATURED_MODEL_OVERRIDES],
    listPolicies: { ...FEATURED_MODEL_LIST_POLICIES },
  };
}

/**
 * Build the Prism Visual manifest for Explore and Create pages where locale is held in
 * document state (`<html lang>` + `data-prism-locale`) rather than a URL prefix.
 */
export function buildStudioPrismVisualConfig(options: {
  environment: 'dev' | 'prod';
  buildRef?: string | null;
  includeStandaloneRoute?: boolean;
}): StudioVisualPublicConfig {
  const routes: StudioVisualRouteConfig[] = [exploreRouteConfig('/studio/explore/')];
  if (options.includeStandaloneRoute !== false) {
    routes.unshift(exploreRouteConfig('/explore/'));
    routes.push(createRouteConfig('/agent/'));
  }
  routes.push(createRouteConfig('/studio/agent/'));
  return {
    schemaVersion: 1,
    environment: options.environment,
    buildRef: options.buildRef ?? null,
    locales: [...PRISM_VISUAL_LOCALES],
    ignoreSelectors: [...STUDIO_VISUAL_IGNORE_SELECTORS],
    resources: {
      [EXPLORE_PAGE_VISUAL_RESOURCE_ID]: { module: 'explore-page' },
    },
    routes,
  };
}

/**
 * Resolve the Vite dev-server `/prism-visual.json` manifest from `VITE_*` env vars.
 * Returns `null` (so Vite responds 404 and Prism Visual 0.1.3 aborts before `PRISM_FETCH_SLICE`)
 * whenever `dev` mode lacks a non-prod dev delivery origin, preventing mismatched-environment edits.
 */
export function resolveDevServerPrismVisualConfig(
  viteEnv: Record<string, string | undefined>,
): StudioVisualPublicConfig | null {
  const explicitEnv = (viteEnv.VITE_PRISM_CONTENT_ENV ?? '').trim().toLowerCase();
  if (explicitEnv === 'prod' || explicitEnv === 'production') {
    return buildStudioPrismVisualConfig({ environment: 'prod', buildRef: null, includeStandaloneRoute: true });
  }
  const devOrigin = (viteEnv.VITE_PRISM_DELIVERY_ORIGIN ?? '').trim().replace(/\/+$/, '');
  const hasDevOrigin = /^https?:\/\//i.test(devOrigin) && devOrigin.toLowerCase() !== 'https://r.open-design.ai';
  if (!hasDevOrigin) {
    return null;
  }
  return buildStudioPrismVisualConfig({ environment: 'dev', buildRef: null, includeStandaloneRoute: true });
}

/**
 * Encrypt a Visual manifest as a Prism `VisualEnvelope` (`RSA-OAEP-256 + A256GCM`),
 * wire-compatible with `@powerformer/prism-client/visual-map` `decryptVisualEnvelope`.
 */
export function encryptStudioVisualEnvelope(
  payload: StudioVisualPublicConfig,
  publicKeyPem: string,
  kid = 'prism-visual-v1',
): StudioVisualEnvelope {
  const normalizedPem = publicKeyPem.replace(/\\n/g, '\n');
  const dek = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dek, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const ek = publicEncrypt(
    {
      key: normalizedPem,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    dek,
  );
  return {
    v: 1,
    alg: 'RSA-OAEP-256+A256GCM',
    kid,
    ek: ek.toString('base64'),
    iv: iv.toString('base64'),
    ct: Buffer.concat([encrypted, authTag]).toString('base64'),
  };
}
