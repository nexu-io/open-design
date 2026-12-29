import { OPENDESIGN_BRAND } from '../brand.ts';
import { channelMessages } from '../i18n.ts';
import type { InboundChannelEvent, OutboundChannelMessage } from '../types.ts';

export function formatDiscordFatalCloseError(code: number, reason: string): string {
  if (code === 4014) {
    return reason
      ? `Discord Gateway closed with code 4014: ${reason}`
      : 'Discord Gateway closed with code 4014: Disallowed intent';
  }
  if (code === 4004) {
    return reason
      ? `Discord Gateway closed with code 4004: ${reason}`
      : 'Discord Gateway closed with code 4004: Authentication failed';
  }
  return reason
    ? `Discord Gateway closed with code ${code}: ${reason}`
    : `Discord Gateway closed with code ${code}`;
}

export function stripDiscordMentions(text: string, botUserId?: string): string {
  if (botUserId) {
    return text.replace(new RegExp(`<@!?${botUserId}>`, 'g'), '').trim();
  }
  return text.replace(/<@!?\d+>/g, '').trim();
}

type DiscordSlashOption = {
  name?: string;
  type?: number;
  value?: unknown;
  options?: DiscordSlashOption[];
};

type DiscordResolvedAttachment = {
  id?: string;
  filename?: string;
  content_type?: string;
  url?: string;
};

export type DiscordSlashInteractionData = {
  name?: string;
  options?: DiscordSlashOption[];
  resolved?: {
    attachments?: Record<string, DiscordResolvedAttachment>;
  };
};

export function extractDiscordSlashAttachments(
  data?: DiscordSlashInteractionData,
): InboundChannelEvent['attachments'] {
  const resolved = data?.resolved?.attachments;
  if (!resolved || typeof resolved !== 'object') return undefined;
  const referencedIds: string[] = [];
  const collectIds = (options?: DiscordSlashOption[]) => {
    if (!Array.isArray(options)) return;
    for (const opt of options) {
      if (!opt || typeof opt !== 'object') continue;
      if (Array.isArray(opt.options) && opt.options.length > 0) {
        collectIds(opt.options);
      } else if (opt.type === 11 && opt.value !== undefined && opt.value !== null) {
        const id = String(opt.value).trim();
        if (id) referencedIds.push(id);
      }
    }
  };
  collectIds(data?.options);
  const candidates: DiscordResolvedAttachment[] = referencedIds.length > 0
    ? referencedIds.map((id) => resolved[id]).filter((a): a is DiscordResolvedAttachment => Boolean(a))
    : Object.values(resolved);
  const mapped = candidates
    .filter((a) => typeof a?.url === 'string' && a.url.trim().length > 0)
    .slice(0, 5)
    .map((a) => ({
      filename: a.filename || 'attachment',
      mimeType: a.content_type || 'application/octet-stream',
      url: a.url!,
    }));
  return mapped.length > 0 ? mapped : undefined;
}

export function formatDiscordSlashCommandText(data?: DiscordSlashInteractionData): string {
  const commandName = typeof data?.name === 'string' ? data.name.trim() : '';
  if (!commandName) return '';
  const resolvedAttachments = data?.resolved?.attachments;
  const parts: string[] = [`/${commandName}`];
  const walkOptions = (options?: DiscordSlashOption[]) => {
    if (!Array.isArray(options)) return;
    for (const opt of options) {
      if (!opt || typeof opt !== 'object') continue;
      if (Array.isArray(opt.options) && opt.options.length > 0) {
        if (typeof opt.name === 'string' && opt.name.trim()) {
          parts.push(opt.name.trim());
        }
        walkOptions(opt.options);
      } else if (opt.type === 1 || opt.type === 2) {
        if (typeof opt.name === 'string' && opt.name.trim()) {
          parts.push(opt.name.trim());
        }
      } else if (opt.value !== undefined && opt.value !== null) {
        const val = String(opt.value).trim();
        if (opt.type === 11 && resolvedAttachments && val && resolvedAttachments[val]) {
          continue;
        }
        if (val) parts.push(val);
      }
    }
  };
  walkOptions(data?.options);
  return parts.join(' ');
}

function discordEmbedColor(tone?: OutboundChannelMessage['cardTone']): number {
  switch (tone) {
    case 'working':
      return 0x3b82f6;
    case 'done':
      return 0x22c55e;
    case 'approval':
      return 0xf59e0b;
    case 'error':
      return 0xef4444;
    default:
      return 0x6366f1;
  }
}

export function buildDiscordMessagePayload(message: OutboundChannelMessage): {
  embeds?: Array<Record<string, unknown>>;
  components?: Array<Record<string, unknown>>;
} {
  const safeLinks = (message.links ?? [])
    .filter((link) => /^https?:\/\//i.test(link.url))
    .slice(0, 4);
  const safePortals = (message.brandPortals ?? [])
    .filter((portal) => /^https?:\/\//i.test(portal.url))
    .slice(0, 6);
  const hasRichMeta = Boolean(
    message.forceCard
    || message.title?.trim()
    || message.subtitle?.trim()
    || message.footer?.trim()
    || safeLinks.length > 0
    || safePortals.length > 0
    || message.cardTone,
  );

  const components: Array<Record<string, unknown>> = [];
  if (message.actions && message.actions.length > 0) {
    components.push({
      type: 1,
      components: message.actions.slice(0, 5).map((act) => ({
        type: 2,
        style: act.kind === 'approve' || act.kind === 'deploy' || act.kind === 'pairing_approve' ? 3 : 4,
        label: act.label.slice(0, 80),
        custom_id: (act.sessionId ? `${act.kind}:${act.sessionId}:${act.id}` : `${act.kind}:${act.id}`).slice(0, 100),
      })),
    });
  }
  if (safeLinks.length > 0) {
    components.push({
      type: 1,
      components: safeLinks.map((link) => ({
        type: 2,
        style: 5,
        label: link.label.slice(0, 80),
        url: link.url,
      })),
    });
  }

  let embeds: Array<Record<string, unknown>> | undefined;
  if (hasRichMeta) {
    const descParts: string[] = [];
    if (message.subtitle?.trim()) {
      descParts.push(`**${message.subtitle.trim()}**`);
    }
    if (safePortals.length > 0) {
      descParts.push(
        safePortals
          .map((p) => `[${p.label.replace(/[[\]]/g, '').trim()}](${p.url})`)
          .join(' · '),
      );
    }
    const isZh = /[\u4e00-\u9fff]/.test(`${message.title ?? ''} ${message.subtitle ?? ''} ${message.text} ${message.footer ?? ''}`);
    const copy = channelMessages(isZh);
    const footerText = message.footer?.trim()
      ? `${message.footer.trim().slice(0, 140)} · ${OPENDESIGN_BRAND.name}`
      : `${OPENDESIGN_BRAND.name} · ${OPENDESIGN_BRAND.slogan} · ${copy.brandTagline}`;
    embeds = [{
      author: { name: OPENDESIGN_BRAND.name, url: OPENDESIGN_BRAND.websiteUrl },
      color: discordEmbedColor(message.cardTone),
      title: (message.title?.trim() || OPENDESIGN_BRAND.name).slice(0, 256),
      ...(descParts.length > 0 ? { description: descParts.join('\n').slice(0, 4096) } : {}),
      footer: { text: footerText.slice(0, 2048) },
    }];
  }

  return {
    ...(embeds ? { embeds } : {}),
    ...(components.length > 0 ? { components: components.slice(0, 5) } : {}),
  };
}
