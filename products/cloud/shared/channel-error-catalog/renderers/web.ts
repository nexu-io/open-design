/**
 * Studio Web rich alert view model renderer for channel errors.
 */

import type { ClassifyChannelErrorInput } from '../classifier.ts';
import { classifyChannelError } from '../classifier.ts';
import {
  resolveChannelErrorEntry,
  type ChannelErrorCatalogDocument,
  type ChannelErrorTemplateVars,
  type ResolvedChannelError,
} from '../schema.ts';

export type WebErrorTone = 'error' | 'warning' | 'info';

export type WebChannelErrorAlert = Omit<ResolvedChannelError, 'requestedLocale' | 'defaultHttpStatus'> & {
  tone: WebErrorTone;
};

function renderWebErrorFromResolved(resolved: ResolvedChannelError): WebChannelErrorAlert {
  const { requestedLocale: _requestedLocale, defaultHttpStatus: _defaultHttpStatus, ...rest } = resolved;
  return { ...rest, tone: resolved.severity };
}

export function renderWebError(
  input: ClassifyChannelErrorInput & {
    locale?: string;
    catalog: ChannelErrorCatalogDocument;
    vars?: ChannelErrorTemplateVars;
  },
): WebChannelErrorAlert {
  const classified = classifyChannelError(input);
  const resolved = resolveChannelErrorEntry(input.catalog, classified.code, {
    locale: input.locale,
    platform: classified.platform,
    vars: input.vars,
    rawMessage: classified.rawMessage,
  });
  return renderWebErrorFromResolved(resolved);
}
