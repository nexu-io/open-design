import { Counter } from 'prom-client';
import { METRIC_NAME_PREFIX, metricsRegistry } from './observability/metrics.ts';
import { resolveV2AttributionScope } from '../tracking/v2/attribution.ts';
import { normalizeStudio, normalizeWorkType } from '../tracking/v2/contract.ts';

/**
 * Browser tracking packets that carried a server-owned field (currently `attribution_scope`).
 * The field is stripped and the event kept; `event` is bounded to the v2 client event names.
 */
const trackingClientFieldsStrippedTotal = new Counter({
  name: `${METRIC_NAME_PREFIX}tracking_client_fields_stripped_total`,
  help: 'Browser tracking v2 events whose server-owned field was stripped before ingestion.',
  labelNames: ['event', 'field'] as const,
  registers: [metricsRegistry],
});

const SERVER_OWNED_CLIENT_FIELDS = ['attribution_scope'] as const;
const MAX_STRIPPED_FIELD_LOG_KEYS = 256;
const strippedFieldLogKeys = new Set<string>();

function clientVersionLabel(item: Record<string, unknown>): string {
  const version = typeof item.app_version === 'string' ? item.app_version.trim().slice(0, 64) : '';
  const commit = typeof item.app_commit === 'string' ? item.app_commit.trim().slice(0, 16) : '';
  return `${version || 'unknown'}@${commit || 'unknown'}`;
}

function omitKey(record: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...record };
  delete copy[key];
  return copy;
}

/**
 * Removes server-owned fields from a browser packet (top level and nested `properties`) without
 * dropping the event. Each stripped field increments a bounded Prometheus counter (labels: client
 * event name and field), and the first occurrence per event, field and client version is logged
 * once per process.
 */
export function stripServerOwnedClientFields(
  rawItem: Record<string, unknown>,
  eventName: string,
): { item: Record<string, unknown>; nestedProps: Record<string, unknown> | null } {
  let nestedProps =
    rawItem.properties && typeof rawItem.properties === 'object' && !Array.isArray(rawItem.properties)
      ? (rawItem.properties as Record<string, unknown>)
      : null;
  let item = rawItem;
  for (const field of SERVER_OWNED_CLIENT_FIELDS) {
    const inItem = Object.prototype.hasOwnProperty.call(item, field);
    const inNested = nestedProps !== null && Object.prototype.hasOwnProperty.call(nestedProps, field);
    if (!inItem && !inNested) continue;
    if (inItem) item = omitKey(item, field);
    if (inNested && nestedProps) {
      nestedProps = omitKey(nestedProps, field);
      item = { ...item, properties: nestedProps };
    }
    trackingClientFieldsStrippedTotal.inc({ event: eventName, field });
    const version = clientVersionLabel(rawItem);
    const logKey = `${eventName}|${field}|${version}`;
    if (!strippedFieldLogKeys.has(logKey) && strippedFieldLogKeys.size < MAX_STRIPPED_FIELD_LOG_KEYS) {
      strippedFieldLogKeys.add(logKey);
      console.warn(
        `[tracking-v2] stripped client-supplied ${field} from ${eventName} (client ${version}); event kept`,
      );
    }
  }
  return { item, nestedProps };
}

/**
 * Context fields of a v2 record: normalized `studio` and `work_type`, plus the platform marker
 * `attribution_scope` derived on the server from the event's own page. Deriving it here covers
 * every client version and keeps the browser envelope unchanged (an unknown envelope key would be
 * dropped by older pods).
 */
export function v2AttributionContext(
  eventName: string,
  rawStudio: unknown,
  rawWorkType: unknown,
  props: { readonly page?: unknown; readonly scene?: unknown; readonly work_id?: unknown },
) {
  const studio = normalizeStudio(typeof rawStudio === 'string' ? rawStudio : undefined);
  const work_type = normalizeWorkType(typeof rawWorkType === 'string' ? rawWorkType : undefined);
  const { page, scene, work_id } = props;
  return { studio, work_type, attribution_scope: resolveV2AttributionScope({ event_name: eventName, studio, work_type, page, scene, work_id }) };
}
