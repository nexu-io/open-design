// Non-routable defaults keep an unconfigured QA profile isolated from production.
const unavailable = {
  api: 'https://api.example.invalid',
  link: 'https://link.example.invalid',
  web: 'https://web.example.invalid',
  go: 'https://go.example.invalid',
  prism: 'https://prism.example.invalid',
  featureApi: 'https://feature-api.example.invalid',
  featureLink: 'https://feature-link.example.invalid',
  featureWeb: 'https://feature-web.example.invalid',
};

export function parseTestEndpoints(raw?: string) {
  if (!raw) return unavailable;
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error('OPENTV_TEST_ENDPOINTS must be a JSON object');
  }
  const result = { ...unavailable };
  const keys = Object.keys(result) as (keyof typeof result)[];
  const feature = keys.some(key => key.startsWith('feature') && config?.[key] !== undefined);
  for (const key of keys) {
    if (!feature && key.startsWith('feature')) continue;
    const value = config?.[key];
    const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : undefined;
    if (!url || url.protocol !== 'https:' || value !== url.origin || url.port ||
        /(^|\.)open-design\.ai\.?$/i.test(url.hostname)) {
      throw new Error(`Expected a non-production HTTPS origin for OPENTV_TEST_ENDPOINTS.${key}`);
    }
    result[key] = value;
  }
  return result;
}

// esbuild and Vite both embed only validated fields. A packaged build never
// resolves its login or billing destinations from the launch environment.
export function testEndpointDefine(env: Record<string, string | undefined>) {
  const candidate = env.OPENTV_API_ENV === 'test';
  if (candidate && !env.OPENTV_TEST_ENDPOINTS) throw new Error('Test builds require OPENTV_TEST_ENDPOINTS');
  return { __OPENTV_TEST_ENDPOINTS__: JSON.stringify(parseTestEndpoints(candidate ? env.OPENTV_TEST_ENDPOINTS : undefined)) };
}

declare const __OPENTV_TEST_ENDPOINTS__: typeof unavailable;
export const testEndpoints = typeof __OPENTV_TEST_ENDPOINTS__ !== 'undefined'
  ? __OPENTV_TEST_ENDPOINTS__
  : parseTestEndpoints(typeof process !== 'undefined' && process.env.OPENTV_API_ENV === 'test'
      ? process.env.OPENTV_TEST_ENDPOINTS : undefined);
