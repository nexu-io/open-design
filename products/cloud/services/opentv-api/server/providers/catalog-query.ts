import type { HonoRequest } from 'hono';
import type { ModelModality } from '../../../../packages/opentv-shared/types.ts';

export type CatalogQuery = {
  modality?: ModelModality;
  providerId?: string;
  query?: string;
  refresh?: boolean;
  retry?: 'automatic' | 'background' | 'manual';
  retryProvider?: string;
  signal?: AbortSignal;
};

export function catalogQuery(req: HonoRequest): CatalogQuery {
  const mode = req.header('X-OpenTV-Catalog-Retry');
  return {
    modality: (req.query('modality') as ModelModality | undefined) || undefined,
    providerId: req.query('providerId') || undefined,
    query: req.query('q') || undefined,
    refresh: req.query('refresh') === 'true',
    retryProvider: req.query('retryProvider'),
    retry: mode === 'background' || mode === 'automatic' ? mode : 'manual',
  };
}
