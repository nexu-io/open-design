import { createHash } from 'node:crypto';
import { htmlApprovalCopy } from './publish-approval-copy.ts';
import { isHtmlApproval, type PublishApproval } from './publish-approval.ts';

const layout = `
  main { inline-size: min(100%, 56ch); margin: auto; padding: var(--motion-space-24); overflow-wrap: anywhere; }
  h1 { margin-block-end: var(--motion-space-8); }
  dt { color: var(--motion-muted); }
  dd { margin: 0 0 var(--motion-space-8); }
  form { display: flex; flex-wrap: wrap; gap: var(--motion-space-8); }
  form label { flex-basis: 100%; }
`;
const layoutHash = createHash('sha256').update(layout).digest('base64');

export const publishApprovalPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  // Native form POSTs need a non-opaque Origin for CSRF checks. Keep the approval path out of Referer.
  'Referrer-Policy': 'strict-origin',
  'Content-Security-Policy': `default-src 'none'; style-src 'self' 'sha256-${layoutHash}'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  'X-Frame-Options': 'DENY',
};

export function isPublishApprovalSubmission(headers: {
  origin?: string | null;
  site?: string | null;
  mode?: string | null;
  destination?: string | null;
  activation?: string | null;
}, origin: string): boolean {
  return headers.origin === origin && headers.site === 'same-origin'
    && headers.mode === 'navigate' && headers.destination === 'document' && headers.activation === '?1';
}

function escape(value: string): string {
  return value.replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]!);
}

const parameterLabels: Record<string, string> = {
  filePath: 'Entry file',
  sourcePath: 'Source',
  workspaceId: 'OpenDesign workspace',
  mode: 'Publish mode',
  title: 'Public title',
  embedUrl: 'Embedded game',
  revision: 'Revision',
  projectTitle: 'Project title',
  publication: 'Current public URL',
};

type ApprovalState = 'published' | 'undelivered' | 'pending' | 'approved' | 'declined' | 'unavailable' | 'signed_out';

function pageContent(state: ApprovalState, record: PublishApproval | undefined, locale: string) {
  if (state === 'published' || state === 'undelivered') {
    return {
      lang: 'en', heading: 'Published', approve: '', decline: '', fields: '',
      detail: state === 'published' ? 'The public link was sent to the requester in Feishu.'
        : 'The work is live, but the link could not be delivered. Please share it with the requester manually.',
    };
  }
  if (record && isHtmlApproval(record) && state !== 'unavailable' && state !== 'signed_out') {
    const lang = Object.hasOwn(htmlApprovalCopy, locale) ? locale as keyof typeof htmlApprovalCopy : 'en';
    const copy = htmlApprovalCopy[lang];
    const { title, visibility, contentHash } = record.parameters;
    const [question, approve] = copy[record.action];
    const [heading, detail] = state === 'pending' ? [question, copy[visibility]] : copy[state];
    return {
      lang, heading, detail, approve, decline: copy.decline,
      fields: `
      <dt>${copy.work}</dt><dd>${title ? `<bdi>${escape(title)}</bdi><br>` : ''}<bdi>${escape(record.project)}</bdi></dd>
      <dt>${copy.version}</dt><dd><bdi>${escape(contentHash.slice(0, 12))}</bdi></dd>`,
    };
  }

  const action = record?.action === 'unpublish' ? 'Unpublish' : 'Publish';
  const heading = {
    pending: `Approve ${action.toLowerCase()} request`,
    approved: 'Approved',
    declined: 'Declined',
    unavailable: 'Approval unavailable',
    signed_out: 'Sign in to approve',
  }[state];
  const detail = {
    pending: action === 'Publish' ? 'This action creates or updates a public link.' : 'This action takes the public link offline.',
    approved: 'Return to your agent to retry the request.',
    declined: 'Return to your agent to continue.',
    unavailable: 'Ask your agent for a new approval link.',
    signed_out: 'Sign in to Studio with the account that requested approval, then reopen this link.',
  }[state];
  return {
    lang: 'en', heading, detail, approve: `Approve ${action.toLowerCase()}`, decline: 'Decline',
    fields: record && state === 'pending' ? `
      <dt>Project type</dt><dd>${escape(record.kind)}</dd>
      <dt>Project</dt><dd><bdi>${escape(record.project)}</bdi></dd>
      ${Object.entries(record.parameters).filter(([key, value]) => value && Object.hasOwn(parameterLabels, key)).map(([key, value]) =>
        `<dt>${parameterLabels[key]}</dt><dd><bdi>${escape(String(value))}</bdi></dd>`).join('')}
    ` : '',
  };
}

export function publishApprovalPage(
  state: ApprovalState,
  record?: PublishApproval,
  operatorCredential = false,
  locale = 'en',
): string {
  const { lang, heading, detail, approve, decline, fields } = pageContent(state, record, locale);
  const summary = record && state === 'pending' ? `
    <dl>${fields}</dl>
    <form method="post">
      ${operatorCredential ? '<label class="ui-field">Studio operator credential <input class="ui-input" name="operatorCredential" type="password" autocomplete="off"></label>' : ''}
      <button class="ui-button ui-button--primary" name="decision" value="approve">${approve}</button>
      <button class="ui-button ui-button--ghost" name="decision" value="decline">${decline}</button>
    </form>` : '';
  return `<!doctype html>
<html lang="${lang}" data-motion-ui>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${heading} · Studio</title>
<link rel="stylesheet" href="/design-system/ui.css">
<style>${layout}</style>
<body>
  <main>
    <h1>${heading}</h1>
    <p>${detail}</p>
    ${summary}
  </main>
</body>
</html>`;
}
