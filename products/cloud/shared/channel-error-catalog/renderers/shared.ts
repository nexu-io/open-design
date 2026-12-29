/**
 * Shared formatting helpers for multi-platform channel error renderers.
 *
 * Strictly erasable TypeScript with zero Node-only or browser-only imports.
 */

import type { ChannelErrorAction, ResolvedChannelError } from '../schema.ts';

export function getLinkActions(resolved: ResolvedChannelError): ChannelErrorAction[] {
  return resolved.actions.filter((action) => Boolean(action.url));
}

export function formatCodeFooter(resolved: ResolvedChannelError): string {
  return `Code: ${resolved.code}`;
}

export function formatBulletLines(bullets: readonly string[], prefix = '• '): string {
  return bullets.map((item) => `${prefix}${item}`).join('\n');
}

export function severityIcon(severity: ResolvedChannelError['severity']): string {
  if (severity === 'warning') return '⚠️';
  if (severity === 'info') return 'ℹ️';
  return '❌';
}
