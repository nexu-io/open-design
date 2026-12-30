import copy from './publish-approval-copy.json' with { type: 'json' };
import type { HtmlCommunityLocale } from './localized-html-community.ts';
import type { HtmlPublishIntent } from './publish-approval.ts';

type HtmlApprovalCopy = Record<HtmlPublishIntent['action'] | 'approved' | 'declined', [heading: string, buttonOrDetail: string]>
  & Record<HtmlPublishIntent['parameters']['visibility'] | 'work' | 'version' | 'decline', string>;

export const htmlApprovalCopy = copy as Record<HtmlCommunityLocale, HtmlApprovalCopy>;
