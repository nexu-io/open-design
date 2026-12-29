import { BRAND } from '../../../../../packages/opentv-shared/brand.ts';

export const mcpZh = {
  mcpEndpoint: 'HTTP Streamable MCP 地址',
  copyFailed: '复制失败，请允许访问剪贴板后重试。',
  privateConfig: '配置含会话令牌，仅粘贴到信任的客户端。',
  syncRetry: '同步失败。请检查宿主配置后重新同步。',
  repair: '一键修复',
  staleSession: 'HTTP 会话授权或地址已失效。选择「一键修复」重新连接本机服务。',
  httpSession: `重启 ${BRAND.displayName} 后，手动复制的 HTTP 配置会失效。请重新复制配置，或使用受管 Stdio 自动重连。`,
  httpAvailability: `使用 HTTP 时请保持 ${BRAND.displayName} 运行。`,
};

export const mcpEn = {
  mcpEndpoint: 'HTTP Streamable MCP Endpoint',
  copyFailed: 'Allow clipboard access and try copying again.',
  privateConfig: 'This configuration includes a session token. Paste it only into a trusted client.',
  syncRetry: 'Sync failed. Check the host configuration and try again.',
  repair: 'Repair',
  staleSession: 'HTTP session authorization or address is stale. Choose Repair to reconnect to this app.',
  httpSession: `Copied HTTP settings expire when ${BRAND.displayName} restarts. Copy them again or use Managed Stdio to reconnect automatically.`,
  httpAvailability: `Keep ${BRAND.displayName} open to use HTTP.`,
};
