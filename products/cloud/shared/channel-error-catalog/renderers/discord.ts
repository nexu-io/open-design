/**
 * Discord Embed renderer for resolved channel errors.
 */

import type { ResolvedChannelError } from '../schema.ts';
import { formatBulletLines, formatCodeFooter, getLinkActions, severityIcon } from './shared.ts';

export type DiscordEmbedField = {
  name: string;
  value: string;
  inline?: boolean;
};

export type DiscordErrorEmbed = {
  title: string;
  description: string;
  color: number;
  fields: DiscordEmbedField[];
  footer: { text: string };
};

function discordColor(severity: ResolvedChannelError['severity']): number {
  if (severity === 'warning') return 0xf59e0b;
  if (severity === 'info') return 0x3b82f6;
  return 0xef4444;
}

export function renderDiscordErrorEmbed(resolved: ResolvedChannelError): DiscordErrorEmbed {
  const descriptionParts: string[] = [resolved.summary];
  if (resolved.bullets.length > 0) {
    descriptionParts.push(formatBulletLines(resolved.bullets, '• '));
  }

  const fields: DiscordEmbedField[] = [];
  if (resolved.hint) {
    fields.push({
      name: 'Hint',
      value: resolved.hint.slice(0, 1024),
      inline: false,
    });
  }

  const linkActions = getLinkActions(resolved).slice(0, 3);
  if (linkActions.length > 0) {
    fields.push({
      name: 'Actions',
      value: linkActions.map((action) => `[${action.label}](${action.url})`).join(' · ').slice(0, 1024),
      inline: false,
    });
  }

  return {
    title: `${severityIcon(resolved.severity)} ${resolved.title}`.slice(0, 256),
    description: descriptionParts.join('\n\n').slice(0, 4096),
    color: discordColor(resolved.severity),
    fields,
    footer: { text: formatCodeFooter(resolved) },
  };
}
