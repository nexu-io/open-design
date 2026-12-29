/**
 * Feishu / Lark Card 2.0 renderer for resolved channel errors.
 */

import type { ResolvedChannelError } from '../schema.ts';
import { formatBulletLines, formatCodeFooter, getLinkActions } from './shared.ts';

export type FeishuCardHeaderTemplate = 'red' | 'orange' | 'blue';

export type FeishuCardButtonElement = {
  tag: 'button';
  text: { tag: 'plain_text'; content: string };
  type: 'primary' | 'default';
  multi_url: { url: string; pc_url: string; ios_url: string; android_url: string };
};

export type FeishuCardElement =
  | { tag: 'markdown'; content: string }
  | { tag: 'hr' }
  | { tag: 'note'; elements: Array<{ tag: 'plain_text'; content: string }> }
  | { tag: 'column_set'; flex_mode: 'none'; background_style: 'default'; columns: Array<{ tag: 'column'; width: 'auto'; elements: FeishuCardButtonElement[] }> };

export type FeishuErrorCard = {
  schema: '2.0';
  config: { wide_screen_mode: boolean };
  header: {
    template: FeishuCardHeaderTemplate;
    title: { tag: 'plain_text'; content: string };
  };
  body: {
    elements: FeishuCardElement[];
  };
};

function feishuTemplate(severity: ResolvedChannelError['severity']): FeishuCardHeaderTemplate {
  if (severity === 'warning') return 'orange';
  if (severity === 'info') return 'blue';
  return 'red';
}

export function renderFeishuErrorCard(resolved: ResolvedChannelError): FeishuErrorCard {
  const sections: string[] = [resolved.summary];
  if (resolved.bullets.length > 0) {
    sections.push(formatBulletLines(resolved.bullets, '- '));
  }
  if (resolved.hint) {
    sections.push(`> ${resolved.hint}`);
  }

  const elements: FeishuCardElement[] = [
    {
      tag: 'markdown',
      content: sections.join('\n\n'),
    },
  ];

  const linkActions = getLinkActions(resolved).slice(0, 3);
  if (linkActions.length > 0) {
    elements.push({
      tag: 'column_set',
      flex_mode: 'none',
      background_style: 'default',
      columns: linkActions.map((action, index) => ({
        tag: 'column',
        width: 'auto',
        elements: [
          {
            tag: 'button',
            text: { tag: 'plain_text', content: action.label.slice(0, 40) },
            type: index === 0 ? 'primary' : 'default',
            multi_url: {
              url: action.url!,
              pc_url: action.url!,
              ios_url: action.url!,
              android_url: action.url!,
            },
          },
        ],
      })),
    });
  }

  elements.push({ tag: 'hr' });
  elements.push({
    tag: 'note',
    elements: [{ tag: 'plain_text', content: formatCodeFooter(resolved) }],
  });

  return {
    schema: '2.0',
    config: { wide_screen_mode: true },
    header: {
      template: feishuTemplate(resolved.severity),
      title: { tag: 'plain_text', content: resolved.title.slice(0, 120) },
    },
    body: { elements },
  };
}
