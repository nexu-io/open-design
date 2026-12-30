import type { Entry, Registry } from './core.ts';

/**
 * Browser runtime observability telemetry events (zero PII, closed allowlists).
 * Kept separate from `studioUsageEvents` (the 80 retained Studio producer suite).
 */
export const observabilityEvents = {
  renderer_memory_sample: {
    producers: ['studio'],
    fields: {
      memory_api: ['chromium_performance_memory', 'unsupported'],
      used_js_heap_mb: { min: 0, max: 65_536 },
      total_js_heap_mb: { min: 0, max: 65_536 },
      js_heap_limit_mb: { min: 0, max: 65_536 },
      heap_utilization_pct: { min: 0, max: 100 },
      heap_delta_5m_mb: { min: -65_536, max: 65_536 },
      dom_nodes: 'integer',
      media_elements: 'integer',
      active_media_elements: 'integer',
      canvas_elements: 'integer',
      product_domain: ['tv', 'motion', 'game', 'design', 'agent', 'explore', 'other'],
      surface: ['studio_shell', 'opentv_iframe', 'share_web'],
      route_template: 'route_template',
      session_age_bucket: ['lt_10m', '10_30m', '30_60m', 'gt_60m'],
      embedded: 'boolean',
    },
    required: [
      'memory_api',
      'dom_nodes',
      'media_elements',
      'active_media_elements',
      'canvas_elements',
      'product_domain',
      'surface',
      'route_template',
      'session_age_bucket',
      'embedded',
    ],
  },
} as const satisfies Registry & Record<string, { producers: readonly Entry[] }>;
