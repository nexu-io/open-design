import { apiUrl } from '../../shared/api-paths.ts';

export interface ModelInput {
  path: string;
  title?: string;
  animation?: string;
  locale: string;
  theme: string;
  labels: Record<string, string>;
  model: Blob;
  companions: Map<string, Blob>;
}

let input: ModelInput;
// The Studio GLB validator accepts an upload path. This key only addresses
// the in-memory file in this document, never an HTTP endpoint.
export const modelKey = apiUrl('super-agent/uploads/model.glb');
export const companionKey = (path: string) => 'companion:' + path;

export function initialize(data: ModelInput) {
  input = data;
  document.documentElement.lang = data.locale;
  document.title = data.title || data.path;
}

export async function gameFetch(url: string | URL, init: RequestInit) {
  init.signal?.throwIfAborted();
  const blob = String(url) === new URL(modelKey, document.baseURI).href || url === modelKey
    ? input.model
    : typeof url === 'string' && url.startsWith('companion:') && input.companions.get(url.slice('companion:'.length));
  if (!blob) throw new Error('Unknown model resource');
  return new Response(blob);
}

export function useI18n() {
  return {
    locale: input.locale,
    formatNumber: new Intl.NumberFormat(input.locale).format,
    t: (key: string, values?: { value: string }) =>
      (input.labels[key] ?? key).replace('{value}', values?.value ?? ''),
  };
}
