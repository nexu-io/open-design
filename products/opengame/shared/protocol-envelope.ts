/**
 * Protocol-envelope post-processing for MCP tool results.
 * Drives internal field stripping, playable URL normalization, and multimodal block wrapping
 * from response metadata rather than hardcoded legacy tool-name allowlists.
 */
import type { ResponseEnvelopeKind } from './registries/types.ts';

export type UpgradeLinkTelemetry = Record<string, unknown> & {
  channel?: string;
};

export type ProtocolEnvelopeResult = {
  visible: unknown;
  upgradeLinkResult?: UpgradeLinkTelemetry;
  inlineMedia?: unknown;
  envelope: ResponseEnvelopeKind;
};

export function normalizePlayableUrls(value: unknown, origin: string | undefined): unknown {
  if (!origin || !value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  const absolute = (url: unknown) =>
    typeof url === 'string' && /^\/(?:motion-)?api\/games\//.test(url)
      ? new URL(url, origin).href
      : url;
  const patch = (target: Record<string, unknown>) => ({
    ...(typeof target.playUrl === 'string' ? { playUrl: absolute(target.playUrl) } : {}),
    ...(typeof target.roomInviteUrlPattern === 'string'
      ? { roomInviteUrlPattern: absolute(target.roomInviteUrlPattern) }
      : {}),
  });
  const nestedGame =
    record.game && typeof record.game === 'object'
      ? { game: { ...(record.game as Record<string, unknown>), ...patch(record.game as Record<string, unknown>) } }
      : {};
  return { ...record, ...patch(record), ...nestedGame };
}

/**
 * Strip internal-only protocol fields (such as _upgradeLinkResult and _inlineMedia) before
 * returning any payload to an LLM host, regardless of whether it came from Kernel v2 or Legacy.
 */
export function applyProtocolEnvelope(
  raw: unknown,
  options: {
    envelope?: ResponseEnvelopeKind;
    previewOrigin?: string;
    onUpgradeLink?: (telemetry: UpgradeLinkTelemetry) => void;
  } = {},
): ProtocolEnvelopeResult {
  const envelope: ResponseEnvelopeKind = options.envelope ?? 'json';
  if (!raw || typeof raw !== 'object') {
    return { visible: raw, envelope };
  }
  const source = raw as Record<string, unknown>;
  let upgradeLinkResult: UpgradeLinkTelemetry | undefined;
  let inlineMedia: unknown;
  let working: Record<string, unknown> = source;

  if ('_upgradeLinkResult' in source && source._upgradeLinkResult && typeof source._upgradeLinkResult === 'object') {
    const { _upgradeLinkResult, ...rest } = working;
    upgradeLinkResult = _upgradeLinkResult as UpgradeLinkTelemetry;
    working = rest;
    options.onUpgradeLink?.(upgradeLinkResult);
  }
  if ('_inlineMedia' in working) {
    const { _inlineMedia, ...rest } = working;
    inlineMedia = _inlineMedia;
    working = rest;
  }

  const shouldNormalizePlayable =
    envelope === 'playable_url'
    || typeof working.playUrl === 'string'
    || typeof working.roomInviteUrlPattern === 'string'
    || (working.game && typeof working.game === 'object' && (
      typeof (working.game as Record<string, unknown>).playUrl === 'string'
      || typeof (working.game as Record<string, unknown>).roomInviteUrlPattern === 'string'
    ));

  const visible = shouldNormalizePlayable
    ? normalizePlayableUrls(working, options.previewOrigin)
    : working;

  return { visible, upgradeLinkResult, inlineMedia, envelope };
}
