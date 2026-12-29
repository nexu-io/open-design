import { getGameHost } from '../binding.ts';
import { apiRelativePath, apiUrl } from './paths.ts';

export function studioProjectUrl(input: string, projectId?: string | null): string {
  if (!apiRelativePath(input)) throw new Error('No Game gateway mapping for this Studio URL');
  const target = new URL(apiUrl(input), getGameHost().route.current());
  if (projectId && !target.searchParams.has('projectId')) target.searchParams.set('projectId', projectId);
  return target.pathname + target.search + target.hash;
}

export async function studioApiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const { route, api } = getGameHost();
  const origin = route.current().origin;
  const target = new URL(input instanceof Request ? input.url : String(input), origin);
  if (target.origin !== origin || !apiRelativePath(target.pathname)) {
    throw new Error('No Game gateway mapping for this Studio URL');
  }
  return api.request(input, init);
}
