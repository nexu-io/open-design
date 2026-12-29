/**
 * Slack Block Kit + mrkdwn renderer for resolved channel errors.
 */

import type { ResolvedChannelError } from '../schema.ts';
import { formatBulletLines, formatCodeFooter, getLinkActions, severityIcon } from './shared.ts';

export type SlackHeaderBlock = {
  type: 'header';
  text: { type: 'plain_text'; text: string; emoji: boolean };
};

export type SlackSectionBlock = {
  type: 'section';
  text: { type: 'mrkdwn'; text: string };
};

export type SlackContextBlock = {
  type: 'context';
  elements: Array<{ type: 'mrkdwn'; text: string }>;
};

export type SlackActionButton = {
  type: 'button';
  action_id: string;
  text: { type: 'plain_text'; text: string; emoji: boolean };
  url: string;
  style?: 'primary' | 'danger';
};

export type SlackActionsBlock = {
  type: 'actions';
  elements: SlackActionButton[];
};

export type SlackBlock = SlackHeaderBlock | SlackSectionBlock | SlackContextBlock | SlackActionsBlock;

export type SlackErrorPayload = {
  text: string;
  blocks: SlackBlock[];
};

function escapeMrkdwn(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function renderSlackErrorBlocks(resolved: ResolvedChannelError): SlackErrorPayload {
  const mrkdwnSections: string[] = [escapeMrkdwn(resolved.summary)];
  if (resolved.bullets.length > 0) {
    mrkdwnSections.push(formatBulletLines(resolved.bullets.map(escapeMrkdwn), '• '));
  }

  const blocks: SlackBlock[] = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `${severityIcon(resolved.severity)} ${resolved.title}`.slice(0, 150),
        emoji: true,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: mrkdwnSections.join('\n\n').slice(0, 3000),
      },
    },
  ];

  const linkActions = getLinkActions(resolved).slice(0, 3);
  if (linkActions.length > 0) {
    blocks.push({
      type: 'actions',
      elements: linkActions.map((action, index) => ({
        type: 'button',
        action_id: `err_action_${action.id}`.slice(0, 255),
        text: { type: 'plain_text', text: action.label.slice(0, 75), emoji: true },
        url: action.url!,
        ...(index === 0 ? { style: 'primary' as const } : {}),
      })),
    });
  }

  const contextElements: Array<{ type: 'mrkdwn'; text: string }> = [];
  if (resolved.hint) {
    contextElements.push({ type: 'mrkdwn', text: escapeMrkdwn(resolved.hint).slice(0, 500) });
  }
  contextElements.push({ type: 'mrkdwn', text: `\`${formatCodeFooter(resolved)}\`` });
  blocks.push({ type: 'context', elements: contextElements });

  return {
    text: `${resolved.title}: ${resolved.summary}`,
    blocks,
  };
}
