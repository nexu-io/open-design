import type { IntegrationHost, IntegrationInfo } from './integration.ts';
import { isStreamableHttpTransport, setupGuideUrl } from './integration-info.ts';
import { formatTemplatePrompt } from './template-prompts.ts';

export function templatePrompt(info: IntegrationInfo, _host: IntegrationHost, template: { id: string; title: string }, locale = 'zh-CN') {
  const installUrl = isStreamableHttpTransport(info?.transport)
    ? setupGuideUrl(info)
    : undefined;
  return formatTemplatePrompt(template, locale, installUrl);
}
