// These are the existing deployment pins, not values supplied by a request.
// Keep the exact HTTPS origin requirement for both session assertions and MCP.
const hosts = {
  'fixed-test': 'apps-test.powerformer.net',
  'shared-test': 'apps.open-design.powerformer.net',
  cloud: 'open-design-cloud.powerformer.net',
} as const;

export function deploymentOrigin(partition: keyof typeof hosts): string {
  return new URL('https://' + hosts[partition]).origin;
}
