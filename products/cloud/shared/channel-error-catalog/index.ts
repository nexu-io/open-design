/**
 * Unified entry point for the Prism-ready multi-platform, multi-locale
 * channel error catalog.
 */

export {
  CHANNEL_ERROR_CODES,
  type ChannelErrorCode,
  type ChannelErrorSeverity,
} from './codes.ts';

export {
  classifyChannelError,
  type ClassifiedChannelError,
  type ClassifyChannelErrorInput,
} from './classifier.ts';

export {
  interpolateTemplate,
  listMissingCatalogCodes,
  normalizeErrorLocale,
  resolveChannelErrorEntry,
  resolveLocaleChain,
  sanitizeActionUrl,
  sanitizeCatalogDocument,
  type ChannelErrorAction,
  type ChannelErrorActionKind,
  type ChannelErrorCatalogDocument,
  type ChannelErrorContent,
  type ChannelErrorEntry,
  type ChannelErrorPlatformOverride,
  type ChannelErrorTemplateVars,
  type ResolvedChannelError,
  type SupportedErrorLocale,
} from './schema.ts';

export {
  getSeedChannelErrorCatalog,
  loadChannelErrorCatalog,
  resetChannelErrorCatalogCacheForTests,
  type LoadedChannelErrorCatalog,
} from './prism-loader.ts';

export {
  renderFeishuErrorCard,
  type FeishuCardButtonElement,
  type FeishuCardElement,
  type FeishuCardHeaderTemplate,
  type FeishuErrorCard,
} from './renderers/feishu.ts';

export {
  renderDiscordErrorEmbed,
  type DiscordEmbedField,
  type DiscordErrorEmbed,
} from './renderers/discord.ts';

export {
  renderSlackErrorBlocks,
  type SlackActionButton,
  type SlackActionsBlock,
  type SlackBlock,
  type SlackContextBlock,
  type SlackErrorPayload,
  type SlackHeaderBlock,
  type SlackSectionBlock,
} from './renderers/slack.ts';

export {
  renderWebError,
  type WebChannelErrorAlert,
  type WebErrorTone,
} from './renderers/web.ts';
